package dev.christopherbell.sharedfolder.fs;

import com.sun.jna.Library;
import com.sun.jna.Native;
import com.sun.jna.Platform;
import dev.christopherbell.sharedfolder.fs.WindowsSharedFolderNativeBridge.NativeHandle;
import dev.christopherbell.sharedfolder.fs.WindowsSharedFolderNativeBridge.OpenKind;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;

/** Reads a transfer fingerprint from an opened file owned by a fenced filesystem. */
public final class FencedFileFingerprint {
  private static final int WINDOWS_SAFE = WindowsSharedFolderNativeBridge.OBJ_CASE_INSENSITIVE
      | WindowsSharedFolderNativeBridge.OBJ_DONT_REPARSE;
  private static final int LINUX_SAFE = 0x20000 | 0x80000;
  private static final int LINUX_DIRECTORY = LINUX_SAFE | 0x10000;
  private static final int LINUX_FILE = LINUX_SAFE | 0x800;

  private FencedFileFingerprint() {}

  public record Observation(BasicFileAttributes attributes, String identity, String sha256) {}

  public static Observation capture(Path root, String relativePath) throws IOException {
    Path normalizedRoot = root.toAbsolutePath().normalize();
    List<String> names = SharedFolderPathResolver.safeRelativeSegments(relativePath, false);
    if (normalizedRoot.getParent() == null || !String.join("/", names).equals(relativePath)) {
      throw new IOException("The transfer requires a canonical path inside a configured root.");
    }
    if (Platform.isWindows()) {
      return windows(normalizedRoot, names);
    }
    if (LinuxUploadPublication.supportedPlatform()) {
      return linux(normalizedRoot, names);
    }
    throw new IOException("The transfer filesystem platform is unsupported.");
  }

  private static Observation windows(Path root, List<String> names) throws IOException {
    var bridge = new JnaWindowsSharedFolderNativeBridge();
    var handles = new ArrayList<NativeHandle>();
    try {
      handles.add(bridge.openRootForMutation(root, WINDOWS_SAFE));
      for (String directory : names.subList(0, names.size() - 1)) {
        handles.add(bridge.openRelativePinned(
            handles.getLast(), directory, OpenKind.DIRECTORY, WINDOWS_SAFE));
      }
      var file = bridge.openRelativeForExclusiveRead(handles.getLast(), names.getLast(), WINDOWS_SAFE);
      handles.add(file);
      var before = bridge.metadata(file);
      Path selected = root;
      for (String name : names) {
        selected = selected.resolve(name);
      }
      var appAttributes = Files.readAttributes(
          selected, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
      if (!before.regularFile() || bridge.linkCount(file) != 1 || !appAttributes.isRegularFile()
          || appAttributes.size() != before.size()
          || !appAttributes.lastModifiedTime().toInstant().equals(before.modifiedAt())) {
        throw changed();
      }
      var digest = digest();
      var buffer = new byte[64 * 1024];
      long count = 0;
      for (int read; (read = bridge.read(file, buffer, 0, buffer.length)) != -1;) {
        count += read;
        if (count > before.size()) {
          throw changed();
        }
        digest.update(buffer, 0, read);
      }
      var after = bridge.metadata(file);
      if (count != before.size() || bridge.linkCount(file) != 1 || before.size() != after.size()
          || !before.identity().sameFile(after.identity())
          || !before.modifiedAt().equals(after.modifiedAt())) {
        throw changed();
      }
      var id = before.identity();
      return new Observation(appAttributes,
          Long.toUnsignedString(id.volumeSerial()) + ":" + HexFormat.of().formatHex(id.fileId()),
          HexFormat.of().formatHex(digest.digest()));
    } catch (WindowsSharedFolderNativeBridge.NativeBoundaryException failure) {
      throw new IOException("The Windows transfer file could not be inspected safely.", failure);
    } finally {
      handles.reversed().forEach(bridge::close);
    }
  }

  private static Observation linux(Path root, List<String> names) throws IOException {
    Libc libc = Native.load(Platform.C_LIBRARY_NAME, Libc.class);
    try (var descriptors = new LinuxDescriptors(libc)) {
      int parent = descriptors.open("/", LINUX_DIRECTORY);
      for (Path part : root) {
        parent = descriptors.openAt(parent, part.toString(), LINUX_DIRECTORY);
      }
      String rootMount = mountId(parent);
      for (String directory : names.subList(0, names.size() - 1)) {
        parent = descriptors.openAt(parent, directory, LINUX_DIRECTORY);
        if (!rootMount.equals(mountId(parent))) {
          throw changed();
        }
      }
      int file = descriptors.openAt(parent, names.getLast(), LINUX_FILE);
      Path reference = Path.of("/proc/self/fd", Integer.toString(file));
      var before = Files.readAttributes(reference, BasicFileAttributes.class);
      Object changeTime = Files.getAttribute(reference, "unix:ctime");
      if (!before.isRegularFile() || before.fileKey() == null
          || !rootMount.equals(mountId(file))
          || !Objects.equals(Files.getAttribute(reference, "unix:nlink"), 1)) {
        throw changed();
      }
      var digest = digest();
      long count = 0;
      try (var stream = Files.newInputStream(reference)) {
        byte[] buffer = new byte[64 * 1024];
        for (int read; (read = stream.read(buffer)) != -1;) {
          count += read;
          if (count > before.size()) {
            throw changed();
          }
          digest.update(buffer, 0, read);
        }
      }
      int reopened = descriptors.openAt(parent, names.getLast(), LINUX_FILE);
      var after = Files.readAttributes(
          Path.of("/proc/self/fd", Integer.toString(reopened)), BasicFileAttributes.class);
      if (!after.isRegularFile() || !rootMount.equals(mountId(reopened))
          || count != before.size() || before.size() != after.size()
          || !before.fileKey().equals(after.fileKey())
          || !before.lastModifiedTime().equals(after.lastModifiedTime())
          || !changeTime.equals(Files.getAttribute(reference, "unix:ctime"))) {
        throw changed();
      }
      return new Observation(before, before.fileKey().toString(),
          HexFormat.of().formatHex(digest.digest()));
    }
  }

  private static String mountId(int descriptor) throws IOException {
    try (var lines = Files.lines(Path.of("/proc/self/fdinfo", Integer.toString(descriptor)))) {
      return lines.filter(line -> line.startsWith("mnt_id:")).findFirst()
          .orElseThrow(FencedFileFingerprint::changed);
    }
  }

  private static MessageDigest digest() {
    try {
      return MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException("SHA-256 is unavailable.", impossible);
    }
  }

  private static IOException changed() {
    return new IOException("The transfer file is unsafe or changed while it was read.");
  }

  public interface Libc extends Library {
    int open(String path, int flags);
    int openat(int parent, String name, int flags);
    int close(int descriptor);
  }

  private static final class LinuxDescriptors implements AutoCloseable {
    private final Libc libc;
    private final List<Integer> opened = new ArrayList<>();

    private LinuxDescriptors(Libc libc) {
      this.libc = libc;
    }

    private int open(String path, int flags) throws IOException {
      return retain(libc.open(path, flags));
    }

    private int openAt(int parent, String name, int flags) throws IOException {
      return retain(libc.openat(parent, name, flags));
    }

    private int retain(int descriptor) throws IOException {
      if (descriptor < 0) {
        throw new IOException("The transfer file could not be opened safely.");
      }
      opened.add(descriptor);
      return descriptor;
    }

    @Override
    public void close() {
      opened.reversed().forEach(libc::close);
    }
  }
}

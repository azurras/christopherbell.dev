package dev.christopherbell.sharedfolder.fs;

import com.sun.jna.Library;
import com.sun.jna.Native;
import com.sun.jna.Platform;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Objects;
import java.util.UUID;

/** Publishes a new upload through retained Linux directory descriptors. */
public final class LinuxUploadPublication {
  // Linux x86-64 open flags. Other architectures fail closed.
  private static final int O_DIRECTORY = 0x10000;
  private static final int O_NOFOLLOW = 0x20000;
  private static final int O_CLOEXEC = 0x80000;
  private static final int O_PATH = 0x200000;
  private static final int DIRECTORY_FLAGS = O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC;
  private static final int LEAF_FLAGS = O_PATH | O_NOFOLLOW | O_CLOEXEC;
  private static final int RENAME_NOREPLACE = 1;
  private static final int ENOENT = 2;
  private static final int EEXIST = 17;
  private static final int OTHER_WRITE_BITS = 0022;

  private final Libc libc;
  private final Path systemRoot;
  private final Path visibleRoot;

  public static boolean supportedPlatform() {
    return Platform.isLinux() && "amd64".equals(System.getProperty("os.arch"));
  }

  public LinuxUploadPublication(Path systemRoot, Path visibleRoot) {
    this(systemRoot, visibleRoot, Native.load(Platform.C_LIBRARY_NAME, Libc.class));
  }

  LinuxUploadPublication(Path systemRoot, Path visibleRoot, Libc libc) {
    this.systemRoot = systemRoot.toAbsolutePath().normalize();
    this.visibleRoot = visibleRoot.toAbsolutePath().normalize();
    this.libc = Objects.requireNonNull(libc);
  }

  /** Three observations that the journal can make after holding both directories. */
  public enum Recovery { PUBLISHED, STAGED, UNCERTAIN }

  public Prepared open(Path stagingDirectory, Path visibleParent) throws IOException {
    var stage = openParent(systemRoot, stagingDirectory);
    try {
      var target = openParent(visibleRoot, visibleParent);
      try {
        String mount = stage.mountId();
        if (!mount.equals(target.mountId()) || !isExt4Mount(mount)) {
          throw new IOException("Upload directories must use one ext4 mount.");
        }
        return new Prepared(stage, target);
      } catch (IOException | RuntimeException failure) {
        target.close();
        throw failure;
      }
    } catch (IOException | RuntimeException failure) {
      stage.close();
      throw failure;
    }
  }

  /** Proves that the admitted mount supports no-overwrite publication and directory sync. */
  public void verifyCapability() throws IOException {
    try (var system = openParent(systemRoot, systemRoot);
        var visible = openParent(visibleRoot, visibleRoot)) {
      String mount = system.mountId();
      if (!mount.equals(visible.mountId()) || !isExt4Mount(mount)) {
        throw new IOException("Upload directories must use one ext4 mount.");
      }
      String prefix = ".upload-capability-" + UUID.randomUUID();
      Path source = system.procPath().resolve(prefix + "-source");
      Path occupied = system.procPath().resolve(prefix + "-occupied");
      Path published = system.procPath().resolve(prefix + "-published");
      Files.createFile(source);
      try {
        Files.createFile(occupied);
        try {
          if (libc.renameat2(system.value, source.getFileName().toString(), system.value,
              occupied.getFileName().toString(), RENAME_NOREPLACE) == 0
              || Native.getLastError() != EEXIST) {
            throw new IOException("Linux upload no-overwrite conflict check failed.");
          }
          if (libc.renameat2(system.value, source.getFileName().toString(), system.value,
              published.getFileName().toString(), RENAME_NOREPLACE) != 0) {
            throw systemFailure("capability rename", Native.getLastError());
          }
          Files.delete(published);
          system.sync();
          visible.sync();
        } finally {
          Files.deleteIfExists(occupied);
        }
      } finally {
        Files.deleteIfExists(source);
      }
    }
  }

  private static boolean isExt4Mount(String mount) throws IOException {
    try (var lines = Files.lines(Path.of("/proc/self/mountinfo"))) {
      return lines.filter(line -> line.startsWith(mount + " "))
          .anyMatch(line -> {
            int separator = line.indexOf(" - ");
            return separator >= 0 && line.startsWith("ext4 ", separator + 3);
          });
    }
  }

  private Descriptor openParent(Path root, Path parent) throws IOException {
    Path normalized = parent.toAbsolutePath().normalize();
    if (root.getParent() == null || !normalized.startsWith(root)) {
      throw new IOException("Upload directory is outside its configured root.");
    }
    Descriptor current = descriptor(libc.open("/", DIRECTORY_FLAGS));
    try {
      Path traversed = normalized.getRoot();
      String expectedMount = null;
      for (Path component : normalized) {
        traversed = traversed.resolve(component);
        Descriptor next = descriptor(libc.openat(current.value, component.toString(), DIRECTORY_FLAGS));
        current.close();
        current = next;
        current.requireTrustedDirectory(traversed.startsWith(root));
        if (traversed.equals(root)) {
          expectedMount = current.mountId();
        } else if (expectedMount != null && !expectedMount.equals(current.mountId())) {
          throw new IOException("Upload directory crosses a nested mount.");
        }
      }
      return current;
    } catch (IOException | RuntimeException failure) {
      current.close();
      throw failure;
    }
  }

  private Descriptor descriptor(int value) throws IOException {
    if (value < 0) {
      throw systemFailure("open", Native.getLastError());
    }
    return new Descriptor(value);
  }

  private static IOException systemFailure(String operation, int error) {
    return new IOException("Linux upload " + operation + " failed with errno " + error + ".");
  }

  private static String leafName(String name) {
    if (name.isEmpty() || name.equals(".") || name.equals("..")
        || name.indexOf('/') >= 0 || name.indexOf('\0') >= 0) {
      throw new IllegalArgumentException("Expected a single upload filename.");
    }
    return name;
  }

  public final class Prepared implements AutoCloseable {
    private final Descriptor staging;
    private final Descriptor destination;

    private Prepared(Descriptor staging, Descriptor destination) {
      this.staging = staging;
      this.destination = destination;
    }

    public String stagedIdentity(String key) throws IOException {
      String identity = staging.identity(leafName(key));
      if (identity == null) {
        throw new NoSuchFileException(key);
      }
      return identity;
    }

    public void publish(String key, String filename, String identity) throws IOException {
      key = leafName(key);
      filename = leafName(filename);
      if (!Objects.equals(identity, staging.identity(key))) {
        throw new IOException("Staged upload identity changed.");
      }
      if (libc.renameat2(staging.value, key, destination.value, filename, RENAME_NOREPLACE) != 0) {
        int error = Native.getLastError();
        if (error == EEXIST) {
          throw new FileAlreadyExistsException(filename);
        }
        throw systemFailure("rename", error);
      }
      if (!Objects.equals(identity, destination.identity(filename))) {
        throw new IOException("Published upload identity changed.");
      }
      syncDirectories();
    }

    public Recovery recover(String key, String filename, String expected) throws IOException {
      if (expected == null) {
        return Recovery.UNCERTAIN;
      }
      String staged = staging.identity(leafName(key));
      String published = destination.identity(leafName(filename));
      if (staged == null && expected.equals(published)) {
        syncDirectories();
        return Recovery.PUBLISHED;
      }
      if (expected.equals(staged) && !expected.equals(published)) {
        return Recovery.STAGED;
      }
      return Recovery.UNCERTAIN;
    }

    private void syncDirectories() throws IOException {
      staging.sync();
      destination.sync();
    }

    @Override
    public void close() {
      destination.close();
      staging.close();
    }
  }

  private final class Descriptor implements AutoCloseable {
    private final int value;

    private Descriptor(int value) {
      this.value = value;
    }

    private Path procPath() {
      return Path.of("/proc/self/fd", Integer.toString(value));
    }

    private void requireTrustedDirectory(boolean requireOwner) throws IOException {
      int owner = (int) Files.getAttribute(procPath(), "unix:uid");
      int mode = (int) Files.getAttribute(procPath(), "unix:mode");
      int current = libc.geteuid();
      if ((owner != current && (requireOwner || owner != 0)) || (mode & OTHER_WRITE_BITS) != 0) {
        throw new IOException("Upload directory ownership or mode is unsafe.");
      }
    }

    private String mountId() throws IOException {
      try (var lines = Files.lines(Path.of("/proc/self/fdinfo", Integer.toString(value)))) {
        return lines.filter(line -> line.startsWith("mnt_id:")).findFirst()
            .map(line -> line.substring("mnt_id:".length()).strip())
            .filter(id -> !id.isEmpty())
            .orElseThrow(() -> new IOException("Upload mount identity is unavailable."));
      }
    }

    private String identity(String name) throws IOException {
      int child = libc.openat(value, name, LEAF_FLAGS);
      if (child < 0) {
        int error = Native.getLastError();
        if (error == ENOENT) {
          return null;
        }
        throw systemFailure("inspect", error);
      }
      try (Descriptor file = new Descriptor(child)) {
        Path reference = file.procPath();
        var attributes = Files.readAttributes(reference, BasicFileAttributes.class);
        int links = (int) Files.getAttribute(reference, "unix:nlink");
        if (!attributes.isRegularFile() || attributes.fileKey() == null || links != 1
            || !mountId().equals(file.mountId())) {
          throw new IOException("Upload leaf does not have a stable ordinary identity.");
        }
        return attributes.fileKey() + ":false:" + attributes.size()
            + ":" + attributes.lastModifiedTime();
      }
    }

    private void sync() throws IOException {
      if (libc.fsync(value) != 0) {
        throw systemFailure("sync", Native.getLastError());
      }
    }

    @Override
    public void close() {
      libc.close(value);
    }
  }

  public interface Libc extends Library {
    int open(String pathname, int flags);
    int openat(int directory, String pathname, int flags);
    int renameat2(int from, String source, int to, String destination, int flags);
    int fsync(int descriptor);
    int close(int descriptor);
    int geteuid();
  }
}

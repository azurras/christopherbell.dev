package dev.christopherbell.sharedfolder.fs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.sun.jna.Platform;
import dev.christopherbell.music.catalog.MusicFileRevision;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class FencedFileFingerprintTest {
  @TempDir Path temporary;

  @Test
  void capturesTheExistingApplicationRevisionAndAnIndependentFileIdentity() throws Exception {
    assumeTrue(Platform.isWindows() || LinuxUploadPublication.supportedPlatform());
    Path source = Files.writeString(temporary.resolve("music.flac"), "hello");
    var first = FencedFileFingerprint.capture(temporary, "music.flac");
    assertThat(first.identity()).isNotBlank();
    assertThat(first.sha256())
        .isEqualTo("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    assertThat(MusicFileRevision.observe(first.attributes())).isEqualTo(MusicFileRevision.observe(source));

    Path copy = Files.copy(source, temporary.resolve("copy.flac"));
    Files.setLastModifiedTime(copy, Files.getLastModifiedTime(source));
    var second = FencedFileFingerprint.capture(temporary, "copy.flac");
    assertThat(second.identity()).isNotEqualTo(first.identity());
    assertThat(second.sha256()).isEqualTo(first.sha256());
  }

  @Test
  void rejectsAPathOutsideTheInventoryRoot() {
    assertThatThrownBy(() -> FencedFileFingerprint.capture(temporary, "../music.flac"))
        .isInstanceOf(UnsafeSharedPathException.class);
  }
}

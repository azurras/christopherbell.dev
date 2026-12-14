package dev.christopherbell.sharedfolder.fs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;

import com.sun.jna.Native;
import com.sun.jna.Platform;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

@EnabledOnOs(OS.LINUX)
@EnabledIfEnvironmentVariable(named = "SHARED_FOLDER_LINUX_PUBLICATION_TESTS", matches = "enabled")
class LinuxUploadPublicationTest {
  @TempDir Path fixture;
  private Path system;
  private Path visible;
  private Path stage;

  @BeforeEach void prepareRoots() throws IOException {
    system = Files.createDirectory(fixture.resolve("system"));
    visible = Files.createDirectory(fixture.resolve("visible"));
    stage = Files.createDirectory(system.resolve("staging"));
  }

  @Test void preservesOccupiedFileAndRecoversTheExactPublishedLeaf() throws IOException {
    var provider = new LinuxUploadPublication(system, visible);
    provider.verifyCapability();
    Path staged = Files.writeString(stage.resolve("key"), "uploaded");
    Path occupied = Files.writeString(visible.resolve("occupied.txt"), "existing");
    String identity;
    try (var publication = provider.open(stage, visible)) {
      identity = publication.stagedIdentity("key");
      assertThrows(FileAlreadyExistsException.class,
          () -> publication.publish("key", "occupied.txt", identity));
      assertEquals("existing", Files.readString(occupied));
      assertEquals("uploaded", Files.readString(staged));
      assertEquals(LinuxUploadPublication.Recovery.STAGED,
          publication.recover("key", "occupied.txt", identity));
      publication.publish("key", "new.txt", identity);
    }
    assertFalse(Files.exists(staged));
    assertEquals("uploaded", Files.readString(visible.resolve("new.txt")));
    try (var restarted = new LinuxUploadPublication(system, visible).open(stage, visible)) {
      assertEquals(LinuxUploadPublication.Recovery.PUBLISHED,
          restarted.recover("key", "new.txt", identity));
      Files.move(visible.resolve("new.txt"), visible.resolve("displaced.txt"));
      Files.writeString(visible.resolve("new.txt"), "uploaded");
      assertEquals(LinuxUploadPublication.Recovery.UNCERTAIN,
          restarted.recover("key", "new.txt", identity));
    }
  }

  @Test void requiresSyncAgainBeforeCompletingRecovery() throws IOException {
    var nativeCalls = Native.load(Platform.C_LIBRARY_NAME, LinuxUploadPublication.Libc.class);
    var calls = mock(LinuxUploadPublication.Libc.class, delegatesTo(nativeCalls));
    var provider = new LinuxUploadPublication(system, visible, calls);
    provider.verifyCapability();
    Files.writeString(stage.resolve("key"), "uploaded");
    String identity;
    doReturn(-1).when(calls).fsync(anyInt());
    try (var publication = provider.open(stage, visible)) {
      identity = publication.stagedIdentity("key");
      assertThrows(IOException.class, () -> publication.publish("key", "new.txt", identity));
      assertEquals("uploaded", Files.readString(visible.resolve("new.txt")));
      assertThrows(IOException.class, () -> publication.recover("key", "new.txt", identity));
      assertThrows(IOException.class, () -> publication.recover("key", "new.txt", identity));
    }
    try (var restarted = new LinuxUploadPublication(system, visible).open(stage, visible)) {
      assertEquals(LinuxUploadPublication.Recovery.PUBLISHED,
          restarted.recover("key", "new.txt", identity));
    }
  }
}

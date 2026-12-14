package dev.christopherbell.music.catalog;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** JDK process boundary that drains both streams and caps retained output. */
public final class JdkMusicProcessRunner implements MusicProcessRunner {
  private static final List<String> LOCAL_MEDIA_INPUT_OPTIONS = List.of(
      "-protocol_whitelist", "file",
      "-format_whitelist", "aac,asf,flac,jpeg_pipe,matroska,mov,mp3,ogg,png_pipe,wav");
  private static final Duration TERMINATION_GRACE = Duration.ofSeconds(2);
  private final Duration timeout;
  private final int maxOutputBytes;
  private final MusicExecutableResolver executables;

  public JdkMusicProcessRunner(Duration timeout, int maxOutputBytes) {
    this(timeout, maxOutputBytes, MusicExecutableResolver.identity());
  }

  public JdkMusicProcessRunner(
      Duration timeout,
      int maxOutputBytes,
      MusicExecutableResolver executables) {
    this.timeout = timeout;
    this.maxOutputBytes = maxOutputBytes;
    this.executables = executables;
  }

  @Override
  public MusicProcessResult run(List<String> command) {
    if (command == null || command.isEmpty() || command.stream().anyMatch(String::isBlank)) {
      throw new MusicProbeException("Media command is invalid.");
    }
    Process process;
    try {
      List<String> resolved = resolveCommand(command);
      process = new ProcessBuilder(resolved).start();
    } catch (IOException failure) {
      throw new MusicProbeException("Media process could not start.", failure);
    }

    try (var readers = Executors.newThreadPerTaskExecutor(
        Thread.ofVirtual().name("music-process-output-", 0).factory())) {
      Future<BoundedOutput> stdout = readers.submit(
          () -> readBounded(process.getInputStream(), maxOutputBytes));
      Future<BoundedOutput> stderr = readers.submit(
          () -> readBounded(process.getErrorStream(), maxOutputBytes));
      boolean completed = process.waitFor(Math.max(1, timeout.toMillis()), TimeUnit.MILLISECONDS);
      if (!completed) {
        terminate(process);
      }
      var out = awaitOutput(stdout);
      var err = awaitOutput(stderr);
      return new MusicProcessResult(
          out.text(), err.text(), completed ? process.exitValue() : -1,
          !completed, out.truncated() || err.truncated());
    } catch (InterruptedException failure) {
      Thread.currentThread().interrupt();
      terminate(process);
      return new MusicProcessResult("", "", -1, true, false);
    }
  }

  private List<String> resolveCommand(List<String> command) {
    var resolved = new ArrayList<String>();
    resolved.add(executables.resolve(command.getFirst()));
    for (String argument : command.subList(1, command.size())) {
      if (executables.usesVerifiedLinuxImage() && argument.equals("-i")) {
        resolved.addAll(LOCAL_MEDIA_INPUT_OPTIONS);
      }
      resolved.add(argument);
    }
    return resolved;
  }

  static BoundedOutput awaitOutput(Future<BoundedOutput> outputTask)
      throws InterruptedException {
    try {
      return outputTask.get(TERMINATION_GRACE.toMillis(), TimeUnit.MILLISECONDS);
    } catch (InterruptedException failure) {
      outputTask.cancel(true);
      throw failure;
    } catch (ExecutionException | TimeoutException | CancellationException failure) {
      outputTask.cancel(true);
      return new BoundedOutput("", true);
    }
  }

  private static BoundedOutput readBounded(InputStream input, int limit) throws IOException {
    try (input; var output = new ByteArrayOutputStream(Math.min(limit, 8192))) {
      var buffer = new byte[8192];
      int total = 0;
      boolean truncated = false;
      int read;
      while ((read = input.read(buffer)) >= 0) {
        int retained = Math.min(read, Math.max(0, limit - total));
        if (retained > 0) {
          output.write(buffer, 0, retained);
        }
        total += retained;
        if (retained < read) {
          truncated = true;
        }
      }
      return new BoundedOutput(output.toString(StandardCharsets.UTF_8), truncated);
    }
  }

  private static void terminate(Process process) {
    try {
      process.descendants().forEach(ProcessHandle::destroyForcibly);
    } catch (RuntimeException ignored) {
      // The root process still receives a forceful termination below.
    } finally {
      process.destroyForcibly();
    }
  }

  record BoundedOutput(String text, boolean truncated) {
  }
}

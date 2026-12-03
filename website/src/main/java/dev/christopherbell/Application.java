package dev.christopherbell;

import dev.christopherbell.music.transfer.MusicRevisionTransfer;
import java.util.Arrays;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Spring Boot application entry point.
 *
 * <p>Bootstraps the application context and starts the embedded web server.</p>
 */
@SpringBootApplication
public class Application {
  /**
   * Starts the Spring Boot application.
   *
   * @param args command-line arguments
   */
  public static void main(String[] args) {
    if (args.length > 0 && args[0].equals("music-transfer")) {
      MusicRevisionTransfer.run(Arrays.copyOfRange(args, 1, args.length));
      return;
    }
    SpringApplication.run(Application.class, args);
  }
}

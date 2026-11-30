package dev.christopherbell.view.content;

import dev.christopherbell.view.ViewIndexingPolicy;
import java.net.URI;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;

/**
 * Serves general content pages that are not part of a tool or authenticated
 * Void workflow.
 */
@Controller
public class ContentViewController {

  /**
   * Serves the home page.
   *
   * @return {@code index.html}
   */
  @RequestMapping(value = "/")
  public String getHomePage() {
    return "index.html";
  }

  /**
   * Serves the Blog page.
   *
   * @return {@code blog.html}
   */
  @GetMapping(value = "/blog")
  public String getBlogPage() {
    return "blog.html";
  }

  /**
   * Serves the Photos page.
   *
   * @return {@code photo/photography.html}
   */
  @GetMapping(value = "/photos")
  public String getPhotosPage() {
    return "photo/photography.html";
  }

  /**
   * Serves the photography usage terms.
   *
   * @return {@code photo/usage.html}
   */
  @GetMapping(value = "/photos/usage")
  public String getPhotoUsagePage() {
    return "photo/usage.html";
  }

  /** Retires former offer and preview URLs without retaining or serving product content. */
  @GetMapping({"/software-handoff-kit", "/software-handoff-kit/preview"})
  public ResponseEntity<Void> getRemovedSoftwareHandoffOffer() {
    return ResponseEntity.status(HttpStatus.GONE)
        .header(HttpHeaders.CACHE_CONTROL, "no-store")
        .header("X-Robots-Tag", "noindex")
        .build();
  }

  /**
   * Serves the Back Office page shell.
   *
   * @return {@code back-office.html}
   */
  @GetMapping(value = "/back-office")
  public String getBackOfficePage(Model model) {
    ViewIndexingPolicy.noIndex(model);
    return "back-office.html";
  }

  /** Preserves bookmarks for the Command Center section of Back Office. */
  @GetMapping(value = "/command-center")
  public ResponseEntity<Void> redirectCommandCenterToBackOffice() {
    return ResponseEntity.status(HttpStatus.FOUND)
        .location(URI.create("/back-office#command-center"))
        .header("X-Robots-Tag", "noindex")
        .build();
  }

  /**
   * Serves the data-free shared-folder page shell.
   *
   * @return {@code shared-folder.html}
   */
  @GetMapping(value = "/shared")
  public String getSharedFolderPage(Model model) {
    ViewIndexingPolicy.noIndex(model);
    return "shared-folder.html";
  }

  /** Serves the public Music page shell; its data APIs enforce fresh Music permissions. */
  @GetMapping(value = "/music")
  public String getMusicPage(Model model) {
    ViewIndexingPolicy.noIndex(model);
    return "music.html";
  }

  /**
   * Serves the report page.
   *
   * @return {@code report.html}
   */
  @GetMapping(value = "/report")
  public String getReportPage(Model model) {
    ViewIndexingPolicy.noIndex(model);
    return "report.html";
  }

  /**
   * Serves The Bell home page.
   *
   * @return {@code thebell/index.html}
   */
  @GetMapping(value = "/thebell")
  public String getTheBellHomePage() {
    return "thebell/index.html";
  }

  /**
   * Serves The Bell "Tony" page.
   *
   * @return {@code thebell/tony.html}
   */
  @GetMapping(value = "/thebell/tony")
  public String getTheBellTonyPage() {
    return "thebell/tony.html";
  }
}

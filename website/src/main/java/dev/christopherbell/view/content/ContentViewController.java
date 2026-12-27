package dev.christopherbell.view.content;

import dev.christopherbell.view.ViewIndexingPolicy;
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
   * Serves the Back Office page shell.
   *
   * @return {@code back-office.html}
   */
  @GetMapping(value = "/back-office")
  public String getBackOfficePage(Model model) {
    ViewIndexingPolicy.noIndex(model);
    return "back-office.html";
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
}

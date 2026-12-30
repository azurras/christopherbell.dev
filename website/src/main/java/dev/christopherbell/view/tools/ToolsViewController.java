package dev.christopherbell.view.tools;

import dev.christopherbell.canesboxtracker.api.CanesBoxPagePreview;
import dev.christopherbell.canesboxtracker.api.CanesBoxPagePreviewProvider;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

/**
 * Serves standalone tool pages.
 */
@Controller
public class ToolsViewController {
  private final CanesBoxPagePreviewProvider canesBoxPagePreviewProvider;

  /** Creates the controller backed by the published Box Index preview provider API. */
  public ToolsViewController(CanesBoxPagePreviewProvider canesBoxPagePreviewProvider) {
    this.canesBoxPagePreviewProvider = canesBoxPagePreviewProvider;
  }

  /** Serves the public browser interface for the shared Java survival world. */
  @GetMapping({"/survive", "/survive/"})
  public String getSurvivePage() {
    return "survive.html";
  }

  /**
   * Serves the Cane's Box Tracker tool with live optional metro-specific Open Graph preview tags.
   *
   * @param metro optional metro name for share previews
   * @param model view model for dynamic preview metadata
   * @return {@code canes-box-tracker.html}
   */
  @GetMapping(value = {"/canes-box-tracker", "/canes-box-tracker/"})
  public String getCanesBoxTrackerPage(
      @RequestParam(name = "metro", required = false) String metro,
      Model model
  ) {
    CanesBoxPagePreview preview = canesBoxPagePreviewProvider.buildPagePreviewMetadata(metro);
    model.addAttribute("pageTitle", preview.pageTitle());
    model.addAttribute("previewTitle", preview.previewTitle());
    model.addAttribute("previewDescription", preview.previewDescription());
    model.addAttribute("previewUrl", preview.previewUrl());
    return "canes-box-tracker.html";
  }
}

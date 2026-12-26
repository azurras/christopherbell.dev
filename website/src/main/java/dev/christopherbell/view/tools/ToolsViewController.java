package dev.christopherbell.view.tools;

import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Serves standalone tool pages.
 */
@Controller
public class ToolsViewController {

  /** Serves the public browser interface for the shared Java survival world. */
  @GetMapping({"/survive", "/survive/"})
  public String getSurvivePage() {
    return "survive.html";
  }

  /** Serves the public, data-free monitor pilot shell; customer APIs stay protected. */
  @GetMapping("/site-monitor")
  public String getSiteMonitorPage() {
    return "site-monitor.html";
  }

  private static final int MAX_METRO_QUERY_LENGTH = 80;
  private static final String CANES_CANONICAL_URL = "https://www.christopherbell.dev/canes-box-tracker";

  /**
   * Serves the Cane's Box Tracker tool with optional metro-specific Open Graph preview tags.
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
    String cleanMetro = sanitizeMetroParam(metro);
    if (cleanMetro.isEmpty()) {
      model.addAttribute("pageTitle", "Raising Canes Box Index");
      model.addAttribute("previewTitle", "CB | Raising Canes Box Index");
      model.addAttribute("previewDescription",
          "Weekly average Box Combo prices across major Raising Canes metros.");
      model.addAttribute("previewUrl", CANES_CANONICAL_URL);
    } else {
      model.addAttribute("pageTitle", cleanMetro + " | Raising Canes Box Index");
      model.addAttribute("previewTitle", "CB | " + cleanMetro + " Box Combo Index");
      model.addAttribute("previewDescription",
          "Weekly verified Raising Canes Box Combo price trend for " + cleanMetro + ".");
      model.addAttribute("previewUrl", UriComponentsBuilder.fromUriString(CANES_CANONICAL_URL)
          .queryParam("metro", cleanMetro)
          .build()
          .encode()
          .toUriString());
    }
    return "canes-box-tracker.html";
  }

  private static String sanitizeMetroParam(String rawMetro) {
    if (rawMetro == null) {
      return "";
    }
    String withoutControls = rawMetro.replaceAll("[\\p{Cntrl}]+", " ").trim().replaceAll("\\s{2,}", " ");
    if (withoutControls.length() > MAX_METRO_QUERY_LENGTH) {
      return withoutControls.substring(0, MAX_METRO_QUERY_LENGTH).trim();
    }
    return withoutControls;
  }

  /**
   * Serves the VIN decoder tool.
   *
   * @return {@code vin-decoder.html}
   */
  @GetMapping(value = "/vin-decoder")
  public String getVinDecoderPage() {
    return "vin-decoder.html";
  }

  /**
   * Serves the ZIP coordinate lookup tool.
   *
   * @return {@code zip-coordinates.html}
   */
  @GetMapping(value = "/zip-coordinates")
  public String getZipCoordinatesPage() {
    return "zip-coordinates.html";
  }
}

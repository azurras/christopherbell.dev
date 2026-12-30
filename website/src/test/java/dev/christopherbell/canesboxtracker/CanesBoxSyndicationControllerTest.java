package dev.christopherbell.canesboxtracker;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.CachedHistoryView;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.HistoryView;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(CanesBoxSyndicationController.class)
@AutoConfigureMockMvc(addFilters = false)
@Import(CanesBoxSyndicationService.class)
class CanesBoxSyndicationControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean private CanesBoxTrackerService trackerService;

  @BeforeEach
  void setUp() {
    when(trackerService.getCachedHistory(HistoryView.SUMMARY))
        .thenReturn(new CachedHistoryView(new CanesBoxTrackerHistory(null, List.of()), "W/\"empty\""));
  }

  @Test
  void atomFeedSetsHeadersAndSupportsConditional304Variants() throws Exception {
    var result = mockMvc.perform(get("/canes-box-tracker/feed.xml"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith("application/atom+xml"))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, CanesBoxSyndicationService.PUBLIC_CACHE_CONTROL))
        .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING))
        .andReturn();

    String weakTag = result.getResponse().getHeader(HttpHeaders.ETAG);
    assertThat(weakTag).isNotNull().matches("^W/\"[0-9a-f]{32}\"$");
    String strongTag = weakTag.substring(2);

    for (String headerValue : List.of(weakTag, strongTag, "\"other\", " + weakTag, "*")) {
      mockMvc.perform(get("/canes-box-tracker/feed.xml")
              .header(HttpHeaders.IF_NONE_MATCH, headerValue))
          .andExpect(status().isNotModified())
          .andExpect(header().string(HttpHeaders.ETAG, weakTag))
          .andExpect(header().string(HttpHeaders.CACHE_CONTROL, CanesBoxSyndicationService.PUBLIC_CACHE_CONTROL))
          .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING))
          .andExpect(content().string(""));
    }

    mockMvc.perform(get("/canes-box-tracker/feed.xml")
            .header(HttpHeaders.IF_NONE_MATCH, "W/\"00000000000000000000000000000000\""))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.ETAG, weakTag));
  }

  @Test
  void badgeSvgSetsNosniffHeadersSupports304AndEscapesHostileMetro() throws Exception {
    var result = mockMvc.perform(get("/canes-box-tracker/badge.svg"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith("image/svg+xml"))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, CanesBoxSyndicationService.PUBLIC_CACHE_CONTROL))
        .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING))
        .andExpect(header().string("X-Content-Type-Options", "nosniff"))
        .andReturn();

    String weakTag = result.getResponse().getHeader(HttpHeaders.ETAG);
    assertThat(weakTag).isNotNull().matches("^W/\"[0-9a-f]{32}\"$");

    for (String headerValue : List.of(weakTag, weakTag.substring(2), "\"other\", " + weakTag, "*")) {
      mockMvc.perform(get("/canes-box-tracker/badge.svg")
              .header(HttpHeaders.IF_NONE_MATCH, headerValue))
          .andExpect(status().isNotModified())
          .andExpect(header().string(HttpHeaders.ETAG, weakTag))
          .andExpect(header().string(HttpHeaders.CACHE_CONTROL, CanesBoxSyndicationService.PUBLIC_CACHE_CONTROL))
          .andExpect(header().string(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING))
          .andExpect(header().string("X-Content-Type-Options", "nosniff"))
          .andExpect(content().string(""));
    }

    var xssResult = mockMvc.perform(get("/canes-box-tracker/badge.svg")
            .param("metro", "<script>alert(1)</script>"))
        .andExpect(status().isOk())
        .andExpect(header().string("X-Content-Type-Options", "nosniff"))
        .andReturn();
    assertThat(xssResult.getResponse().getContentAsString())
        .doesNotContain("<script>")
        .contains("&lt;script&gt;alert(1)&lt;/script&gt;");
  }
}

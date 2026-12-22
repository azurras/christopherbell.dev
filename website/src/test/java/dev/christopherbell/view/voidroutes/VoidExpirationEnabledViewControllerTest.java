package dev.christopherbell.view.voidroutes;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@TestPropertySource(properties = {"posts.expiration.enabled=true"})
@WebMvcTest(controllers = VoidViewController.class)
@AutoConfigureMockMvc(addFilters = false)
class VoidExpirationEnabledViewControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean private VoidPostSocialPreviewService postPreviews;
  @MockitoBean private VoidUserSocialPreviewService userPreviews;

  @Test
  void voidHomeRestoresExpirationCopyRulesAndSortWhenEnabled() throws Exception {
    mockMvc.perform(get("/void"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("Nothing lasts unless people care.")))
        .andExpect(content().string(containsString("Every thread starts with 24 hours.")))
        .andExpect(content().string(containsString("id=\"feedSort\"")))
        .andExpect(content().string(containsString("Expiring Soon")));
  }

  @Test
  void voidExploreRestoresFadingAndRevivedPanelsWhenEnabled() throws Exception {
    mockMvc.perform(get("/void/explore"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("Find new, fading, and recently revived conversations in the Void.")))
        .andExpect(content().string(org.hamcrest.Matchers.not(
            containsString("Find new conversations, topics, and people in the Void."))))
        .andExpect(content().string(containsString("data-discovery-section=\"fading\"")))
        .andExpect(content().string(containsString("data-discovery-section=\"revived\"")));
  }

  @Test
  void postPagesRestoreExpirationCopyWhenEnabled() throws Exception {
    when(postPreviews.preview("post-1"))
        .thenReturn(new VoidPostSocialPreview("@alice in the Void", "Hi · Temporary thread."));
    when(postPreviews.preview("missing"))
        .thenThrow(new ResourceNotFoundException("missing"));

    mockMvc.perform(get("/p/post-1"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("Replies add 24 hours to the entire thread.")));
    mockMvc.perform(get("/p/missing"))
        .andExpect(status().isNotFound())
        .andExpect(content().string(containsString("Nothing lasts unless people care.")));
  }
}

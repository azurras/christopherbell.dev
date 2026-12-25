package dev.christopherbell.post.bookmark;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.post.feed.PostFeedPage;
import dev.christopherbell.post.model.PostFeedItem;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;

class PostBookmarkControllerTest {
  @Test
  void bookmarkEndpointsReturnNoStoreAndDelegateToService() throws Exception {
    var service = mock(PostBookmarkService.class);
    var controller = new PostBookmarkController(service);
    var page = new PostFeedPage(
        List.of(PostFeedItem.builder().id("p1").bookmarked(true).build()), null);
    when(service.getMyBookmarksPage("c1", 10)).thenReturn(page);

    var putRes = controller.bookmark("p1");
    assertThat(putRes.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(putRes.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL)).contains("no-store");
    verify(service).bookmark("p1");

    var delRes = controller.unbookmark("p1");
    assertThat(delRes.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(delRes.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL)).contains("no-store");
    verify(service).unbookmark("p1");

    var getRes = controller.bookmarks("c1", 10);
    assertThat(getRes.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(getRes.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL)).contains("no-store");
    assertThat(getRes.getBody()).isNotNull();
    assertThat(getRes.getBody().getPayload()).isEqualTo(page);
  }
}

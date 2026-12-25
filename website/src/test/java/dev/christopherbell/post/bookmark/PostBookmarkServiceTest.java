package dev.christopherbell.post.bookmark;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.api.AccountBookmarkPort;
import dev.christopherbell.account.api.AccountUsernameLookupPort;
import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.post.PostRepository;
import dev.christopherbell.post.expiration.PostExpirationService;
import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class PostBookmarkServiceTest {
  @Test
  void bookmarkRejectsBlankOrMissingPostAndSavesActivePost() throws Exception {
    var bookmarks = mock(AccountBookmarkPort.class);
    var usernames = mock(AccountUsernameLookupPort.class);
    var currentAccount = mock(CurrentAccountPort.class);
    var posts = mock(PostRepository.class);
    var expiration = mock(PostExpirationService.class);
    var assembler = mock(PostFeedItemAssembler.class);
    var service = new PostBookmarkService(
        bookmarks, usernames, currentAccount, posts, expiration, assembler);

    assertThatThrownBy(() -> service.bookmark("   "))
        .isInstanceOf(InvalidRequestException.class);
    when(posts.findById("missing")).thenReturn(Optional.empty());
    assertThatThrownBy(() -> service.bookmark("missing"))
        .isInstanceOf(ResourceNotFoundException.class);

    var post = Post.builder().id("p1").accountId("a2").text("hi").createdOn(Instant.now()).build();
    when(posts.findById("p1")).thenReturn(Optional.of(post));
    when(expiration.isExpired(post)).thenReturn(false);
    when(currentAccount.currentAccountId()).thenReturn("a1");

    service.bookmark("p1");
    verify(bookmarks).addBookmark("a1", "p1");
    verify(bookmarks, never()).addBookmark("a1", "missing");
  }

  @Test
  void unbookmarkIsIdempotentAndRejectsBlankId() throws Exception {
    var bookmarks = mock(AccountBookmarkPort.class);
    var currentAccount = mock(CurrentAccountPort.class);
    var service = new PostBookmarkService(
        bookmarks,
        mock(AccountUsernameLookupPort.class),
        currentAccount,
        mock(PostRepository.class),
        mock(PostExpirationService.class),
        mock(PostFeedItemAssembler.class));

    assertThatThrownBy(() -> service.unbookmark(""))
        .isInstanceOf(InvalidRequestException.class);

    when(currentAccount.currentAccountId()).thenReturn("a1");
    service.unbookmark("gone");
    verify(bookmarks).removeBookmark("a1", "gone");
  }

  @Test
  void getMyBookmarksPagePreservesOrderSkipsVanishedAndPaginates() throws Exception {
    var bookmarks = mock(AccountBookmarkPort.class);
    var usernames = mock(AccountUsernameLookupPort.class);
    var currentAccount = mock(CurrentAccountPort.class);
    var posts = mock(PostRepository.class);
    var expiration = mock(PostExpirationService.class);
    var assembler = mock(PostFeedItemAssembler.class);
    var service = new PostBookmarkService(
        bookmarks, usernames, currentAccount, posts, expiration, assembler);

    var p3 = Post.builder().id("p3").accountId("u1").text("three").build();
    var p1 = Post.builder().id("p1").accountId("u2").text("one").build();
    when(currentAccount.currentAccountId()).thenReturn("viewer");
    when(bookmarks.listBookmarkedPostIds("viewer")).thenReturn(List.of("p3", "vanished", "p1"));
    when(posts.findAllById(List.of("p3", "vanished", "p1"))).thenReturn(List.of(p1, p3));
    when(usernames.usernamesByAccountIds(anyList())).thenReturn(Map.of("u1", "alice", "u2", "bob"));
    when(assembler.assemble(eq(List.of(p3)), anyMap(), eq("viewer")))
        .thenReturn(List.of(PostFeedItem.builder().id("p3").bookmarked(true).build()));

    var page = service.getMyBookmarksPage(null, 1);
    assertThat(page.items()).extracting(PostFeedItem::id).containsExactly("p3");
    assertThat(page.nextCursor()).isEqualTo("p3");

    assertThatThrownBy(() -> service.getMyBookmarksPage("unknown", 10))
        .isInstanceOf(InvalidRequestException.class);
    assertThatThrownBy(() -> service.getMyBookmarksPage(null, 51))
        .isInstanceOf(InvalidRequestException.class);
  }
}

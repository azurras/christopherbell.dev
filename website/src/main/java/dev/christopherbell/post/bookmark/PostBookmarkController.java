package dev.christopherbell.post.bookmark;

import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.model.Response;
import dev.christopherbell.post.feed.PostFeedPage;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Authenticated API for saving and listing bookmarked Void posts. */
@RequiredArgsConstructor
@RequestMapping("/api/posts/2026-07-29")
@RestController
public class PostBookmarkController {
  private final PostBookmarkService bookmarkService;

  /** Bookmarks an active post for the signed-in account. */
  @PutMapping(value = "/{postId}/bookmark", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('USER')")
  public ResponseEntity<Response<Void>> bookmark(@PathVariable String postId)
      throws InvalidRequestException, ResourceNotFoundException {
    bookmarkService.bookmark(postId);
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(Response.<Void>builder().success(true).build());
  }

  /** Removes a bookmarked post for the signed-in account. */
  @DeleteMapping(value = "/{postId}/bookmark", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('USER')")
  public ResponseEntity<Response<Void>> unbookmark(@PathVariable String postId)
      throws InvalidRequestException {
    bookmarkService.unbookmark(postId);
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(Response.<Void>builder().success(true).build());
  }

  /** Lists the signed-in account's bookmarked posts newest first. */
  @GetMapping(value = "/bookmarks", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('USER')")
  public ResponseEntity<Response<PostFeedPage>> bookmarks(
      @RequestParam(value = "cursor", required = false) String cursor,
      @RequestParam(value = "size", required = false, defaultValue = "20") int size
  ) throws InvalidRequestException {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(Response.<PostFeedPage>builder()
            .payload(bookmarkService.getMyBookmarksPage(cursor, size))
            .success(true)
            .build());
  }
}

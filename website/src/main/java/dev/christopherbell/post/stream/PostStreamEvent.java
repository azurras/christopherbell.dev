package dev.christopherbell.post.stream;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import dev.christopherbell.post.model.PostLinkPreview;
import dev.christopherbell.post.model.PostTopic;
import java.time.Instant;
import java.util.List;

/**
 * Public Void feed Server-Sent Event payload.
 *
 * <p>Never carries viewer-specific like state: {@code post-created} always sends
 * {@code liked=false}, and {@code post-liked} carries aggregate counters only.</p>
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record PostStreamEvent(
    String type,
    String postId,
    String rootId,
    String parentId,
    PostFeedItem post,
    String text,
    Instant editedOn,
    List<PostLinkPreview> linkPreviews,
    List<PostTopic> topics,
    Integer likesCount,
    Instant expiresOn,
    Instant lastExtendedOn
) {
  public static final String TYPE_CREATED = "post-created";
  public static final String TYPE_UPDATED = "post-updated";
  public static final String TYPE_LIKED = "post-liked";
  public static final String TYPE_DELETED = "post-deleted";

  public static PostStreamEvent postCreated(PostFeedItem publicPost) {
    return new PostStreamEvent(
        TYPE_CREATED,
        publicPost.id(),
        publicPost.rootId(),
        publicPost.parentId(),
        publicPost,
        null,
        null,
        null,
        null,
        null,
        null,
        null);
  }

  public static PostStreamEvent postUpdated(Post savedPost) {
    return new PostStreamEvent(
        TYPE_UPDATED,
        savedPost.getId(),
        savedPost.getRootId(),
        savedPost.getParentId(),
        null,
        savedPost.getText(),
        savedPost.getEditedOn(),
        savedPost.getLinkPreviews(),
        savedPost.getTopics(),
        null,
        null,
        null);
  }

  public static PostStreamEvent postLiked(PostFeedItem updatedItem) {
    return new PostStreamEvent(
        TYPE_LIKED,
        updatedItem.id(),
        updatedItem.rootId(),
        updatedItem.parentId(),
        null,
        null,
        null,
        null,
        null,
        updatedItem.likesCount(),
        updatedItem.expiresOn(),
        updatedItem.lastExtendedOn());
  }

  public static PostStreamEvent postDeleted(Post deletedPost) {
    return new PostStreamEvent(
        TYPE_DELETED,
        deletedPost.getId(),
        deletedPost.getRootId(),
        deletedPost.getParentId(),
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null);
  }
}

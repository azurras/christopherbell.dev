package dev.christopherbell.post;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.AccountServiceStub;
import dev.christopherbell.account.follow.AccountFollowStore;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.trust.AccountTrustService;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.pagination.StableCursorCodec;
import dev.christopherbell.notification.delivery.NotificationDeliveryService;
import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.post.abuse.NewAccountVoidMutationLimiter;
import dev.christopherbell.post.abuse.VoidMutationKind;
import dev.christopherbell.post.creation.PostCreationService;
import dev.christopherbell.post.feed.PostEngagementQueryRepository;
import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.feed.PostFeedQueryRepository;
import dev.christopherbell.post.feed.PostFeedService;
import dev.christopherbell.post.feed.PostFeedSlice;
import dev.christopherbell.post.feed.PostFeedVisibility;
import dev.christopherbell.post.hide.HiddenPostThreadService;
import dev.christopherbell.post.interaction.PostInteractionService;
import dev.christopherbell.post.lifecycle.PostLifecycleService;
import dev.christopherbell.post.like.PostLikeStore;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostCreateRequest;
import dev.christopherbell.post.model.PostDetail;
import dev.christopherbell.post.model.PostLinkPreview;
import dev.christopherbell.post.model.PostTopic;
import dev.christopherbell.post.preview.PostLinkPreviewService;
import dev.christopherbell.post.thread.PostThreadService;
import dev.christopherbell.post.topic.PostTopicExtractor;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
public class PostServiceTest {
  private static final Instant NOW = Instant.parse("2026-07-29T03:00:00Z");
  @Mock private PostRepository postRepository;
  @Mock private AccountRepository accountRepository;
  @Mock private PostMapper postMapper;
  @Mock private CurrentAccountPort permissionService;
  @Mock private NotificationDeliveryService notificationDeliveryService;
  @Mock private PostLinkPreviewService postLinkPreviewService;
  @Mock private AccountTrustService accountTrustService;
  @Mock private HiddenPostThreadService hiddenPostThreadService;
  @Mock private PostFeedQueryRepository postFeedQueryRepository;
  @Mock private NewAccountVoidMutationLimiter mutationLimiter;
  @Mock private AccountFollowStore follows;
  @Mock private PostEngagementQueryRepository engagement;
  @Mock private PostLikeStore postLikes;
  private PostService postService;
  private PostLifecycleService postLifecycleService;
  private Clock clock;

  @BeforeEach
  void setUp() {
    clock = Clock.fixed(NOW, ZoneOffset.UTC);
    postLifecycleService = new PostLifecycleService(postRepository, null, clock);
    lenient().when(accountTrustService.hiddenAccountIdsForSelf()).thenReturn(Set.of());
    lenient().when(hiddenPostThreadService.hiddenRootIdsForSelf()).thenReturn(Set.of());
    lenient().when(engagement.replyCounts(any())).thenReturn(Map.of());
    lenient().when(postLikes.counts(any())).thenReturn(Map.of());
    lenient().when(postLikes.likedPostIds(any(), any())).thenReturn(Set.of());
    var feedItems = new PostFeedItemAssembler(engagement, postLikes);
    var postStreamService = new dev.christopherbell.post.stream.PostStreamService(feedItems);
    postService = new PostService(
        permissionService,
        new PostCreationService(
            postRepository,
            accountRepository,
            postMapper,
            notificationDeliveryService,
            postLinkPreviewService,
            mutationLimiter,
            new PostTopicExtractor(),
            postStreamService,
            clock),
        new PostFeedService(
            postRepository,
            accountRepository,
            follows,
            postMapper,
            accountTrustService,
            hiddenPostThreadService,
            postFeedQueryRepository,
            new StableCursorCodec(),
            feedItems),
        new PostThreadService(postRepository, accountRepository, feedItems),
        new PostInteractionService(
            postRepository,
            accountRepository,
            postMapper,
            notificationDeliveryService,
            postLifecycleService,
            postLikes,
            feedItems,
            mutationLimiter,
            postStreamService,
            clock));
  }

  @Test
  @DisplayName("Create: valid -> saves and returns detail")
  public void testCreatePost_whenValid_SavesAndReturnsDetail() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var request = PostCreateRequest.builder().text("hello world").build();

    var service = spy(postService);
    doReturn(existing.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));

    var post = Post.builder()
        .id("p1").accountId(existing.getId()).text("hello world")
        .createdOn(Instant.now()).lastUpdatedOn(Instant.now())
        .build();
    when(postRepository.save(any(Post.class))).thenReturn(post);
    var detail = PostDetail.builder().id("p1").accountId(existing.getId()).text("hello world").build();
    when(postMapper.toDetail(eq(post))).thenReturn(detail);

    var result = service.createPost(request);

    assertNotNull(result);
    assertEquals("p1", result.id());
    verify(accountRepository).findById(eq(existing.getId()));
    verify(postRepository).save(any(Post.class));
    verify(notificationDeliveryService).createMentionNotifications(eq(post), eq(existing));
    verify(postMapper).toDetail(eq(post));
    verifyNoMoreInteractions(accountRepository, postRepository, postMapper, notificationDeliveryService);
  }

  @Test
  @DisplayName("Create extracts safe topics at the post write boundary")
  public void testCreatePost_whenTextHasTopics_StoresNormalizedTopics() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var service = spy(postService);
    doReturn(existing.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));
    when(postRepository.save(any(Post.class))).thenAnswer(invocation -> invocation.getArgument(0));
    when(postMapper.toDetail(any(Post.class))).thenReturn(PostDetail.builder().id("p1").build());

    service.createPost(PostCreateRequest.builder().text("#Music and #ＭＵＳＩＣ").build());

    var savedPost = ArgumentCaptor.forClass(Post.class);
    verify(postRepository).save(savedPost.capture());
    assertEquals(List.of(new PostTopic("music", "Music")), savedPost.getValue().getTopics());
  }

  @Test
  @DisplayName("Create stores previews resolved from post links")
  public void testCreatePost_whenTextHasLinks_StoresResolvedPreviews() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var service = spy(postService);
    doReturn(existing.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));
    when(postRepository.save(any(Post.class))).thenAnswer(invocation -> invocation.getArgument(0));
    when(postMapper.toDetail(any(Post.class))).thenReturn(PostDetail.builder().id("p1").build());
    var preview = PostLinkPreview.builder()
        .url("https://example.com/lunch")
        .domain("example.com")
        .title("Lunch")
        .build();
    when(postLinkPreviewService.resolveForText(eq("Go https://example.com/lunch")))
        .thenReturn(List.of(preview));

    service.createPost(PostCreateRequest.builder().text("Go https://example.com/lunch").build());

    var savedPost = ArgumentCaptor.forClass(Post.class);
    verify(postRepository).save(savedPost.capture());
    assertEquals(List.of(preview), savedPost.getValue().getLinkPreviews());
  }

  @Test
  @DisplayName("Create: blank -> 400 InvalidRequestException")
  public void testCreatePost_whenBlank_Throws400() {
    var request = PostCreateRequest.builder().text("   ").build();
    assertThrows(InvalidRequestException.class, () -> postService.createPost(request));
  }

  @Test
  @DisplayName("Create: too long -> 400 InvalidRequestException")
  public void testCreatePost_whenTooLong_Throws400() {
    var longText = "a".repeat(281);
    var request = PostCreateRequest.builder().text(longText).build();
    assertThrows(InvalidRequestException.class, () -> postService.createPost(request));
  }

  @Test
  @DisplayName("Create: account not found -> 404")
  public void testCreatePost_whenAccountMissing_Throws404() {
    var request = PostCreateRequest.builder().text("hello").build();
    var service = spy(postService);
    doReturn("missing").when(service).getSelfId();
    when(accountRepository.findById(eq("missing"))).thenReturn(Optional.empty());

    assertThrows(ResourceNotFoundException.class, () -> service.createPost(request));

    verify(accountRepository).findById(eq("missing"));
    verifyNoMoreInteractions(accountRepository);
  }

  @Test
  @DisplayName("Create: suspended account -> 400 InvalidRequestException")
  public void testCreatePost_whenAccountSuspended_Throws400() {
    var suspended = Account.builder()
        .id("suspended")
        .username("silent")
        .status(AccountStatus.SUSPENDED)
        .build();
    var service = spy(postService);
    doReturn(suspended.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(suspended.getId()))).thenReturn(Optional.of(suspended));

    assertThrows(InvalidRequestException.class, () -> service.createPost(PostCreateRequest.builder()
        .text("hello")
        .build()));

    verify(postRepository, never()).save(any(Post.class));
    verify(notificationDeliveryService, never()).createMentionNotifications(any(Post.class), any(Account.class));
  }

  @Test
  @DisplayName("Create: new-account limit rejects before persistence")
  public void testCreatePost_whenNewAccountLimitReached_DoesNotPersist() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var service = spy(postService);
    doReturn(existing.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));
    doThrow(new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Try again later."))
        .when(mutationLimiter).require(existing, VoidMutationKind.ROOT_POST);

    assertThrows(
        ResponseStatusException.class,
        () -> service.createPost(PostCreateRequest.builder().text("too fast").build()));

    verify(postRepository, never()).save(any(Post.class));
    verify(notificationDeliveryService, never())
        .createMentionNotifications(any(Post.class), any(Account.class));
  }

  @Test
  @DisplayName("Create reply notifies the parent post owner")
  public void testCreatePost_whenReply_NotifiesParentOwner() throws Exception {
    var replier = Account.builder().id("replier").username("replier").build();
    var parentAuthor = Account.builder().id("author").username("author").build();
    var service = spy(postService);
    doReturn(replier.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(replier.getId()))).thenReturn(Optional.of(replier));
    when(accountRepository.findById(eq(parentAuthor.getId()))).thenReturn(Optional.of(parentAuthor));

    var parent = Post.builder()
        .id("parent")
        .rootId("parent")
        .accountId(parentAuthor.getId())
        .text("parent text")
        .createdOn(Instant.now().minus(Duration.ofMinutes(10)))
        .lastUpdatedOn(Instant.now().minus(Duration.ofMinutes(10)))
        .build();
    when(postRepository.findById(eq("parent"))).thenReturn(Optional.of(parent));
    when(postRepository.save(any(Post.class))).thenAnswer(invocation -> invocation.getArgument(0));
    when(postMapper.toDetail(any(Post.class))).thenReturn(PostDetail.builder().id("reply").build());

    service.createPost(PostCreateRequest.builder().text("reply text").parentId("parent").build());

    verify(mutationLimiter).require(eq(replier), eq(VoidMutationKind.REPLY));
    var replyCaptor = ArgumentCaptor.forClass(Post.class);
    verify(notificationDeliveryService)
        .createPostCommentNotification(replyCaptor.capture(), eq(replier), eq(parentAuthor));
    assertEquals("reply text", replyCaptor.getValue().getText());
    assertEquals("parent", replyCaptor.getValue().getParentId());
  }

  @Test
  @DisplayName("GetMy: returns mapped list")
  public void testGetMyPosts_whenSome_ReturnsList() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var service = spy(postService);
    doReturn(existing.getId()).when(service).getSelfId();
    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));

    var p1 = Post.builder().id("p1").accountId(existing.getId()).text("a").build();
    var d1 = PostDetail.builder().id("p1").text("a").build();
    when(postRepository.findByAccountIdOrderByCreatedOnDesc(
        eq(existing.getId()), any(Pageable.class)))
        .thenReturn(List.of(p1));
    when(postMapper.toDetail(eq(p1))).thenReturn(d1);

    var list = service.getMyPosts();
    assertEquals(1, list.size());
    assertEquals("p1", list.get(0).id());
    var page = ArgumentCaptor.forClass(Pageable.class);
    verify(postRepository).findByAccountIdOrderByCreatedOnDesc(
        eq(existing.getId()), page.capture());
    assertEquals(100, page.getValue().getPageSize());
  }

  @Test
  @DisplayName("GetMy: account not found -> 404")
  public void testGetMyPosts_whenAccountMissing_Throws404() {
    var service = spy(postService);
    doReturn("missing").when(service).getSelfId();
    when(accountRepository.findById(eq("missing"))).thenReturn(Optional.empty());

    assertThrows(ResourceNotFoundException.class, service::getMyPosts);
  }

  @Test
  @DisplayName("GetByAccount: invalid id -> 400")
  public void testGetPostsByAccount_whenInvalid_Throws400() {
    assertThrows(InvalidRequestException.class, () -> postService.getPostsByAccountId(null));
    assertThrows(InvalidRequestException.class, () -> postService.getPostsByAccountId("  "));
  }

  @Test
  @DisplayName("GetByAccount: not found -> 404")
  public void testGetPostsByAccount_whenMissing_Throws404() {
    when(accountRepository.findById(eq("missing"))).thenReturn(Optional.empty());
    assertThrows(ResourceNotFoundException.class, () -> postService.getPostsByAccountId("missing"));
  }

  @Test
  @DisplayName("GetByAccount: returns mapped list")
  public void testGetPostsByAccount_whenSome_ReturnsList() throws Exception {
    var existing = AccountServiceStub.getAccountWhenExistsStub();
    var p1 = Post.builder().id("p1").accountId(existing.getId()).text("t").build();
    var d1 = PostDetail.builder().id("p1").text("t").build();

    when(accountRepository.findById(eq(existing.getId()))).thenReturn(Optional.of(existing));
    when(postRepository.findByAccountIdOrderByCreatedOnDesc(
        eq(existing.getId()), any(Pageable.class)))
        .thenReturn(List.of(p1));
    when(postMapper.toDetail(eq(p1))).thenReturn(d1);

    var list = postService.getPostsByAccountId(existing.getId());
    assertEquals(1, list.size());
    assertEquals("p1", list.get(0).id());

    verify(accountRepository).findById(eq(existing.getId()));
    verify(postRepository).findByAccountIdOrderByCreatedOnDesc(
        eq(existing.getId()), any(Pageable.class));
    verify(postMapper).toDetail(eq(p1));
    verifyNoMoreInteractions(accountRepository, postRepository, postMapper);
  }

  @Test
  @DisplayName("Toggle like updates like counters and lastExtendedOn without expiration")
  public void testToggleLike_updatesLikeCounters() throws Exception {
    var author = Account.builder().id("author").username("author").build();
    var liker = Account.builder().id("liker").username("liker").build();
    var likerId = "liker";
    var service = spy(postService);
    doReturn(likerId).when(service).getSelfId();

    var created = NOW.minus(Duration.ofHours(1));
    var post = Post.builder()
        .id("p1")
        .accountId(author.getId())
        .text("hello")
        .createdOn(created)
        .lastUpdatedOn(created)
        .likesCount(0)
        .build();

    when(postRepository.findById(eq("p1"))).thenReturn(Optional.of(post));
    when(accountRepository.findById(eq(author.getId()))).thenReturn(Optional.of(author));
    when(accountRepository.findById(eq(liker.getId()))).thenReturn(Optional.of(liker));
    when(postRepository.save(any(Post.class))).thenReturn(post);
    when(postLikes.exists("p1", "liker")).thenReturn(false, true);
    when(postLikes.like("p1", "liker", NOW))
        .thenReturn(new PostLikeStore.LikeTransition(true, false));
    when(postLikes.unlike("p1", "liker"))
        .thenReturn(new PostLikeStore.LikeTransition(false, true));
    when(postLikes.likedPostIds("liker", List.of("p1")))
        .thenReturn(Set.of("p1"), Set.of());

    var likedItem = service.toggleLike("p1");
    assertEquals(1, post.getLikesCount());
    assertNotNull(likedItem);
    assertEquals(true, likedItem.liked());
    assertEquals(NOW, post.getLastExtendedOn());

    var unlikedItem = service.toggleLike("p1");
    assertEquals(0, post.getLikesCount());
    assertNotNull(unlikedItem);
    assertEquals(false, unlikedItem.liked());
    assertEquals(NOW, post.getLastExtendedOn());
    verify(mutationLimiter).require(eq(liker), eq(VoidMutationKind.KEEP_ALIVE));
    verify(notificationDeliveryService).createPostLikeNotification(eq(post), eq(liker), eq(author));
  }

  @Test
  @DisplayName("GlobalFeed: returns newest posts with usernames")
  public void testGetGlobalFeed_returnsMappedItems() {
    var preview = PostLinkPreview.builder()
        .url("https://example.com")
        .domain("example.com")
        .title("Example")
        .build();
    var p1 = Post.builder()
        .id("p1")
        .accountId("a1")
        .text("t1")
        .createdOn(Instant.now())
        .linkPreviews(List.of(preview))
        .build();
    var p2 = Post.builder().id("p2").accountId("a2").text("t2").createdOn(Instant.now()).build();
    when(postFeedQueryRepository.global(
        eq(Optional.empty()), eq(20), any(PostFeedVisibility.class)))
        .thenReturn(new PostFeedSlice(List.of(p1, p2), null));
    when(accountRepository.findAllById(eq(List.of("a1", "a2"))))
        .thenReturn(List.of(
            Account.builder().id("a1").username("user1").build(),
            Account.builder().id("a2").username("user2").build()
        ));

    var result = postService.getGlobalFeed(null, 20);
    assertEquals(2, result.size());
    assertEquals("p1", result.get(0).id());
    assertEquals("user1", result.get(0).username());
    assertEquals(List.of(preview), result.get(0).linkPreviews());
    assertEquals("p2", result.get(1).id());
    assertEquals("user2", result.get(1).username());
  }

  @Test
  @DisplayName("GlobalFeed: unexpected identity failure remains visible")
  void getGlobalFeed_whenIdentityResolutionHasUnexpectedFailure_propagatesFailure() {
    var service = spy(postService);
    var identityFailure = new IllegalArgumentException("invalid identity state");
    doThrow(identityFailure).when(service).getSelfId();

    var thrown = assertThrows(
        IllegalArgumentException.class,
        () -> service.getGlobalFeed(null, 20));

    assertEquals(identityFailure, thrown);
  }

  @Test
  @DisplayName("GlobalFeed: hides muted accounts and hidden threads for signed-in users")
  public void testGetGlobalFeed_filtersMutedAccountsAndHiddenThreads() {
    var created = Instant.now().minus(Duration.ofMinutes(5));
    var visible = Post.builder()
        .id("visible")
        .accountId("visible-account")
        .text("shown")
        .createdOn(created)
        .build();
    var service = spy(postService);

    doReturn("self").when(service).getSelfId();
    when(accountTrustService.hiddenAccountIdsForSelf()).thenReturn(Set.of("muted-account"));
    when(hiddenPostThreadService.hiddenRootIdsForSelf()).thenReturn(Set.of("hidden-root"));
    when(postFeedQueryRepository.global(
        eq(Optional.empty()), eq(20), any(PostFeedVisibility.class)))
        .thenReturn(new PostFeedSlice(List.of(visible), null));
    when(accountRepository.findAllById(eq(List.of("visible-account"))))
        .thenReturn(List.of(
            Account.builder().id("visible-account").username("visibleUser").build()));
    var result = service.getGlobalFeed(null, 20);

    assertEquals(1, result.size());
    assertEquals("visible", result.get(0).id());
    assertEquals("visibleUser", result.get(0).username());
    var visibility = ArgumentCaptor.forClass(PostFeedVisibility.class);
    verify(postFeedQueryRepository).global(
        eq(Optional.empty()), eq(20), visibility.capture());
    assertEquals(Set.of("muted-account"), visibility.getValue().excludedAccountIds());
    assertEquals(Set.of("hidden-root"), visibility.getValue().excludedRootIds());
  }

  @Test
  @DisplayName("FollowingFeed: returns posts from followed accounts")
  public void testGetFollowingFeed_returnsFollowedPosts() throws Exception {
    var self = Account.builder()
        .id("self")
        .username("self_user")
        .build();
    var author = Account.builder().id("a1").username("followed").build();
    var post = Post.builder()
        .id("p1")
        .accountId("a1")
        .text("hello")
        .createdOn(Instant.now())
        .likesCount(0)
        .build();
    var service = spy(postService);
    doReturn("self").when(service).getSelfId();

    when(accountRepository.findById(eq("self"))).thenReturn(Optional.of(self));
    when(postFeedQueryRepository.following(
        eq("self"), eq(Optional.empty()), eq(20), any(PostFeedVisibility.class)))
        .thenReturn(new PostFeedSlice(List.of(post), null));
    when(accountRepository.findAllById(eq(List.of("a1")))).thenReturn(List.of(author));

    var result = service.getFollowingFeed(null, 20);

    assertEquals(1, result.size());
    assertEquals("p1", result.get(0).id());
    assertEquals("followed", result.get(0).username());
  }

  private boolean isReply(Post post) {
    return post != null && post.getParentId() != null && !post.getParentId().isBlank();
  }
}

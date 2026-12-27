package dev.christopherbell.view.voidroutes;

import static org.assertj.core.api.Assertions.assertThat;

import dev.christopherbell.post.model.PostFeedItem;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class VoidPostSocialPreviewTest {
  private static final Instant NOW = Instant.parse("2026-07-28T12:00:00Z");

  @Test
  void from_boundsExcerptByUnicodeCodePointsWithoutSplittingEmoji() {
    var post = PostFeedItem.builder()
        .username("alice")
        .text("😀".repeat(200))
        .build();

    var preview = VoidPostSocialPreview.from(post, NOW);

    assertThat(preview.description())
        .isEqualTo("😀".repeat(159) + "… · View this thread in the Void.");
  }

  @Test
  void from_usesPermanentCopyAndSafeFallbacksForBlankFields() {
    var post = PostFeedItem.builder().username(" ").text("\n\t").build();

    var preview = VoidPostSocialPreview.from(post, NOW);

    assertThat(preview.title()).isEqualTo("A post in the Void");
    assertThat(preview.description())
        .isEqualTo("A thread in the Void · View this thread in the Void.");
    assertThat(preview.description())
        .doesNotContain("Temporary thread")
        .doesNotContain("Keep it alive");
  }

  @Test
  void from_usesPermanentCopyForRegularPost() {
    var post = PostFeedItem.builder()
        .username("alice")
        .text("  Hello\n\tfrom   the Void  ")
        .build();

    var preview = VoidPostSocialPreview.from(post, NOW);

    assertThat(preview.title()).isEqualTo("@alice in the Void");
    assertThat(preview.description())
        .isEqualTo("Hello from the Void · View this thread in the Void.");
  }
}

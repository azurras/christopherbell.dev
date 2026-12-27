package dev.christopherbell.view.voidroutes;

import dev.christopherbell.post.model.PostFeedItem;
import java.time.Instant;
import java.util.regex.Pattern;

/** Bounded public metadata derived from one active Void post. */
public record VoidPostSocialPreview(String title, String description) {
  private static final int MAX_EXCERPT_CODE_POINTS = 160;
  private static final int MAX_USERNAME_CODE_POINTS = 40;
  private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);

  /** Creates safe-to-escape metadata for a public Void post. */
  static VoidPostSocialPreview from(PostFeedItem post, Instant now) {
    String username = bounded(normalize(post.username()), MAX_USERNAME_CODE_POINTS);
    String title = username.isBlank() ? "A post in the Void" : "@" + username + " in the Void";
    String text = normalize(post.text());
    String excerpt = text.isBlank()
        ? "A thread in the Void"
        : boundedWithEllipsis(text, MAX_EXCERPT_CODE_POINTS);
    return new VoidPostSocialPreview(
        title,
        excerpt + " · View this thread in the Void.");
  }

  private static String normalize(String value) {
    if (value == null) {
      return "";
    }
    var cleaned = new StringBuilder(value.length());
    value.codePoints().forEach(codePoint ->
        cleaned.appendCodePoint(Character.isISOControl(codePoint) ? ' ' : codePoint));
    return WHITESPACE.matcher(cleaned).replaceAll(" ").trim();
  }

  private static String bounded(String value, int maxCodePoints) {
    int count = value.codePointCount(0, value.length());
    if (count <= maxCodePoints) {
      return value;
    }
    return value.substring(0, value.offsetByCodePoints(0, maxCodePoints));
  }

  private static String boundedWithEllipsis(String value, int maxCodePoints) {
    int count = value.codePointCount(0, value.length());
    if (count <= maxCodePoints) {
      return value;
    }
    int contentCodePoints = maxCodePoints - 1;
    return value.substring(0, value.offsetByCodePoints(0, contentCodePoints)) + "…";
  }
}

package dev.christopherbell.post.preview;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Request payload for resolving live link previews in Void composer drafts.
 *
 * @param text draft post text to scan for HTTP and HTTPS URLs (required, max 280 chars)
 */
public record PostLinkPreviewRequest(
    @NotBlank
    @Size(max = 280)
    String text
) {}

package dev.christopherbell.canesboxtracker.api;

/**
 * Server-rendered HTML title and Open Graph preview values for {@code /canes-box-tracker}.
 *
 * @param pageTitle HTML document title
 * @param previewTitle Open Graph and Twitter title
 * @param previewDescription meta description, Open Graph, and Twitter description
 * @param previewUrl canonical page URL
 */
public record CanesBoxPagePreview(
    String pageTitle,
    String previewTitle,
    String previewDescription,
    String previewUrl
) {}

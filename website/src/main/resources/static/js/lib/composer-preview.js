import { linkMentions, trimUrlPunctuation } from './util.js';
import {
  hasRichEmbedForPreview,
  linkPreviewCardMarkup,
  richEmbedMarkupForPost,
} from './feed-render.js';

const WEB_URL_RE = /\bhttps?:\/\/[^\s<>()]+/gi;
const DEFAULT_MAX_PREVIEW_URLS = 3;

/**
 * Extract distinct HTTP(S) URLs that should request server-side link preview metadata.
 */
export function extractComposerPreviewUrls(text, maxUrls = DEFAULT_MAX_PREVIEW_URLS) {
  const urls = [];
  const seen = new Set();
  WEB_URL_RE.lastIndex = 0;
  let match;
  while ((match = WEB_URL_RE.exec(String(text ?? ''))) !== null) {
    const url = trimUrlPunctuation(match[0]);
    if (!url || seen.has(url) || hasRichEmbedForPreview({ url })) {
      continue;
    }
    seen.add(url);
    urls.push(url);
    if (urls.length >= maxUrls) {
      break;
    }
  }
  return urls;
}

/**
 * Build a deterministic preview model for draft post text.
 */
export function composerPreviewModel(text, maxLength = 280) {
  const rawText = String(text ?? '');
  const trimmedText = rawText.trim();
  const length = trimmedText.length;

  return {
    text: rawText,
    trimmedText,
    hasContent: length > 0,
    length,
    maxLength,
    remaining: maxLength - length,
    overLimit: length > maxLength
  };
}

/**
 * Render sanitized preview markup using the same rich embed and link card renderers as feed cards.
 */
export function composerPreviewMarkup(model, sanitize, linkPreviews = []) {
  if (typeof sanitize !== 'function') {
    return '';
  }

  if (!model?.hasContent) {
    return '';
  }

  const linkedText = linkMentions(model.text);
  const richEmbeds = richEmbedMarkupForPost({ text: model.text, linkPreviews: [] }, sanitize);
  const previewCards = Array.isArray(linkPreviews)
    ? linkPreviews
      .filter(preview => !hasRichEmbedForPreview(preview))
      .map(preview => linkPreviewCardMarkup(preview, sanitize))
      .filter(Boolean)
      .join('')
    : '';
  const previewMarkup = previewCards ? `<div class="post-link-previews">${previewCards}</div>` : '';
  const counterClass = model.overLimit ? ' composer-preview-count-over' : '';

  return `<section class="composer-preview" aria-label="Post preview">
    <div class="composer-preview-label">Preview</div>
    <p class="composer-preview-text">${linkedText}</p>
    ${richEmbeds}
    ${previewMarkup}
    <div class="composer-preview-count${counterClass}">${model.remaining} characters remaining</div>
  </section>`;
}

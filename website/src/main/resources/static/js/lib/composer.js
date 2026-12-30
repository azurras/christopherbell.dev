import { API } from './api.js';
import { attachComposerAutocomplete } from './composer-autocomplete.js';
import {
  composerPreviewMarkup,
  composerPreviewModel,
  extractComposerPreviewUrls,
} from './composer-preview.js';
import { clearDraft, readDraft, saveDraft } from './draft-storage.js';
import { wireLinkPreviewImageFallbacks } from './feed-render.js';
import { authHeaders, fetchJson, sanitize } from './util.js';

const DEFAULT_LINK_PREVIEW_DEBOUNCE_MS = 450;
const MAX_CACHED_LINK_PREVIEWS = 50;

function fetchLiveLinkPreviews(text, { signal } = {}) {
  return fetchJson(API.posts.linkPreview, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ text }),
    signal,
  });
}

function normalizedPreviewKey(url) {
  try {
    return new URL(String(url ?? '').trim()).href;
  } catch (_) {
    return String(url ?? '').trim();
  }
}

/**
 * Initialize a simple post composer.
 *
 * @param {object} opts
 *  - selectors: { composer:'#composer', prompt:'#composerPrompt', textarea:'#postText', counter:'#charCount', button:'#postBtn', alert:'#homeAlert', preview:'#composerPreview' }
 *  - maxLength: number (default 280)
 *  - isLoggedIn: ()=>boolean
 *  - onSubmit: (text:string)=>Promise<void>
 *  - draftKey: string|null (optional sessionStorage key for draft persistence)
 *  - fetchLinkPreviews: optional preview resolver override for tests
 *  - linkPreviewDebounceMs: debounce delay in milliseconds (default 450)
 * @returns {{destroy:()=>void, reset:()=>void}}
 */
export function initComposer({
  selectors,
  maxLength = 280,
  isLoggedIn,
  onSubmit,
  draftKey = null,
  fetchLinkPreviews = fetchLiveLinkPreviews,
  linkPreviewDebounceMs = DEFAULT_LINK_PREVIEW_DEBOUNCE_MS,
}) {
  const composer = document.querySelector(selectors.composer);
  const prompt = document.querySelector(selectors.prompt);
  const textarea = document.querySelector(selectors.textarea);
  const counter = document.querySelector(selectors.counter);
  const button = document.querySelector(selectors.button);
  const alertEl = document.querySelector(selectors.alert);
  const preview = selectors.preview ? document.querySelector(selectors.preview) : null;

  const previewCache = new Map();
  let debounceTimer = null;
  let activeController = null;
  let activeRequestKey = '';
  let requestSeq = 0;

  function clearDebounceTimer() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function cancelPendingPreviews() {
    clearDebounceTimer();
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    activeRequestKey = '';
    requestSeq += 1;
  }

  function rememberPreview(url, value) {
    if (previewCache.has(url)) {
      previewCache.delete(url);
    }
    previewCache.set(url, value);
    while (previewCache.size > MAX_CACHED_LINK_PREVIEWS) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      previewCache.delete(oldestKey);
    }
  }

  function cachedPreviewsFor(urls) {
    const previews = [];
    for (const url of urls) {
      const cached = previewCache.get(url);
      if (cached) {
        previews.push(cached);
      }
    }
    return previews;
  }

  function renderPreview(model, linkPreviews) {
    if (!preview || !textarea) {
      return;
    }
    preview.innerHTML = composerPreviewMarkup(model, sanitize, linkPreviews);
    wireLinkPreviewImageFallbacks(preview);
  }

  function scheduleLiveLinkPreviews(model) {
    if (!preview || !textarea || !isLoggedIn() || model.overLimit || !model.hasContent) {
      cancelPendingPreviews();
      return [];
    }

    const urls = extractComposerPreviewUrls(model.text);
    if (!urls.length) {
      cancelPendingPreviews();
      return [];
    }

    const cached = cachedPreviewsFor(urls);
    const missingUrls = urls.filter(url => !previewCache.has(url));
    if (!missingUrls.length) {
      cancelPendingPreviews();
      return cached;
    }

    const requestKey = missingUrls.join(' ');
    if (activeController && activeRequestKey === requestKey) {
      return cached;
    }

    cancelPendingPreviews();
    const scheduledSeq = requestSeq;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (scheduledSeq !== requestSeq || !isLoggedIn()) {
        return;
      }
      const controller = new AbortController();
      const currentSeq = ++requestSeq;
      activeController = controller;
      activeRequestKey = requestKey;

      Promise.resolve()
        .then(() => fetchLinkPreviews(requestKey, { signal: controller.signal }))
        .then((returned) => {
          if (currentSeq !== requestSeq || controller.signal.aborted) {
            return;
          }
          activeController = null;
          activeRequestKey = '';

          const resolvedByUrl = new Map();
          const items = Array.isArray(returned) ? returned : [];
          for (const item of items) {
            if (item && typeof item.url === 'string' && item.url.trim()) {
              resolvedByUrl.set(normalizedPreviewKey(item.url), item);
            }
          }
          for (const requestedUrl of missingUrls) {
            const matched = resolvedByUrl.get(normalizedPreviewKey(requestedUrl)) ?? null;
            rememberPreview(requestedUrl, matched);
          }

          const latestModel = composerPreviewModel(textarea?.value || '', maxLength);
          if (!latestModel.hasContent || latestModel.overLimit || !isLoggedIn()) {
            return;
          }
          const latestUrls = extractComposerPreviewUrls(latestModel.text);
          renderPreview(latestModel, cachedPreviewsFor(latestUrls));
        })
        .catch(() => {
          if (currentSeq !== requestSeq) {
            return;
          }
          activeController = null;
          activeRequestKey = '';
        });
    }, linkPreviewDebounceMs);

    return cached;
  }

  function toggle() {
    const auth = isLoggedIn();
    if (composer) {
      composer.classList.toggle('d-none', !auth);
    }
    if (prompt) {
      prompt.classList.toggle('d-none', auth);
    }
  }

  function updateCounter() {
    if (!textarea) {
      return;
    }
    const model = composerPreviewModel(textarea.value || '', maxLength);
    if (counter) {
      counter.textContent = `${model.length} / ${maxLength}`;
    }
    updatePreview(model);
  }

  function updatePreview(model = composerPreviewModel(textarea?.value || '', maxLength)) {
    if (!preview || !textarea) {
      return;
    }
    const linkPreviews = scheduleLiveLinkPreviews(model);
    renderPreview(model, linkPreviews);
  }

  async function handleSubmit() {
    if (alertEl) {
      alertEl.classList.add('d-none');
    }
    const text = (textarea?.value || '').trim();
    if (!text) {
      return;
    }
    if (text.length > maxLength) {
      if (alertEl) { alertEl.textContent = `Post text exceeds ${maxLength} characters.`; alertEl.classList.remove('d-none'); }
      return;
    }
    try {
      if (button) {
        button.disabled = true;
      }
      await onSubmit(text);
      reset();
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message || 'Unable to submit post.';
        alertEl.classList.remove('d-none');
      }
    } finally {
      if (button) {
        button.disabled = false;
      }
    }
  }

  function handleKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handleInput() {
    if (draftKey && textarea) {
      saveDraft(draftKey, textarea.value || '');
    }
    updateCounter();
  }

  function reset() {
    cancelPendingPreviews();
    if (textarea) {
      textarea.value = '';
    }
    if (draftKey) {
      clearDraft(draftKey);
    }
    updateCounter();
  }

  // Wire up
  toggle();
  if (draftKey && textarea && !textarea.value) {
    const savedDraft = readDraft(draftKey);
    if (savedDraft) {
      textarea.value = savedDraft;
    }
  }
  updateCounter();
  textarea?.addEventListener('input', handleInput);
  textarea?.addEventListener('keydown', handleKeydown);
  button?.addEventListener('click', handleSubmit);
  const autocomplete = attachComposerAutocomplete(textarea);

  return {
    destroy() {
      cancelPendingPreviews();
      autocomplete.destroy();
      textarea?.removeEventListener('input', handleInput);
      textarea?.removeEventListener('keydown', handleKeydown);
      button?.removeEventListener('click', handleSubmit);
    },
    reset,
  };
}

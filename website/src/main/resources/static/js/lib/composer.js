import { attachComposerAutocomplete } from './composer-autocomplete.js';
import { composerPreviewMarkup, composerPreviewModel } from './composer-preview.js';
import { clearDraft, readDraft, saveDraft } from './draft-storage.js';
import { sanitize } from './util.js';

/**
 * Initialize a simple post composer.
 *
 * @param {object} opts
 *  - selectors: { composer:'#composer', prompt:'#composerPrompt', textarea:'#postText', counter:'#charCount', button:'#postBtn', alert:'#homeAlert', preview:'#composerPreview' }
 *  - maxLength: number (default 280)
 *  - isLoggedIn: ()=>boolean
 *  - onSubmit: (text:string)=>Promise<void>
 *  - draftKey: string|null (optional sessionStorage key for draft persistence)
 * @returns {{destroy:()=>void, reset:()=>void}}
 */
export function initComposer({ selectors, maxLength = 280, isLoggedIn, onSubmit, draftKey = null }) {
  const composer = document.querySelector(selectors.composer);
  const prompt = document.querySelector(selectors.prompt);
  const textarea = document.querySelector(selectors.textarea);
  const counter = document.querySelector(selectors.counter);
  const button = document.querySelector(selectors.button);
  const alertEl = document.querySelector(selectors.alert);
  const preview = selectors.preview ? document.querySelector(selectors.preview) : null;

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
    preview.innerHTML = composerPreviewMarkup(model, sanitize);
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
      autocomplete.destroy();
      textarea?.removeEventListener('input', handleInput);
      textarea?.removeEventListener('keydown', handleKeydown);
      button?.removeEventListener('click', handleSubmit);
    },
    reset,
  };
}

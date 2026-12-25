import { API } from './api.js';
import { fetchJson } from './util.js';

const TRIGGER_RE = /(^|\s)([@#])([A-Za-z0-9._-]{1,32})$/;
const DEBOUNCE_MS = 180;

/**
 * Detect an active `@mention` or `#topic` token immediately before the caret.
 * Returns `{ kind: 'mention'|'topic', prefix: '@'|'#', query: string, start: number, end: number }` or `null`.
 */
export function extractActiveTrigger(text, cursorPos) {
  const source = String(text ?? '');
  const end = Number.isInteger(cursorPos) ? Math.max(0, Math.min(cursorPos, source.length)) : source.length;
  const before = source.slice(0, end);
  const match = TRIGGER_RE.exec(before);
  if (!match) {
    return null;
  }
  const leading = match[1] || '';
  const prefix = match[2];
  const query = match[3];
  const start = match.index + leading.length;
  return {
    kind: prefix === '@' ? 'mention' : 'topic',
    prefix,
    query,
    start,
    end,
  };
}

/**
 * Replace the active trigger token with the chosen handle/topic and a trailing space.
 */
export function applyAutocompleteSuggestion(text, trigger, value) {
  const source = String(text ?? '');
  const cleanValue = String(value ?? '').replace(/^[@#]+/, '').trim();
  if (!trigger || !cleanValue) {
    return { text: source, cursor: source.length };
  }
  const replacement = `${trigger.prefix}${cleanValue} `;
  const updated = source.slice(0, trigger.start) + replacement + source.slice(trigger.end);
  return {
    text: updated,
    cursor: trigger.start + replacement.length,
  };
}

/**
 * Map a Void discovery search payload into flat autocomplete suggestion items.
 */
export function buildAutocompleteSuggestions(trigger, payload) {
  if (!trigger || !payload) {
    return [];
  }
  if (trigger.kind === 'mention') {
    const people = Array.isArray(payload.people) ? payload.people : [];
    return people
      .filter(person => person && typeof person.username === 'string' && person.username.trim())
      .slice(0, 6)
      .map(person => ({
        value: person.username.trim(),
        label: `@${person.username.trim()}`,
        meta: 'Person',
      }));
  }
  const topics = Array.isArray(payload.topics) ? payload.topics : [];
  return topics
    .filter(topic => topic && (topic.canonical || topic.display))
    .slice(0, 6)
    .map(topic => {
      const token = String(topic.canonical || topic.display).replace(/^#+/, '').trim();
      const display = String(topic.display || `#${token}`).trim();
      return {
        value: token,
        label: display.startsWith('#') ? display : `#${display}`,
        meta: Number.isFinite(topic.postCount) ? `${topic.postCount} posts` : 'Topic',
      };
    })
    .filter(item => item.value);
}

async function defaultFetchSuggestions(trigger, signal) {
  const query = `${trigger.prefix}${trigger.query}`;
  const payload = await fetchJson(API.posts.discovery.search(query, '', 6), { signal });
  return buildAutocompleteSuggestions(trigger, payload);
}

/**
 * Attach live `@mention` / `#topic` autocomplete popover to a composer textarea.
 */
export function attachComposerAutocomplete(textarea, {
  fetchSuggestions = defaultFetchSuggestions,
  debounceMs = DEBOUNCE_MS,
  onSelect = null,
} = {}) {
  if (!textarea || typeof document === 'undefined') {
    return { destroy() {} };
  }

  const popover = document.createElement('div');
  popover.className = 'composer-autocomplete d-none';
  popover.setAttribute('role', 'listbox');
  popover.setAttribute('aria-label', 'Composer suggestions');
  textarea.parentNode?.insertBefore(popover, textarea.nextSibling);

  let activeTrigger = null;
  let suggestions = [];
  let selectedIndex = 0;
  let debounceTimer = null;
  let abortController = null;
  let requestId = 0;

  function hide() {
    clearTimeout(debounceTimer);
    debounceTimer = null;
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    activeTrigger = null;
    suggestions = [];
    selectedIndex = 0;
    popover.replaceChildren();
    popover.classList.add('d-none');
  }

  function commitSelection(index) {
    const chosen = suggestions[index];
    if (!chosen || !activeTrigger) {
      return;
    }
    const result = applyAutocompleteSuggestion(textarea.value, activeTrigger, chosen.value);
    textarea.value = result.text;
    textarea.setSelectionRange(result.cursor, result.cursor);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof onSelect === 'function') {
      onSelect(chosen);
    }
    hide();
    textarea.focus();
  }

  function render() {
    popover.replaceChildren();
    if (!suggestions.length) {
      popover.classList.add('d-none');
      return;
    }
    suggestions.forEach((item, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = `composer-autocomplete-item${index === selectedIndex ? ' is-active' : ''}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === selectedIndex));

      const label = document.createElement('span');
      label.className = 'composer-autocomplete-label';
      label.textContent = item.label;

      const meta = document.createElement('span');
      meta.className = 'composer-autocomplete-meta';
      meta.textContent = item.meta;

      option.append(label, meta);
      option.addEventListener('mousedown', (event) => {
        event.preventDefault();
        commitSelection(index);
      });
      popover.appendChild(option);
    });
    popover.classList.remove('d-none');
  }

  async function runSearch(trigger) {
    const currentRequest = ++requestId;
    if (abortController) {
      abortController.abort();
    }
    abortController = new AbortController();
    try {
      const items = await fetchSuggestions(trigger, abortController.signal);
      if (currentRequest !== requestId || !activeTrigger) {
        return;
      }
      suggestions = Array.isArray(items) ? items : [];
      selectedIndex = 0;
      render();
    } catch (error) {
      if (error?.name === 'AbortError') {
        return;
      }
      if (currentRequest === requestId) {
        hide();
      }
    }
  }

  function handleInput() {
    const trigger = extractActiveTrigger(textarea.value, textarea.selectionStart);
    if (!trigger) {
      hide();
      return;
    }
    activeTrigger = trigger;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (activeTrigger) {
        runSearch(activeTrigger);
      }
    }, debounceMs);
  }

  function handleKeydown(event) {
    if (popover.classList.contains('d-none') || !suggestions.length) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selectedIndex = (selectedIndex + 1) % suggestions.length;
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selectedIndex = (selectedIndex - 1 + suggestions.length) % suggestions.length;
      render();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      commitSelection(selectedIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  }

  function handleBlur() {
    setTimeout(() => {
      if (document.activeElement !== textarea && !popover.contains(document.activeElement)) {
        hide();
      }
    }, 120);
  }

  function handleDocumentClick(event) {
    if (event.target !== textarea && !popover.contains(event.target)) {
      hide();
    }
  }

  textarea.addEventListener('input', handleInput);
  textarea.addEventListener('keydown', handleKeydown);
  textarea.addEventListener('blur', handleBlur);
  document.addEventListener('click', handleDocumentClick);

  return {
    destroy() {
      hide();
      textarea.removeEventListener('input', handleInput);
      textarea.removeEventListener('keydown', handleKeydown);
      textarea.removeEventListener('blur', handleBlur);
      document.removeEventListener('click', handleDocumentClick);
      popover.remove();
    },
  };
}

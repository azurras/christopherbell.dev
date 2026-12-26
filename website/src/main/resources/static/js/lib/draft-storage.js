/**
 * Read, save, and clear text drafts in sessionStorage without throwing when
 * browser storage is unavailable, blocked, or full.
 */

function resolveSessionStorage() {
  try {
    return typeof globalThis.sessionStorage === 'undefined' ? null : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function isUsableDraftKey(draftKey) {
  return typeof draftKey === 'string' && draftKey.trim().length > 0;
}

/**
 * Return the saved draft text for draftKey, or an empty string when absent,
 * whitespace-only, or unreadable.
 */
export function readDraft(draftKey) {
  if (!isUsableDraftKey(draftKey)) {
    return '';
  }
  const storage = resolveSessionStorage();
  if (!storage) {
    return '';
  }
  try {
    const savedDraft = storage.getItem(draftKey);
    return typeof savedDraft === 'string' && savedDraft.trim().length > 0 ? savedDraft : '';
  } catch {
    return '';
  }
}

/**
 * Save draftText under draftKey, or remove the entry when draftText is empty
 * or whitespace-only.
 */
export function saveDraft(draftKey, draftText) {
  if (!isUsableDraftKey(draftKey)) {
    return;
  }
  const storage = resolveSessionStorage();
  if (!storage) {
    return;
  }
  const textToSave = typeof draftText === 'string' ? draftText : '';
  if (textToSave.trim().length === 0) {
    clearDraft(draftKey);
    return;
  }
  try {
    storage.setItem(draftKey, textToSave);
  } catch {
    // Quota or privacy-mode errors must not interrupt typing or submission.
  }
}

/**
 * Remove any saved draft entry stored under draftKey.
 */
export function clearDraft(draftKey) {
  if (!isUsableDraftKey(draftKey)) {
    return;
  }
  const storage = resolveSessionStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(draftKey);
  } catch {
    // Ignore storage access errors during draft cleanup.
  }
}

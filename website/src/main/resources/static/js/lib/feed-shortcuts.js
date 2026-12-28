const SHORTCUT_ITEMS = [
  ['j / k', 'Select next or previous post'],
  ['l', 'Like selected post'],
  ['s', 'Save or unsave selected post'],
  ['r', 'Reply to selected post'],
  ['Enter', 'Open selected post thread'],
  ['/', 'Focus search'],
  ['n', 'Focus the Void composer'],
  ['?', 'Show or hide this shortcuts help'],
  ['Esc', 'Close help, clear search, or clear selection'],
];

const IGNORED_INPUT_TAGS = new Set(['input', 'textarea', 'select']);
const INTERACTIVE_ENTER_TAGS = new Set(['a', 'button', 'summary']);

/**
 * Return true when a keydown event should not trigger global feed shortcuts.
 */
export function shouldIgnoreShortcutEvent(event, doc = typeof document === 'undefined' ? null : document) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey) {
    return true;
  }
  const target = event.target;
  if (target) {
    const tag = String(target.tagName || '').toLowerCase();
    if (IGNORED_INPUT_TAGS.has(tag) || target.isContentEditable) {
      return true;
    }
  }
  if (doc?.getElementById?.('commandPaletteModal')) {
    return true;
  }
  return false;
}

/**
 * Map a plain keydown event to a named Void shortcut action, or null when unhandled.
 */
export function resolveShortcutAction(event, {
  modalOpen = false,
  hasSelection = false,
  hasActiveSearch = false,
  doc = typeof document === 'undefined' ? null : document,
} = {}) {
  if (shouldIgnoreShortcutEvent(event, doc)) {
    return null;
  }
  if (event.key === 'Escape') {
    if (modalOpen) {
      return 'close-modal';
    }
    if (hasActiveSearch) {
      return 'clear-search';
    }
    return hasSelection ? 'clear-selection' : null;
  }
  if (event.key === '?') {
    return 'toggle-modal';
  }
  if (modalOpen) {
    return null;
  }
  switch (event.key) {
    case 'j':
      return 'select-next';
    case 'k':
      return 'select-prev';
    case 'l':
      return 'like';
    case 's':
    case 'b':
      return 'bookmark';
    case 'r':
      return 'reply';
    case '/':
      return 'focus-search';
    case 'n':
      return 'focus-composer';
    case 'Enter': {
      if (!hasSelection) {
        return null;
      }
      const targetTag = String(event.target?.tagName || '').toLowerCase();
      if (INTERACTIVE_ENTER_TAGS.has(targetTag) || event.target?.closest?.('a, button, summary')) {
        return null;
      }
      return 'open-thread';
    }
    default:
      return null;
  }
}

function createShortcutsModal(onClose) {
  const overlay = document.createElement('div');
  overlay.id = 'feedShortcutsModal';
  overlay.className = 'shortcuts-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'feedShortcutsTitle');

  const panel = document.createElement('div');
  panel.className = 'shortcuts-modal-panel';

  const header = document.createElement('div');
  header.className = 'shortcuts-modal-header';

  const title = document.createElement('h2');
  title.id = 'feedShortcutsTitle';
  title.className = 'shortcuts-modal-title';
  title.textContent = 'Keyboard shortcuts';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'shortcuts-modal-close';
  closeBtn.setAttribute('aria-label', 'Close keyboard shortcuts');
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', onClose);

  header.append(title, closeBtn);

  const list = document.createElement('dl');
  list.className = 'shortcuts-modal-list';
  for (const [keyLabel, description] of SHORTCUT_ITEMS) {
    const row = document.createElement('div');
    row.className = 'shortcuts-modal-row';

    const term = document.createElement('dt');
    const kbd = document.createElement('kbd');
    kbd.textContent = keyLabel;
    term.appendChild(kbd);

    const detail = document.createElement('dd');
    detail.textContent = description;

    row.append(term, detail);
    list.appendChild(row);
  }

  panel.append(header, list);
  overlay.appendChild(panel);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      onClose();
    }
  });
  return overlay;
}

/**
 * Attach Void feed keyboard shortcuts (`j`, `k`, `l`, `s`, `b`, `r`, `Enter`, `/`, `n`, `?`, `Escape`).
 */
export function attachFeedShortcuts({
  listSelector = '#feedList',
  composerSelector = '#postText',
  searchSelector = '#voidSearchInput',
  hasActiveSearch = () => false,
  onClearSearch = null,
  onOpenThread = null,
} = {}) {
  if (typeof document === 'undefined') {
    return { destroy() {}, clearSelection() {}, reapplySelection() {} };
  }

  let selectedIndex = -1;
  let selectedPostId = null;
  let modal = null;
  let previouslyFocusedElement = null;

  function items() {
    const list = document.querySelector(listSelector);
    return list ? [...list.querySelectorAll('.post-item')] : [];
  }

  function postIdOf(node) {
    return node?.dataset?.postId || node?.querySelector?.('[data-post]')?.dataset?.post || null;
  }

  function clearSelection() {
    for (const node of items()) {
      node.classList.remove('is-kbd-selected');
    }
    selectedIndex = -1;
    selectedPostId = null;
  }

  function selectIndex(index) {
    const nodes = items();
    if (!nodes.length) {
      selectedIndex = -1;
      selectedPostId = null;
      return null;
    }
    const clamped = Math.max(0, Math.min(index, nodes.length - 1));
    nodes.forEach((node, idx) => node.classList.toggle('is-kbd-selected', idx === clamped));
    selectedIndex = clamped;
    selectedPostId = postIdOf(nodes[clamped]);
    nodes[clamped].scrollIntoView?.({ block: 'nearest' });
    return nodes[clamped];
  }

  function reapplySelection() {
    if (!selectedPostId) {
      return;
    }
    const nodes = items();
    const matchIndex = nodes.findIndex(node => postIdOf(node) === selectedPostId);
    if (matchIndex < 0) {
      selectedIndex = -1;
      selectedPostId = null;
      return;
    }
    nodes.forEach((node, idx) => node.classList.toggle('is-kbd-selected', idx === matchIndex));
    selectedIndex = matchIndex;
  }

  function activeItem() {
    const nodes = items();
    if (!nodes.length) {
      return null;
    }
    if (selectedIndex < 0 || selectedIndex >= nodes.length) {
      return selectIndex(0);
    }
    return nodes[selectedIndex];
  }

  function closeModal() {
    if (!modal) {
      return;
    }
    modal.remove();
    modal = null;
    if (previouslyFocusedElement && typeof previouslyFocusedElement.focus === 'function') {
      previouslyFocusedElement.focus();
    }
    previouslyFocusedElement = null;
  }

  function toggleModal() {
    if (modal) {
      closeModal();
      return;
    }
    previouslyFocusedElement = document.activeElement;
    modal = createShortcutsModal(closeModal);
    document.body.appendChild(modal);
    modal.querySelector('.shortcuts-modal-close')?.focus?.();
  }

  function openSelectedThread() {
    const targetNode = activeItem();
    const postId = postIdOf(targetNode);
    if (!postId) {
      return;
    }
    if (typeof onOpenThread === 'function') {
      onOpenThread(postId);
      return;
    }
    window.location.href = `/p/${encodeURIComponent(postId)}`;
  }

  function focusElement(selector, block = 'center') {
    const targetElement = document.querySelector(selector);
    if (targetElement && !targetElement.closest?.('.d-none')) {
      targetElement.scrollIntoView?.({ block });
      targetElement.focus();
      return true;
    }
    return false;
  }

  function handleKeydown(event) {
    const action = resolveShortcutAction(event, {
      modalOpen: Boolean(modal),
      hasSelection: selectedIndex >= 0,
      hasActiveSearch: Boolean(hasActiveSearch()),
      doc: document,
    });
    if (!action) {
      return;
    }

    switch (action) {
      case 'close-modal':
        event.preventDefault();
        closeModal();
        break;
      case 'clear-search':
        event.preventDefault();
        onClearSearch?.();
        break;
      case 'clear-selection':
        clearSelection();
        break;
      case 'toggle-modal':
        event.preventDefault();
        toggleModal();
        break;
      case 'select-next':
        event.preventDefault();
        selectIndex(selectedIndex < 0 ? 0 : selectedIndex + 1);
        break;
      case 'select-prev':
        event.preventDefault();
        selectIndex(selectedIndex < 0 ? 0 : selectedIndex - 1);
        break;
      case 'like':
        event.preventDefault();
        activeItem()?.querySelector('.post-keep-alive-btn')?.click();
        break;
      case 'bookmark':
        event.preventDefault();
        activeItem()?.querySelector('.post-bookmark-btn')?.click();
        break;
      case 'reply':
        event.preventDefault();
        activeItem()?.querySelector('.post-reply-btn')?.click();
        break;
      case 'open-thread':
        event.preventDefault();
        openSelectedThread();
        break;
      case 'focus-search':
        if (focusElement(searchSelector, 'nearest')) {
          event.preventDefault();
        }
        break;
      case 'focus-composer':
        if (focusElement(composerSelector, 'center')) {
          event.preventDefault();
        }
        break;
      default:
        break;
    }
  }

  document.addEventListener('keydown', handleKeydown);

  return {
    destroy() {
      closeModal();
      clearSelection();
      document.removeEventListener('keydown', handleKeydown);
    },
    clearSelection,
    reapplySelection,
  };
}

const SHORTCUT_ITEMS = [
  ['j / k', 'Select next or previous post'],
  ['l', 'Keep alive (like) selected post'],
  ['b', 'Bookmark or unbookmark selected post'],
  ['r', 'Reply to selected post'],
  ['n', 'Focus the Void composer'],
  ['?', 'Show or hide this shortcuts help'],
  ['Esc', 'Close help or clear post selection'],
];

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
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) {
      return true;
    }
  }
  if (doc?.getElementById?.('commandPaletteModal')) {
    return true;
  }
  return false;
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
 * Attach Void feed keyboard shortcuts (`j`, `k`, `l`, `b`, `r`, `n`, `?`, `Escape`).
 */
export function attachFeedShortcuts({
  listSelector = '#feedList',
  composerSelector = '#postText',
} = {}) {
  if (typeof document === 'undefined') {
    return { destroy() {} };
  }

  let selectedIndex = -1;
  let selectedPostId = null;
  let modal = null;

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
    if (modal) {
      modal.remove();
      modal = null;
    }
  }

  function toggleModal() {
    if (modal) {
      closeModal();
      return;
    }
    modal = createShortcutsModal(closeModal);
    document.body.appendChild(modal);
  }

  function handleKeydown(event) {
    if (shouldIgnoreShortcutEvent(event, document)) {
      return;
    }
    if (event.key === 'Escape') {
      if (modal) {
        event.preventDefault();
        closeModal();
      } else if (selectedIndex >= 0) {
        clearSelection();
      }
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      toggleModal();
      return;
    }
    if (modal) {
      return;
    }
    switch (event.key) {
      case 'j':
        event.preventDefault();
        selectIndex(selectedIndex < 0 ? 0 : selectedIndex + 1);
        break;
      case 'k':
        event.preventDefault();
        selectIndex(selectedIndex < 0 ? 0 : selectedIndex - 1);
        break;
      case 'l':
        event.preventDefault();
        activeItem()?.querySelector('.post-keep-alive-btn')?.click();
        break;
      case 'b':
        event.preventDefault();
        activeItem()?.querySelector('.post-bookmark-btn')?.click();
        break;
      case 'r':
        event.preventDefault();
        activeItem()?.querySelector('.post-reply-btn')?.click();
        break;
      case 'n': {
        const composer = document.querySelector(composerSelector);
        if (composer && !composer.closest('.d-none')) {
          event.preventDefault();
          composer.scrollIntoView?.({ block: 'center' });
          composer.focus();
        }
        break;
      }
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

import { API } from '../lib/api.js';
import { applyTheme } from '../lib/theme.js';
import { authHeaders, fetchJson, isLoggedIn } from '../lib/util.js';

export const STATIC_COMMANDS = [
  { id: 'nav-home', group: 'Navigate', label: 'Home', hint: '/', href: '/' },
  { id: 'nav-void', group: 'Navigate', label: 'Void feed', hint: '/void', href: '/void' },
  { id: 'nav-explore', group: 'Navigate', label: 'Explore the Void', hint: '/void/explore', href: '/void/explore' },
  { id: 'nav-messages', group: 'Navigate', label: 'Messages', hint: '/messages', href: '/messages', authOnly: true },
  { id: 'nav-notifications', group: 'Navigate', label: 'Notifications', hint: '/notifications', href: '/notifications', authOnly: true },
  { id: 'nav-wfl', group: 'Tools', label: "What's For Lunch", hint: '/wfl', href: '/wfl' },
  { id: 'nav-canes', group: 'Tools', label: 'Raising Canes Box Index', hint: '/canes-box-tracker', href: '/canes-box-tracker' },
  { id: 'nav-vin', group: 'Tools', label: 'VIN Decoder', hint: '/vin-decoder', href: '/vin-decoder' },
  { id: 'nav-zip', group: 'Tools', label: 'ZIP Coordinates', hint: '/zip-coordinates', href: '/zip-coordinates' },
  { id: 'nav-blog', group: 'Pages', label: 'Blog', hint: '/blog', href: '/blog' },
  { id: 'nav-photos', group: 'Pages', label: 'Photography', hint: '/photos', href: '/photos' },
  { id: 'nav-survive', group: 'Pages', label: 'Survive', hint: '/survive', href: '/survive' },
  { id: 'theme-dark', group: 'Theme', label: 'Switch to Dark theme', hint: 'dark', themeMode: 'dark' },
  { id: 'theme-light', group: 'Theme', label: 'Switch to Light theme', hint: 'light', themeMode: 'light' },
  { id: 'theme-system', group: 'Theme', label: 'Switch to System theme', hint: 'system', themeMode: 'system' },
];

export function isSafeInternalHref(href) {
  return typeof href === 'string' && href.startsWith('/') && !href.startsWith('//');
}

export function filterStaticCommands(commands, query, { isSignedIn = false } = {}) {
  const normalized = String(query || '').trim().toLowerCase();
  return (Array.isArray(commands) ? commands : []).filter(command => {
    if (command.authOnly && !isSignedIn) {
      return false;
    }
    if (!normalized) {
      return true;
    }
    const haystack = `${command.label} ${command.group} ${command.hint || ''}`.toLowerCase();
    return haystack.includes(normalized);
  });
}

export function buildLiveSearchItems(payload, { isSignedIn = false } = {}) {
  const items = [];
  if (!payload || typeof payload !== 'object') {
    return items;
  }
  for (const person of Array.isArray(payload.people) ? payload.people : []) {
    if (!person?.username) {
      continue;
    }
    items.push({
      id: `person-${person.username}`,
      group: 'People',
      label: `@${person.username}`,
      hint: 'Profile',
      href: `/u/${encodeURIComponent(person.username)}`,
    });
    if (isSignedIn) {
      items.push({
        id: `dm-${person.username}`,
        group: 'People',
        label: `Message @${person.username}`,
        hint: 'DM',
        href: `/messages?with=${encodeURIComponent(person.username)}`,
      });
    }
  }
  for (const topic of Array.isArray(payload.topics) ? payload.topics : []) {
    if (!topic?.canonical) {
      continue;
    }
    items.push({
      id: `topic-${topic.canonical}`,
      group: 'Topics',
      label: `#${topic.display || topic.canonical}`,
      hint: 'Topic',
      href: `/void/topic/${encodeURIComponent(topic.canonical)}`,
    });
  }
  for (const post of Array.isArray(payload.posts) ? payload.posts : []) {
    if (!post?.id) {
      continue;
    }
    const snippet = String(post.text || '').replace(/\s+/g, ' ').trim().slice(0, 72);
    items.push({
      id: `post-${post.id}`,
      group: 'Posts',
      label: snippet || 'Void post',
      hint: post.username ? `@${post.username}` : 'Post',
      href: `/p/${encodeURIComponent(post.id)}`,
    });
  }
  return items;
}

let activeClose = null;

function dispatchThemeChanged(mode) {
  if (typeof document?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('theme:changed', { detail: { mode } }));
  }
}

function executeItem(item, close) {
  if (item.themeMode) {
    applyTheme(item.themeMode);
    dispatchThemeChanged(item.themeMode);
    close();
    return;
  }
  if (isSafeInternalHref(item.href)) {
    close();
    window.location.href = item.href;
  }
}

export function openCommandPalette({ triggerEl = null } = {}) {
  if (document.body?.classList?.contains('survive-page')) {
    return;
  }
  if (activeClose) {
    document.getElementById('commandPaletteInput')?.focus();
    return;
  }

  const previousFocus = triggerEl || document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'commandPaletteModal';
  overlay.className = 'command-palette-backdrop';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Command palette');

  const panel = document.createElement('div');
  panel.className = 'command-palette-panel';

  const header = document.createElement('div');
  header.className = 'command-palette-header';
  const input = document.createElement('input');
  input.id = 'commandPaletteInput';
  input.type = 'search';
  input.className = 'command-palette-input';
  input.placeholder = 'Search Void posts, #topics, @people, or jump to a page...';
  input.setAttribute('aria-label', 'Search Void or jump to a page');
  input.setAttribute('autocomplete', 'off');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'command-palette-close';
  closeBtn.setAttribute('aria-label', 'Close command palette');
  closeBtn.textContent = 'Esc';

  header.append(input, closeBtn);

  const results = document.createElement('div');
  results.id = 'commandPaletteResults';
  results.className = 'command-palette-results';
  results.setAttribute('role', 'listbox');

  const footer = document.createElement('div');
  footer.className = 'command-palette-footer';
  footer.textContent = 'Arrow keys to move · Enter to select · Esc to close';

  panel.append(header, results, footer);
  overlay.append(panel);
  document.body.append(overlay);

  let currentItems = [];
  let selectedIndex = 0;
  let livePayload = null;
  let searchTimer = null;
  let searchController = null;
  let closed = false;

  const render = () => {
    const signedIn = isLoggedIn();
    const query = input.value || '';
    const staticItems = filterStaticCommands(STATIC_COMMANDS, query, { isSignedIn: signedIn });
    const liveItems = query.trim().length >= 2
      ? buildLiveSearchItems(livePayload, { isSignedIn: signedIn })
      : [];
    currentItems = [...staticItems, ...liveItems];
    if (selectedIndex >= currentItems.length) {
      selectedIndex = 0;
    }

    results.replaceChildren();
    if (!currentItems.length) {
      const empty = document.createElement('div');
      empty.className = 'command-palette-empty';
      empty.textContent = 'No matching commands or Void results.';
      results.append(empty);
      return;
    }

    let lastGroup = null;
    currentItems.forEach((item, index) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        const heading = document.createElement('div');
        heading.className = 'command-palette-group';
        heading.textContent = item.group;
        results.append(heading);
      }
      const option = document.createElement('button');
      option.type = 'button';
      option.className = `command-palette-item${index === selectedIndex ? ' is-selected' : ''}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === selectedIndex));

      const label = document.createElement('span');
      label.className = 'command-palette-label';
      label.textContent = item.label;

      const hint = document.createElement('span');
      hint.className = 'command-palette-hint';
      hint.textContent = item.hint || '';

      option.append(label, hint);
      option.addEventListener('click', () => executeItem(item, close));
      results.append(option);
    });
  };

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    activeClose = null;
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer);
    }
    searchController?.abort();
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
  };

  const scheduleLiveSearch = () => {
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer);
    }
    searchController?.abort();
    const query = input.value.trim();
    if (query.length < 2) {
      livePayload = null;
      render();
      return;
    }
    searchTimer = window.setTimeout(async () => {
      searchController = new AbortController();
      try {
        const data = await fetchJson(API.posts.discovery.search(query, '', 6), {
          headers: authHeaders(),
          signal: searchController.signal,
        });
        if (!closed && input.value.trim() === query) {
          livePayload = data;
          render();
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && !closed) {
          livePayload = null;
          render();
        }
      }
    }, 200);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (currentItems.length) {
        selectedIndex = (selectedIndex + 1) % currentItems.length;
        render();
        results.querySelector('.command-palette-item.is-selected')?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (currentItems.length) {
        selectedIndex = (selectedIndex - 1 + currentItems.length) % currentItems.length;
        render();
        results.querySelector('.command-palette-item.is-selected')?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'Enter' && currentItems[selectedIndex]) {
      event.preventDefault();
      executeItem(currentItems[selectedIndex], close);
    }
  };

  activeClose = close;
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      close();
    }
  });
  input.addEventListener('input', () => {
    selectedIndex = 0;
    render();
    scheduleLiveSearch();
  });
  document.addEventListener('keydown', onKeyDown);

  render();
  input.focus();
}

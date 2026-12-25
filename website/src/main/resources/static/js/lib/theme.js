/** Shared Dark / Light / System theme helpers. */
export const THEME_STORAGE_KEY = 'cbellTheme';
export const VALID_THEMES = Object.freeze(['dark', 'light', 'system']);

export function normalizeThemeMode(raw) {
    return VALID_THEMES.includes(raw) ? raw : 'dark';
}

export function resolveTheme(mode, prefersLight = false) {
    const normalized = normalizeThemeMode(mode);
    return normalized === 'system' ? (prefersLight ? 'light' : 'dark') : normalized;
}

export function nextThemeMode(mode) {
    const normalized = normalizeThemeMode(mode);
    if (normalized === 'dark') {
        return 'light';
    }
    if (normalized === 'light') {
        return 'system';
    }
    return 'dark';
}

export function readStoredThemeMode(storage = globalThis.localStorage) {
    try {
        return normalizeThemeMode(storage?.getItem?.(THEME_STORAGE_KEY));
    } catch (_) {
        return 'dark';
    }
}

export function isSystemLight(win = globalThis.window) {
    try {
        return Boolean(win?.matchMedia?.('(prefers-color-scheme: light)')?.matches);
    } catch (_) {
        return false;
    }
}

export function applyTheme(mode, {
    doc = globalThis.document,
    win = globalThis.window,
    storage = globalThis.localStorage,
    persist = true,
} = {}) {
    const normalized = normalizeThemeMode(mode);
    const resolved = resolveTheme(normalized, isSystemLight(win));
    if (persist) {
        try {
            storage?.setItem?.(THEME_STORAGE_KEY, normalized);
        } catch (_) {
            // Storage may be unavailable in restricted contexts.
        }
    }
    const root = doc?.documentElement;
    if (root?.dataset) {
        root.dataset.themeMode = normalized;
        root.dataset.theme = resolved;
    }
    const meta = doc?.querySelector?.('meta[name="theme-color"]');
    if (meta?.setAttribute) {
        meta.setAttribute('content', resolved === 'light' ? '#fafafa' : '#0f1115');
    }
    return { mode: normalized, resolved };
}

export function subscribeSystemThemeChanges(callback, win = globalThis.window) {
    const media = win?.matchMedia?.('(prefers-color-scheme: light)');
    if (!media || typeof media.addEventListener !== 'function') {
        return () => {};
    }
    const handler = (event) => callback(Boolean(event?.matches));
    media.addEventListener('change', handler);
    return () => {
        if (typeof media.removeEventListener === 'function') {
            media.removeEventListener('change', handler);
        }
    };
}

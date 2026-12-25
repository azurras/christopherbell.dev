(function () {
    var KEY = 'cbellTheme';
    var mode = 'dark';
    try {
        var stored = window.localStorage.getItem(KEY);
        if (stored === 'dark' || stored === 'light' || stored === 'system') {
            mode = stored;
        }
    } catch (_) {
        mode = 'dark';
    }
    var prefersLight = false;
    try {
        prefersLight = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    } catch (_) {
        prefersLight = false;
    }
    var resolved = mode === 'system' ? (prefersLight ? 'light' : 'dark') : mode;
    var root = document.documentElement;
    if (root && root.dataset) {
        root.dataset.themeMode = mode;
        root.dataset.theme = resolved;
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        meta.setAttribute('content', resolved === 'light' ? '#fafafa' : '#0f1115');
    }
})();

/**
 * App bootstrap script.
 *
 * Responsibilities:
 * - Mount header and footer web components
 * - Handle auth logout pub/sub to clear token and redirect to login
 */
import './components/nav.js';
import './components/footer.js';
import pubsub from './components/pubsub.js';
import { API } from './lib/api.js';
import { loadDiskFeatures } from './lib/disk-features.js';
import { clearAuthState, fetchJson } from './lib/util.js';
import { resumeSiteMediaIfPresent, stopSiteMediaPlayback } from './lib/site-media-loader.js';

/** Wire core layout and global auth behavior once DOM is ready. */
async function bootstrapApp() {
    const navContainer = document.getElementById('nav');
    if (navContainer) {
        navContainer.appendChild(document.createElement('app-nav'));
    }

    const footerContainer = document.getElementById('footer');
    if (footerContainer) {
        footerContainer.appendChild(document.createElement('app-footer'));
    }

    pubsub.subscribe('auth:logout', async () => {
        const siteWindow = window.top || window;
        try {
            await fetchJson(API.accounts.logout, { method: 'POST' });
        } finally {
            await stopSiteMediaPlayback();
            clearAuthState();
            siteWindow.location.href = '/login';
        }
    });

    const features = await loadDiskFeatures();
    if (features.music || features.sharedFolder) {
        await resumeSiteMediaIfPresent();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('keydown', (event) => {
        if (document.body?.classList?.contains('survive-page')) {
            return;
        }
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey
            && event.key?.toLowerCase() === 'k') {
            event.preventDefault();
            void import('./components/command-palette.js').then(module => {
                module.openCommandPalette({ triggerEl: document.activeElement });
            });
        }
    });
    void bootstrapApp().catch(error => console.error('App bootstrap failed.', error));
});

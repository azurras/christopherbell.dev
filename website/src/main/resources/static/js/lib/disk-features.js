import { API } from './api.js';
import { fetchJson } from './util.js';

let availability;

/** Read only the effective feature visibility and default to hidden on failure. */
export function loadDiskFeatures() {
  availability ??= fetchJson(API.diskFeatures)
    .then(features => ({
      music: features?.music === true,
      sharedFolder: features?.sharedFolder === true,
    }))
    .catch(() => ({ music: false, sharedFolder: false }));
  return availability;
}

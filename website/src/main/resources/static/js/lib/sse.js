import pubsub from '../components/pubsub.js';

const BASE_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30000;

/**
 * Computes capped exponential reconnect backoff in milliseconds.
 *
 * @param {number} attempt zero-based consecutive error count
 * @returns {number} delay between 1000 ms and 30000 ms
 */
export function nextReconnectDelayMs(attempt) {
  const safeAttempt = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return Math.min(MAX_RECONNECT_DELAY_MS, BASE_RECONNECT_DELAY_MS * (2 ** safeAttempt));
}

function parseEventPayload(rawData) {
  if (typeof rawData !== 'string' || !rawData.trim()) {
    return null;
  }
  try {
    return JSON.parse(rawData);
  } catch {
    return null;
  }
}

/**
 * Opens one native Server-Sent Events connection with bounded exponential reconnect backoff.
 *
 * Guarded for headless Node unit tests where {@code EventSource} or {@code window} event APIs
 * do not exist.
 */
export function connectEventStream(url, {
  events = {},
  onStateChange = () => {},
  EventSourceImpl = typeof EventSource === 'function' ? EventSource : null,
  windowRef = typeof window === 'object' ? window : null,
  setTimer = typeof setTimeout === 'function' ? setTimeout : null,
  clearTimer = typeof clearTimeout === 'function' ? clearTimeout : null,
} = {}) {
  if (!url || typeof EventSourceImpl !== 'function') {
    onStateChange('unavailable');
    return { close() {} };
  }

  let active = true;
  let attempt = 0;
  let reconnectTimer = null;
  let source = null;

  const clearScheduledReconnect = () => {
    if (reconnectTimer !== null && typeof clearTimer === 'function') {
      clearTimer(reconnectTimer);
    }
    reconnectTimer = null;
  };

  const closeCurrentSource = () => {
    if (!source) {
      return;
    }
    const current = source;
    source = null;
    try {
      current.close();
    } catch {
      // Closing an already-aborted stream is a no-op.
    }
  };

  const close = () => {
    if (!active) {
      return;
    }
    active = false;
    clearScheduledReconnect();
    closeCurrentSource();
    if (typeof windowRef?.removeEventListener === 'function') {
      windowRef.removeEventListener('pagehide', close);
    }
    onStateChange('closed');
  };

  const scheduleReconnect = () => {
    if (!active || typeof setTimer !== 'function') {
      return;
    }
    const delayMs = nextReconnectDelayMs(attempt);
    attempt += 1;
    clearScheduledReconnect();
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      if (active) {
        open();
      }
    }, delayMs);
  };

  const open = () => {
    if (!active) {
      return;
    }
    closeCurrentSource();
    const nextSource = new EventSourceImpl(url, { withCredentials: true });
    source = nextSource;

    nextSource.addEventListener('open', () => {
      if (!active || source !== nextSource) {
        return;
      }
      attempt = 0;
      onStateChange('connected');
    });

    for (const [eventName, handler] of Object.entries(events)) {
      if (typeof handler !== 'function') {
        continue;
      }
      nextSource.addEventListener(eventName, (event) => {
        if (!active || source !== nextSource) {
          return;
        }
        const payload = parseEventPayload(event?.data);
        if (payload !== null) {
          handler(payload);
        }
      });
    }

    nextSource.addEventListener('stream-evicted', () => {
      if (!active || source !== nextSource) {
        return;
      }
      active = false;
      clearScheduledReconnect();
      closeCurrentSource();
      if (typeof windowRef?.removeEventListener === 'function') {
        windowRef.removeEventListener('pagehide', close);
      }
      onStateChange('evicted');
    });

    nextSource.addEventListener('error', () => {
      if (!active || source !== nextSource) {
        return;
      }
      closeCurrentSource();
      onStateChange('reconnecting');
      scheduleReconnect();
    });
  };

  if (typeof windowRef?.addEventListener === 'function') {
    windowRef.addEventListener('pagehide', close);
  }
  pubsub.subscribe('auth:logout', close);

  onStateChange('connecting');
  open();

  return { close };
}

const DEFAULT_TOAST_DURATION_MS = 3500;
const ALLOWED_VARIANTS = new Set(['info', 'success', 'error']);

function hasDom(doc) {
  return Boolean(doc && typeof doc.createElement === 'function' && doc.body);
}

function restoreFocus(target) {
  if (target && typeof target.focus === 'function') {
    try {
      target.focus();
    } catch {
      // Focus target may have been detached while the dialog was open.
    }
  }
}

function ensureToastRegion(doc) {
  let region = doc.getElementById('cbToastRegion');
  if (!region) {
    region = doc.createElement('div');
    region.id = 'cbToastRegion';
    region.className = 'cb-toast-region';
    region.setAttribute('aria-live', 'polite');
    doc.body.appendChild(region);
  }
  return region;
}

/** Shows a non-blocking minimalist toast notification using safe textContent. */
export function showToast(message, {
  variant = 'info',
  durationMs = DEFAULT_TOAST_DURATION_MS,
  doc = typeof document === 'object' ? document : null,
  setTimer = typeof setTimeout === 'function' ? setTimeout : null,
  clearTimer = typeof clearTimeout === 'function' ? clearTimeout : null,
} = {}) {
  if (!hasDom(doc) || !message) {
    return null;
  }
  const safeVariant = ALLOWED_VARIANTS.has(variant) ? variant : 'info';
  const region = ensureToastRegion(doc);
  const toast = doc.createElement('div');
  toast.className = `cb-toast cb-toast--${safeVariant}`;
  toast.setAttribute('role', safeVariant === 'error' ? 'alert' : 'status');

  const text = doc.createElement('span');
  text.className = 'cb-toast-text';
  text.textContent = String(message);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cb-toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = '×';

  let timerId = null;
  const dismiss = () => {
    if (timerId !== null && typeof clearTimer === 'function') {
      clearTimer(timerId);
      timerId = null;
    }
    toast.remove?.();
  };
  closeBtn.addEventListener('click', dismiss);

  toast.append(text, closeBtn);
  region.appendChild(toast);

  if (durationMs > 0 && typeof setTimer === 'function') {
    timerId = setTimer(dismiss, durationMs);
  }
  return { dismiss, element: toast };
}

let activeDialogCount = 0;

function runModalDialog(dialog, { doc, onSetup, afterOpen = null, resolveOnCancel }) {
  return new Promise((resolve) => {
    if (activeDialogCount > 0 || dialog.open) {
      resolve(resolveOnCancel);
      return;
    }
    const previousFocus = doc.activeElement || null;
    let settled = false;
    activeDialogCount += 1;

    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
      activeDialogCount = Math.max(0, activeDialogCount - 1);
      restoreFocus(previousFocus);
      resolve(value);
    };

    const onCancel = (event) => {
      event?.preventDefault?.();
      finish(resolveOnCancel);
    };
    const onBackdropClick = (event) => {
      if (event.target !== dialog) {
        return;
      }
      if (typeof dialog.getBoundingClientRect === 'function'
          && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
        const rect = dialog.getBoundingClientRect();
        const inside = event.clientX >= rect.left && event.clientX <= rect.right
          && event.clientY >= rect.top && event.clientY <= rect.bottom;
        if (inside) {
          return;
        }
      }
      finish(resolveOnCancel);
    };

    const extraCleanups = onSetup(finish) || [];
    const cleanup = () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('click', onBackdropClick);
      for (const fn of extraCleanups) {
        fn();
      }
    };

    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('click', onBackdropClick);
    try {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      afterOpen?.();
    } catch {
      finish(resolveOnCancel);
    }
  });
}

function getOrCreateDialog(doc, id) {
  let dialog = doc.getElementById(id);
  if (!dialog) {
    dialog = doc.createElement('dialog');
    dialog.id = id;
    dialog.className = 'cb-modal-dialog';
    doc.body.appendChild(dialog);
  }
  return dialog;
}

/** Opens a minimalist native confirmation dialog and resolves true only on confirm. */
export function confirmDialog({
  title = 'Confirm',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  doc = typeof document === 'object' ? document : null,
} = {}) {
  if (!hasDom(doc) || activeDialogCount > 0 || doc.getElementById('uiConfirmDialog')?.open) {
    return Promise.resolve(false);
  }
  const dialog = getOrCreateDialog(doc, 'uiConfirmDialog');
  dialog.replaceChildren();

  const heading = doc.createElement('h2');
  heading.id = 'uiConfirmTitle';
  heading.className = 'cb-modal-title';
  heading.textContent = String(title);

  const body = doc.createElement('p');
  body.className = 'cb-modal-message';
  body.textContent = String(message);

  const actions = doc.createElement('div');
  actions.className = 'cb-modal-actions';

  const cancelBtn = doc.createElement('button');
  cancelBtn.id = 'uiConfirmCancelBtn';
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-outline-secondary btn-sm';
  cancelBtn.textContent = String(cancelLabel);

  const okBtn = doc.createElement('button');
  okBtn.id = 'uiConfirmOkBtn';
  okBtn.type = 'button';
  okBtn.className = danger ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
  okBtn.textContent = String(confirmLabel);

  dialog.setAttribute('aria-labelledby', 'uiConfirmTitle');
  actions.append(cancelBtn, okBtn);
  dialog.append(heading, body, actions);

  return runModalDialog(dialog, {
    doc,
    resolveOnCancel: false,
    onSetup: (finish) => {
      const onCancelClick = () => finish(false);
      const onOkClick = () => finish(true);
      cancelBtn.addEventListener('click', onCancelClick);
      okBtn.addEventListener('click', onOkClick);
      return [
        () => cancelBtn.removeEventListener('click', onCancelClick),
        () => okBtn.removeEventListener('click', onOkClick),
      ];
    },
  });
}

/** Opens a minimalist native text prompt dialog and resolves the raw input string or null. */
export function promptDialog({
  title = 'Input',
  message = '',
  defaultValue = '',
  placeholder = '',
  confirmLabel = 'Save',
  cancelLabel = 'Cancel',
  maxLength = 500,
  doc = typeof document === 'object' ? document : null,
} = {}) {
  if (!hasDom(doc) || activeDialogCount > 0 || doc.getElementById('uiPromptDialog')?.open) {
    return Promise.resolve(null);
  }
  const dialog = getOrCreateDialog(doc, 'uiPromptDialog');
  dialog.replaceChildren();

  const form = doc.createElement('form');
  form.className = 'cb-modal-form';

  const heading = doc.createElement('h2');
  heading.id = 'uiPromptTitle';
  heading.className = 'cb-modal-title';
  heading.textContent = String(title);

  const label = doc.createElement('label');
  label.className = 'cb-modal-message';
  label.setAttribute('for', 'uiPromptInput');
  label.textContent = String(message || title);

  const input = doc.createElement('input');
  input.id = 'uiPromptInput';
  input.type = 'text';
  input.className = 'form-control';
  input.value = String(defaultValue);
  if (placeholder) {
    input.placeholder = String(placeholder);
  }
  if (Number.isFinite(maxLength) && maxLength > 0) {
    input.maxLength = Math.floor(maxLength);
  }

  const actions = doc.createElement('div');
  actions.className = 'cb-modal-actions';

  const cancelBtn = doc.createElement('button');
  cancelBtn.id = 'uiPromptCancelBtn';
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-outline-secondary btn-sm';
  cancelBtn.textContent = String(cancelLabel);

  const okBtn = doc.createElement('button');
  okBtn.id = 'uiPromptConfirmBtn';
  okBtn.type = 'submit';
  okBtn.className = 'btn btn-primary btn-sm';
  okBtn.textContent = String(confirmLabel);

  dialog.setAttribute('aria-labelledby', 'uiPromptTitle');
  actions.append(cancelBtn, okBtn);
  form.append(heading, label, input, actions);
  dialog.appendChild(form);

  return runModalDialog(dialog, {
    doc,
    resolveOnCancel: null,
    onSetup: (finish) => {
      const onCancelClick = () => finish(null);
      const onSubmit = (event) => {
        event.preventDefault();
        finish(input.value);
      };
      cancelBtn.addEventListener('click', onCancelClick);
      form.addEventListener('submit', onSubmit);
      return [
        () => cancelBtn.removeEventListener('click', onCancelClick),
        () => form.removeEventListener('submit', onSubmit),
      ];
    },
    afterOpen: () => {
      input.focus?.();
      input.select?.();
    },
  });
}

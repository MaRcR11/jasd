import { S } from '../state.js';
import { t } from '../lib/i18n.js';

// ─── Toast (sonner markup and timing; styles in styles/vendor/sonner.css) ───

const TOAST_LIFETIME = 4000;
const TIME_BEFORE_UNMOUNT = 200;

const TOAST_ICONS = {
  success:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" height="20" width="20" aria-hidden="true"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clip-rule="evenodd"></path></svg>',
  error:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" height="20" width="20" aria-hidden="true"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clip-rule="evenodd"></path></svg>',
};

let toaster = null;
const TITLEBAR = 'var(--tby) + env(titlebar-area-height, var(--tbh))';

function getToaster() {
  if (toaster) return toaster;
  const section = document.createElement('section');
  section.setAttribute('aria-label', 'Notifications alt+T');
  section.tabIndex = -1;
  section.setAttribute('aria-live', 'polite');
  section.setAttribute('aria-relevant', 'additions text');
  section.setAttribute('aria-atomic', 'false');

  const ol = document.createElement('ol');
  ol.tabIndex = -1;
  ol.setAttribute('data-sonner-toaster', 'true');
  ol.dataset.sonnerTheme = 'light';
  ol.dataset.yPosition = 'top';
  ol.dataset.xPosition = 'right';
  ol.style.cssText =
    '--front-toast-height:0px;--width:356px;--gap:14px;' +
    // Below the titlebar, whose native window buttons would cover the toast.
    `--offset-top:calc(${TITLEBAR} + 16px);--offset-right:24px;--offset-bottom:24px;--offset-left:24px;` +
    `--mobile-offset-top:calc(${TITLEBAR} + 12px);--mobile-offset-right:16px;--mobile-offset-bottom:16px;--mobile-offset-left:16px`;
  section.appendChild(ol);
  document.body.appendChild(section);
  toaster = ol;
  return ol;
}

// action: a folder path (adds "Open Folder") or { label, onClick }.
// key: a toast with the same key that is still visible is updated instead of shown again;
// by default the same text and type count as the same toast.
export function showToast(msg, type = 'info', action = null, key = `${type}:${msg}`) {
  const ol = getToaster();
  ol.dir = document.documentElement.dir || 'ltr';
  const same = [...ol.querySelectorAll('[data-sonner-toast][data-removed="false"]')].find(
    (li) => li._key === key
  );
  if (same) {
    same._update(msg, type, action);
    return;
  }
  ol.querySelectorAll('[data-sonner-toast][data-removed="false"]').forEach((li) => li._dismiss());

  const li = document.createElement('li');
  li.tabIndex = 0;
  li.setAttribute('data-sonner-toast', '');
  const data = {
    richColors: 'false',
    styled: 'true',
    mounted: 'false',
    promise: 'false',
    swiped: 'false',
    removed: 'false',
    visible: 'true',
    yPosition: 'top',
    xPosition: 'right',
    index: '0',
    front: 'true',
    swiping: 'false',
    dismissible: 'true',
    type: type === 'info' ? 'default' : type,
    invert: 'false',
    swipeOut: 'false',
    expanded: 'false',
  };
  Object.entries(data).forEach(([k, v]) => (li.dataset[k] = v));
  li.style.cssText =
    '--index:0;--toasts-before:0;--z-index:1;--offset:0px;--initial-height:0px;' +
    'background:hsl(var(--card));color:hsl(var(--card-foreground));border:1px solid hsl(var(--border))';

  li._key = key;
  const fill = (text, kind, act) => {
    li.replaceChildren();
    li.dataset.type = kind === 'info' ? 'default' : kind;
    const iconSvg = TOAST_ICONS[kind];
    if (iconSvg) {
      const iconEl = document.createElement('div');
      iconEl.setAttribute('data-icon', '');
      iconEl.innerHTML = iconSvg;
      li.appendChild(iconEl);
    }
    const content = document.createElement('div');
    content.setAttribute('data-content', '');
    const title = document.createElement('div');
    title.setAttribute('data-title', '');
    title.textContent = text;
    content.appendChild(title);
    li.appendChild(content);

    if (act) {
      const custom = typeof act === 'object';
      const btn = document.createElement('button');
      btn.setAttribute('data-button', 'true');
      btn.setAttribute('data-action', 'true');
      btn.textContent = custom ? act.label : t('btn_open_folder');
      btn.onclick = () => {
        if (custom) act.onClick();
        else window.api.openFolder(act);
        li._dismiss();
      };
      li.appendChild(btn);
    }
  };
  fill(msg, type, action);

  let timer = null;
  let remaining = TOAST_LIFETIME;
  let startedAt = 0;
  const startTimer = () => {
    startedAt = Date.now();
    timer = setTimeout(() => li._dismiss(), remaining);
  };
  const pauseTimer = () => {
    clearTimeout(timer);
    remaining -= Date.now() - startedAt;
  };

  // Same toast again: new text, full lifetime, no new pop-in.
  li._update = (text, kind, act) => {
    fill(text, kind, act);
    clearTimeout(timer);
    remaining = TOAST_LIFETIME;
    if (li.dataset.expanded !== 'true') startTimer();
    const h = li.getBoundingClientRect().height;
    li.style.setProperty('--initial-height', `${h}px`);
    ol.style.setProperty('--front-toast-height', `${h}px`);
  };

  li._dismiss = () => {
    if (li.dataset.removed === 'true') return;
    clearTimeout(timer);
    li.dataset.removed = 'true';
    setTimeout(() => {
      li.remove();
      if (!ol.querySelector('[data-sonner-toast]'))
        ol.style.setProperty('--front-toast-height', '0px');
    }, TIME_BEFORE_UNMOUNT);
  };

  li.addEventListener('mouseenter', () => {
    li.dataset.expanded = 'true';
    pauseTimer();
  });
  li.addEventListener('mouseleave', () => {
    li.dataset.expanded = 'false';
    if (li.dataset.removed === 'false') startTimer();
  });

  ol.prepend(li);
  const height = li.getBoundingClientRect().height;
  li.style.setProperty('--initial-height', `${height}px`);
  ol.style.setProperty('--front-toast-height', `${height}px`);
  requestAnimationFrame(() => (li.dataset.mounted = 'true'));
  startTimer();
}

// ─── Dialog (Radix data-state open/closed, Escape and outside click dismiss) ───

const openDialogs = [];

export function openDialog(root, { onDismiss } = {}) {
  if (!root.hidden) return;
  root._onDismiss = onDismiss || (() => closeDialog(root));
  root.hidden = false;
  root.querySelectorAll(':scope > [data-state]').forEach((el) => (el.dataset.state = 'open'));
  openDialogs.push(root);
}

export function closeDialog(root) {
  const i = openDialogs.indexOf(root);
  if (i === -1) return;
  openDialogs.splice(i, 1);
  root.querySelectorAll(':scope > [data-state]').forEach((el) => (el.dataset.state = 'closed'));
  setTimeout(() => {
    if (!openDialogs.includes(root)) root.hidden = true;
  }, 150);
}

export function isDialogOpen(root) {
  return openDialogs.includes(root);
}

export function setupDialogs() {
  document.querySelectorAll('.dialog-root').forEach((root) => {
    root
      .querySelector('.dialog-overlay')
      ?.addEventListener('pointerdown', () => root._onDismiss?.());
    root
      .querySelectorAll('[data-dialog-close]')
      .forEach((btn) => btn.addEventListener('click', () => root._onDismiss?.()));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openDialogs.length) openDialogs.at(-1)._onDismiss?.();
  });
}

// ─── Download overlay ───

export function refreshOverlay() {
  const overlay = document.getElementById('dlOverlay');
  const hasActive = S.activeDownloadIds.size > 0;
  const visible = hasActive && S.currentView !== 'queue';
  overlay.style.display = visible ? '' : 'none';

  if (visible) {
    const item = [...S.activeDownloadIds]
      .map((id) => S.queue.find((q) => q.id === id))
      .filter(Boolean)
      .sort((a, b) => (b.percent || 0) - (a.percent || 0))[0];
    if (item) {
      document.getElementById('dlOvTitle').textContent = item.title || 'Downloading…';
      document.getElementById('dlProgBar').style.width = `${item.percent || 0}%`;
      document.getElementById('dlOvPct').textContent = `${Math.round(item.percent || 0)}%`;
      document.getElementById('dlOvSpeed').textContent = item.speed || '';
      document.getElementById('dlOvEta').textContent = item.eta ? `ETA ${item.eta}` : '';
    }
  }
}

export function syncOverlayToView() {
  refreshOverlay();
}

export function setView(name) {
  S.currentView = name;
  document
    .querySelectorAll('.nav-item')
    .forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  document
    .querySelectorAll('.view')
    .forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  syncOverlayToView();
  document.dispatchEvent(new CustomEvent('jasd:view', { detail: name }));
}

// ─── Overwrite prompts ───

export function showPlaylistOverwriteModal(conflictCount, totalCount) {
  return new Promise((resolve) => {
    const root = document.getElementById('playlistOverwriteModal');
    document.getElementById('plOwMsg').textContent =
      `${conflictCount} of ${totalCount} files already exist in the output folder.`;

    const cleanup = (choice) => {
      closeDialog(root);
      resolve(choice);
    };
    openDialog(root, { onDismiss: () => cleanup('cancel') });

    document.getElementById('btnPlOwCancel').onclick = () => cleanup('cancel');
    document.getElementById('btnPlOwSkip').onclick = () => cleanup('skip');
    document.getElementById('btnPlOwOverwrite').onclick = () => cleanup('overwrite');
  });
}

export function showOverwriteModal(filename) {
  return new Promise((resolve) => {
    const root = document.getElementById('overwriteModal');
    document.getElementById('overwriteFilename').textContent = filename;

    const cleanup = (choice) => {
      closeDialog(root);
      resolve(choice);
    };
    openDialog(root, { onDismiss: () => cleanup('cancel') });

    document.getElementById('btnOwCancel').onclick = () => cleanup('cancel');
    document.getElementById('btnOwSkip').onclick = () => cleanup('skip');
    document.getElementById('btnOwReplace').onclick = () => cleanup('overwrite');
  });
}

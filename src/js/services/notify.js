import { S } from '../state.js';
import { t } from '../lib/i18n.js';
import { showToast, setView } from '../components/ui.js';
import { allows, notifySettings, summarize, formatMessage } from '../lib/notify-policy.js';

// Every message of the app goes through here, so the settings decide what shows.
export function notify(category, msg, type = 'info', action = null) {
  if (!allows(S.settings.notify, category)) return;
  showToast(msg, type, action);
}

// Finished downloads since the queue last ran dry.
const run = { done: 0, skipped: 0, failed: 0, errorsShown: false, outputDir: null };
// Failures close together share one toast that counts up.
const burst = { n: 0, until: 0 };
const BURST_MS = 4000;

export function downloadFinished(item, { skipped = false } = {}) {
  if (skipped) run.skipped++;
  else run.done++;
  if (item?.outputDir) run.outputDir = item.outputDir;
  if (notifySettings(S.settings.notify).done === 'each') {
    notify(
      'done',
      skipped ? t('queue_already_downloaded') : t('toast_dl_done'),
      skipped ? 'info' : 'success',
      skipped
        ? null
        : { label: t('btn_open_folder'), onClick: () => window.api.openFolder(item.outputDir) }
    );
  }
}

export function downloadFailed(detail = '') {
  run.failed++;
  if (!allows(S.settings.notify, 'errors')) return;
  const now = Date.now();
  burst.n = now < burst.until ? burst.n + 1 : 1;
  burst.until = now + BURST_MS;
  run.errorsShown = true;
  showToast(
    burst.n === 1
      ? [t('toast_dl_failed'), detail].filter(Boolean).join(': ')
      : t('toast_dl_failed_n').replace('{n}', burst.n),
    'error',
    null,
    'dl-failed'
  );
}

// Called whenever the queue may have run dry; tells once what happened in that run.
export function queueIdle() {
  const total = run.done + run.skipped + run.failed;
  if (!total) return;
  const s = notifySettings(S.settings.notify);
  const msg = summarize(run, { errorsShown: run.errorsShown });
  const outputDir = run.outputDir;
  const many = total > 1;
  Object.assign(run, { done: 0, skipped: 0, failed: 0, errorsShown: false, outputDir: null });
  if (!msg || !s.enabled) return;
  const text = formatMessage(msg, t);

  // "each" already told about every download; the summary would only repeat it.
  if (s.done === 'summary' || (msg.type === 'error' && s.errors)) {
    const action =
      many || msg.type === 'error'
        ? { label: t('nav_queue'), onClick: () => setView('queue') }
        : outputDir && msg.key === 'toast_dl_done'
          ? { label: t('btn_open_folder'), onClick: () => window.api.openFolder(outputDir) }
          : null;
    showToast(text, msg.type, action, 'dl-summary');
  }
  if (s.desktop && s.done !== 'off' && !document.hasFocus() && 'Notification' in window) {
    try {
      const n = new Notification(t('toast_all_done_title'), { body: text });
      n.onclick = () => window.api.focusWindow?.();
    } catch {}
  }
}

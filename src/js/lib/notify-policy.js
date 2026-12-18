// Which messages show and how finished downloads are summed up. Pure, so it can be tested.

export const NOTIFY_DEFAULTS = {
  enabled: true,
  done: 'summary', // 'summary' | 'each' | 'off'
  errors: true,
  lists: true,
  general: true,
  desktop: true,
};

export const DONE_MODES = ['summary', 'each', 'off'];

export function notifySettings(saved) {
  const s = { ...NOTIFY_DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  if (!DONE_MODES.includes(s.done)) s.done = NOTIFY_DEFAULTS.done;
  for (const k of ['enabled', 'errors', 'lists', 'general', 'desktop']) s[k] = s[k] !== false;
  return s;
}

// category: 'done' | 'errors' | 'lists' | 'general'.
export function allows(settings, category) {
  const s = notifySettings(settings);
  if (!s.enabled) return false;
  if (category === 'done') return s.done !== 'off';
  return s[category] !== false;
}

// The message when the queue runs dry, or null when there is nothing new to tell.
// Failures alone are left out when they were already shown as they happened.
export function summarize({ done = 0, skipped = 0, failed = 0 }, { errorsShown = false } = {}) {
  const complete = done + skipped;
  if (complete === 0) {
    if (failed === 0 || errorsShown) return null;
    return failed === 1
      ? { key: 'toast_dl_failed', type: 'error' }
      : { key: 'toast_dl_failed_n', n: failed, type: 'error' };
  }
  if (failed > 0) return { key: 'toast_dl_done_failed', n: complete, failed, type: 'info' };
  if (complete === 1) {
    return skipped
      ? { key: 'queue_already_downloaded', type: 'info' }
      : { key: 'toast_dl_done', type: 'success' };
  }
  return { key: 'toast_dl_done_n', n: complete, type: 'success' };
}

export function formatMessage(msg, t) {
  return t(msg.key)
    .replace('{n}', msg.n ?? '')
    .replace('{failed}', msg.failed ?? '');
}

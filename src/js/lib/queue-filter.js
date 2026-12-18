// Search and status filter of the Queue page. Playlist groups are shown when one of their
// items matches, and then open to show just those items.

export const QUEUE_FILTERS = {
  all: null,
  active: ['downloading', 'queued'],
  paused: ['paused'],
  done: ['done'],
  failed: ['error', 'cancelled'],
};

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function textMatcher(text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return (title) => {
    const t = fold(title);
    return words.every((w) => t.includes(w));
  };
}

export function bucketOf(status) {
  for (const [k, list] of Object.entries(QUEUE_FILTERS)) if (list?.includes(status)) return k;
  return 'active';
}

// Which queue entries to show, which groups to open and how many items each tab has.
export function filterQueue(queue, { text = '', status = 'all' } = {}) {
  const wanted = QUEUE_FILTERS[status] || null;
  const matchText = textMatcher(text);
  const searching = !!String(text).trim();
  const statusOk = (item) => !wanted || wanted.includes(item.status || 'queued');

  const show = new Set();
  const open = new Set();
  const counts = Object.fromEntries(Object.keys(QUEUE_FILTERS).map((k) => [k, 0]));
  const kids = new Map();
  for (const q of queue) {
    if (q.parentId) kids.set(q.parentId, [...(kids.get(q.parentId) || []), q]);
  }

  const count = (item) => {
    counts.all++;
    counts[bucketOf(item.status || 'queued')]++;
  };

  for (const q of queue) {
    if (q.parentId) continue;
    const children = q.isPlaylistGroup ? kids.get(q.id) || [] : null;
    if (!children || !children.length) {
      count(q);
      if (statusOk(q) && matchText(q.title)) show.add(q.id);
      continue;
    }
    const groupText = matchText(q.title);
    let any = false;
    for (const c of children) {
      count(c);
      if (statusOk(c) && (groupText || matchText(c.title))) {
        show.add(c.id);
        any = true;
      }
    }
    if (any) {
      show.add(q.id);
      if (wanted || (searching && !groupText)) open.add(q.id);
    }
  }
  return { show, open, counts };
}

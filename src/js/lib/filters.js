// Filter, search and sort logic for the track table.
//
// Filters are a flat map of keys (e.g. { artist: 'abba', artist_op: 'starts' });
// each field reads and writes only its own keys. A text field without an
// operator means "contains", a range without one means "between", a select
// without one means "is any of".
//
// Matching:
//   text    contains / not_contains / is / is_not / starts / ends compare case-insensitively
//           and literally; in / not_in compare exact values; "not" operators also match
//           empty values; a text operator without a value filters nothing.
//   range   between is inclusive, is / lt / gt compare against the start value; "," reads as ".".
//   select  in / not_in over the chosen values; not_in also matches empty values.
//   empty / not_empty look for an empty value (for every kind).

export const VALUELESS_OPS = ['empty', 'not_empty'];

// Text values may contain commas, so a list travels as a JSON array.
export function parseList(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [raw];
  } catch {
    return [raw];
  }
}
export const stringifyList = (values) => (values.length ? JSON.stringify(values) : undefined);

export const isListOp = (op) => op === 'in' || op === 'not_in';
export const valueless = (op) => VALUELESS_OPS.includes(op);

const get = (f, key) => f[key];

export function set(f, values) {
  const next = { ...f, ...values };
  for (const k of Object.keys(values)) if (next[k] === undefined) delete next[k];
  return next;
}

export const textOp = (f, def) => get(f, def.opKey) ?? 'contains';
export const rangeOp = (f, def) => get(f, def.opKey) ?? 'between';
export const selectOp = (f, def) => get(f, def.opKey) ?? 'in';
export const singleValue = (op) => op !== 'between' && !valueless(op);

export function isActive(f, def) {
  if (def.kind === 'select') return !!get(f, def.key) || valueless(selectOp(f, def));
  if (def.kind === 'text') return !!get(f, def.key) || valueless(textOp(f, def));
  return !!(get(f, def.fromKey) || get(f, def.toKey)) || valueless(rangeOp(f, def));
}

export function cleared(f, def) {
  if (def.kind === 'range') {
    return set(f, { [def.fromKey]: undefined, [def.toKey]: undefined, [def.opKey]: undefined });
  }
  return set(f, { [def.key]: undefined, [def.opKey]: undefined });
}

export function countActiveFilters(fields, f) {
  return fields.filter((def) => isActive(f, def)).length;
}

// The operator a pill switches to, with the values it keeps: typed text carries over
// between text operators; a list, or no value at all, starts fresh.
export function withTextOp(f, def, op) {
  return set(f, {
    [def.opKey]: op === 'contains' ? undefined : op,
    [def.key]:
      valueless(op) || isListOp(op) !== isListOp(textOp(f, def)) ? undefined : get(f, def.key),
  });
}

// A one-value operator keeps whichever bound was set; "between" keeps the value as its start.
export function withRangeOp(f, def, op) {
  return set(f, {
    [def.opKey]: op === 'between' ? undefined : op,
    [def.fromKey]: valueless(op)
      ? undefined
      : (get(f, def.fromKey) ?? (singleValue(op) ? get(f, def.toKey) : undefined)),
    [def.toKey]: op === 'between' ? get(f, def.toKey) : undefined,
  });
}

// "Is empty" has no values to keep.
export function withSelectOp(f, def, op) {
  if (valueless(op)) return set(f, { [def.opKey]: op, [def.key]: undefined });
  return set(f, {
    [def.opKey]: op === 'not_in' ? 'not_in' : undefined,
    [def.key]: valueless(selectOp(f, def)) ? undefined : get(f, def.key),
  });
}

export function number(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().replace(/,/g, '.');
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

// ─── Matching ───

// How each field reads a track: its value, and its lower case copy for text operators.
export const FIELD_VALUES = {
  artist: (l) => l.artist,
  title: (l) => l.title,
  album: (l) => l.album || '',
  section: (l) => l.section || '',
  year: (l) => (l.year ? Number(l.year) : null),
};
const LOWER = {
  artist: (l) => l.k.a,
  title: (l) => l.k.t,
  album: (l) => l.k.b,
  section: (l) => l.k.s,
};

function textPredicate(def, f) {
  const op = textOp(f, def);
  const value = FIELD_VALUES[def.id];
  const lower = LOWER[def.id];
  if (op === 'empty') return (l) => value(l) === '';
  if (op === 'not_empty') return (l) => value(l) !== '';
  if (isListOp(op)) {
    const values = new Set(parseList(get(f, def.key)).filter(Boolean));
    if (!values.size) return null;
    if (op === 'in') return (l) => values.has(value(l));
    return (l) => {
      const v = value(l);
      return v === '' || !values.has(v);
    };
  }
  const q = String(get(f, def.key) ?? '').toLowerCase();
  if (!q) return null;
  switch (op) {
    case 'is':
      return (l) => lower(l) === q;
    case 'is_not':
      return (l) => lower(l) !== q;
    case 'starts':
      return (l) => lower(l).startsWith(q);
    case 'ends':
      return (l) => lower(l).endsWith(q);
    case 'not_contains':
      return (l) => !lower(l).includes(q);
    default:
      return (l) => lower(l).includes(q);
  }
}

function rangePredicate(def, f) {
  const op = rangeOp(f, def);
  const value = FIELD_VALUES[def.id];
  if (op === 'empty') return (l) => value(l) === null;
  if (op === 'not_empty') return (l) => value(l) !== null;
  if (singleValue(op)) {
    const v = number(get(f, def.fromKey));
    if (v === null) return null;
    if (op === 'lt') return (l) => value(l) !== null && value(l) < v;
    if (op === 'gt') return (l) => value(l) !== null && value(l) > v;
    return (l) => value(l) === v;
  }
  const low = number(get(f, def.fromKey));
  const high = number(get(f, def.toKey));
  if (low === null && high === null) return null;
  return (l) => {
    const v = value(l);
    return v !== null && (low === null || v >= low) && (high === null || v <= high);
  };
}

function selectPredicate(def, f) {
  const op = selectOp(f, def);
  const value = FIELD_VALUES[def.id];
  if (op === 'empty') return (l) => value(l) === '';
  if (op === 'not_empty') return (l) => value(l) !== '';
  const values = new Set(parseList(get(f, def.key)).filter(Boolean));
  if (!values.size) return null;
  if (op === 'not_in') {
    return (l) => {
      const v = value(l);
      return v === '' || !values.has(v);
    };
  }
  return (l) => values.has(value(l));
}

// One function that tells whether a track passes the search and every filter.
export function compileFilters(fields, f, search = '') {
  const tests = [];
  for (const def of fields) {
    const p =
      def.kind === 'text'
        ? textPredicate(def, f)
        : def.kind === 'range'
          ? rangePredicate(def, f)
          : selectPredicate(def, f);
    if (p) tests.push(p);
  }
  const q = search.trim().toLowerCase();
  if (q) tests.unshift((l) => l.k.h.includes(q));
  if (!tests.length) return null;
  if (tests.length === 1) return tests[0];
  return (l) => {
    for (let i = 0; i < tests.length; i++) if (!tests[i](l)) return false;
    return true;
  };
}

// ─── Sorting ───

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// Empty values come last in both directions; equal values keep file order.
export function compareBy(by, dir) {
  const sign = dir === 'asc' ? 1 : -1;
  if (by === 'position' || !FIELD_VALUES[by]) return (a, b) => sign * (a.index - b.index);
  const value = FIELD_VALUES[by];
  const numeric = by === 'year';
  return (a, b) => {
    const va = value(a);
    const vb = value(b);
    const ea = numeric ? va === null : va === '';
    const eb = numeric ? vb === null : vb === '';
    if (ea !== eb) return ea ? 1 : -1;
    if (!ea) {
      const c = numeric ? va - vb : collator.compare(va, vb);
      if (c) return sign * c;
    }
    return a.index - b.index;
  };
}

// Choosing the active column again flips the direction; a new column starts descending.
export function nextSort(sort, by) {
  return { by, dir: sort.by === by ? (sort.dir === 'asc' ? 'desc' : 'asc') : 'desc' };
}

// Index of where `line` goes in `sorted` (already in `cmp` order).
export function sortedIndex(sorted, line, cmp) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cmp(sorted[mid], line) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

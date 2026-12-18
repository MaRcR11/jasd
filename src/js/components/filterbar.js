import { t } from '../lib/i18n.js';
import { escHtml } from '../lib/formatters.js';
import { icon } from '../lib/icons.js';
import {
  parseList,
  stringifyList,
  isListOp,
  valueless,
  textOp,
  rangeOp,
  selectOp,
  singleValue,
  isActive,
  cleared,
  countActiveFilters,
  withTextOp,
  withRangeOp,
  withSelectOp,
  set,
  number,
} from '../lib/filters.js';

// Search plus one pill per filter (field | operator | value | remove), added from a
// field menu, and a sort menu. The bar owns no data: it reads and writes through `opts`.
//
// opts: {
//   fields: () => field definitions ({ id, kind, label, icon, key/opKey/fromKey/toKey,
//                 list, nullable, options() }),
//   filters: () => current filters, setFilters(next),
//   search: () => text, setSearch(text),
//   sortOptions: () => [{ value, label }], sort: () => ({ by, dir }), setSort(sort),
//   placeholder: () => search placeholder,
// }

const MAX_OPTIONS = 200;
const POPOVER =
  'border-border bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 z-50 rounded-md border shadow-md outline-none';
const MENU = `${POPOVER} min-w-[8rem] overflow-hidden p-1`;
const MENU_ITEM =
  'focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors outline-none select-none';
const CMD_ITEM =
  'aria-selected:bg-accent aria-selected:text-accent-foreground relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none';
const SEGMENT = 'flex items-center px-2.5 text-sm';
const TRIGGER =
  'border-border text-muted-foreground hover:bg-muted/50 focus-visible:bg-muted/50 flex cursor-pointer items-center gap-1 border-l px-2.5 text-sm focus-visible:outline-none';

// ─── Floating layers ───

let layer = null;

export function closeLayer() {
  if (!layer) return;
  const { el, onDoc, onKey, onWin, onClose } = layer;
  layer = null;
  document.removeEventListener('pointerdown', onDoc, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', onWin);
  window.removeEventListener('blur', onWin);
  el.remove();
  onClose?.();
}

export function isLayerOpen() {
  return !!layer;
}

// Shows `el` below `anchor`. A click outside closes it (and still reaches what it hits);
// a click on the anchor that opened it is left to the anchor, which toggles.
function openLayer(anchor, el, { align = 'start', key, onClose } = {}) {
  closeLayer();
  el.dataset.state = 'open';
  el.dataset.side = 'bottom';
  el.style.position = 'fixed';
  el.style.visibility = 'hidden';
  document.body.appendChild(el);
  place(anchor, el, align);
  el.style.visibility = '';

  const onDoc = (e) => {
    if (el.contains(e.target)) return;
    if (key && e.target.closest?.(`[data-layer="${key}"]`)) return;
    closeLayer();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeLayer();
      anchor.isConnected && anchor.focus?.();
    }
  };
  const onWin = () => closeLayer();
  document.addEventListener('pointerdown', onDoc, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onWin);
  window.addEventListener('blur', onWin);
  layer = { el, key, anchor, onDoc, onKey, onWin, onClose };
  return el;
}

function place(anchor, el, align) {
  const r = anchor.getBoundingClientRect();
  const margin = 8;
  const w = el.offsetWidth;
  let left = align === 'end' ? r.right - w : r.left;
  left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
  el.style.left = `${left}px`;
  const below = window.innerHeight - r.bottom - margin;
  if (el.offsetHeight > below && r.top > below) {
    el.dataset.side = 'top';
    el.style.bottom = `${window.innerHeight - r.top + 4}px`;
    el.style.maxHeight = `${r.top - margin - 4}px`;
  } else {
    el.style.top = `${r.bottom + 4}px`;
    el.style.maxHeight = `${below - 4}px`;
  }
}

function toggleLayer(key, open) {
  if (layer?.key === key) return closeLayer();
  open();
}

function h(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}

// A dropdown menu: items are { label, pick, trailing? }.
function menu(anchor, items, { align = 'start', key } = {}) {
  const el = h(`<div class="${MENU}" role="menu"></div>`);
  items.forEach((item) => {
    const b = h(
      `<div class="${MENU_ITEM}" role="menuitem" tabindex="-1"><span class="flex-1">${escHtml(item.label)}</span>${item.trailing || ''}</div>`
    );
    b.addEventListener('pointermove', () => b.focus({ preventScroll: true }));
    b.addEventListener('click', () => {
      closeLayer();
      item.pick();
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        b.click();
      }
    });
    el.appendChild(b);
  });
  el.addEventListener('keydown', (e) => {
    const all = [...el.children];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') all[Math.min(i + 1, all.length - 1)]?.focus();
    else if (e.key === 'ArrowUp') all[Math.max(i - 1, 0)]?.focus();
    else return;
    e.preventDefault();
  });
  openLayer(anchor, el, { align, key });
  el.firstElementChild?.focus({ preventScroll: true });
}

// A searchable list (the Command component): items are { value, label, html?, group? }.
// `onPick` gets the item; with `stay` the list stays open and re-renders (check lists).
function command({ placeholder, items, empty, onPick, stay = false }) {
  const el = h(
    `<div class="bg-popover text-popover-foreground flex h-full w-full flex-col overflow-hidden rounded-md">
      <div class="border-border flex items-center gap-2 border-b px-3">
        ${icon('search', 'text-muted-foreground h-4 w-4 shrink-0 opacity-50')}
        <input class="placeholder:text-muted-foreground flex h-9 w-full rounded-md bg-transparent py-3 text-sm outline-none" />
      </div>
      <div class="max-h-64 overflow-x-hidden overflow-y-auto p-1" role="listbox"></div>
    </div>`
  );
  const input = el.querySelector('input');
  const listEl = el.querySelector('[role="listbox"]');
  input.placeholder = placeholder;
  let active = 0;
  let shown = [];

  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const all = typeof items === 'function' ? items() : items;
    const matches = q ? all.filter((it) => it.label.toLowerCase().includes(q)) : all;
    shown = matches.slice(0, MAX_OPTIONS);
    active = Math.min(active, Math.max(shown.length - 1, 0));
    if (!shown.length) {
      listEl.innerHTML = `<div class="text-muted-foreground py-6 text-center text-sm">${escHtml(
        !all.length && empty ? empty : t('filter_no_matches')
      )}</div>`;
      return;
    }
    let html = '';
    let group;
    shown.forEach((it, i) => {
      if (it.group !== group) {
        if (group !== undefined) html += '</div>';
        group = it.group;
        html += `<div class="text-foreground overflow-hidden p-1">${
          it.group
            ? `<div class="text-muted-foreground px-2 py-1.5 text-xs font-medium">${escHtml(it.group)}</div>`
            : ''
        }`;
      }
      html += `<div class="${CMD_ITEM}" role="option" data-i="${i}" aria-selected="${i === active}">${
        it.html ?? `<span class="truncate">${escHtml(it.label)}</span>`
      }</div>`;
    });
    html += '</div>';
    if (matches.length > shown.length) {
      html += `<div class="text-muted-foreground px-2 py-1.5 text-center text-xs">${escHtml(
        t('filter_more').replace('{n}', matches.length - shown.length)
      )}</div>`;
    }
    listEl.innerHTML = html;
  };

  const mark = (i) => {
    active = i;
    listEl.querySelectorAll('[role="option"]').forEach((o) => {
      o.setAttribute('aria-selected', String(Number(o.dataset.i) === i));
    });
  };
  const pick = (i) => {
    const it = shown[i];
    if (!it) return;
    if (!stay) closeLayer();
    onPick(it);
    if (stay) {
      draw();
      input.focus();
    }
  };

  input.addEventListener('input', () => {
    active = 0;
    draw();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(
        0,
        Math.min(shown.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))
      );
      mark(next);
      listEl.querySelector(`[data-i="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(active);
    }
  });
  listEl.addEventListener('pointermove', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o && Number(o.dataset.i) !== active) mark(Number(o.dataset.i));
  });
  listEl.addEventListener('click', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o) pick(Number(o.dataset.i));
  });
  draw();
  el.focusInput = () => input.focus();
  return el;
}

function checkHtml(on, label) {
  return `<span class="mr-2 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${
    on ? 'bg-primary border-primary text-primary-foreground' : 'border-border'
  }">${on ? icon('check', 'h-3 w-3') : ''}</span><span class="truncate">${escHtml(label)}</span>`;
}

// ─── Labels ───

function listLabel(labels) {
  if (!labels.length) return t('filter_choose');
  if (labels.length <= 2) return labels.join(', ');
  return t('filter_values_selected').replace('{count}', labels.length);
}

function valueLabel(def, f) {
  if (def.kind === 'select') return listLabel(parseList(f[def.key]));
  if (def.kind === 'text') {
    const value = f[def.key];
    if (isListOp(textOp(f, def))) return listLabel(parseList(value).map((v) => `"${v}"`));
    return value ? `"${value}"` : t('filter_choose');
  }
  const show = (raw) => String(number(raw) ?? raw);
  const from = f[def.fromKey];
  const to = f[def.toKey];
  if (singleValue(rangeOp(f, def))) return from ? show(from) : t('filter_choose');
  if (from && to) return `${show(from)} - ${show(to)}`;
  if (from) return show(from);
  if (to) return show(to);
  return t('filter_choose');
}

function operators(def, f) {
  if (def.kind === 'text') {
    const many = isListOp(textOp(f, def)) && parseList(f[def.key]).length > 1;
    return [
      { op: 'contains', label: t('op_contains') },
      { op: 'not_contains', label: t('op_not_contains') },
      ...(def.list
        ? [
            { op: 'in', label: many ? t('op_any_of') : t('op_is') },
            { op: 'not_in', label: many ? t('op_none_of') : t('op_is_not') },
          ]
        : [
            { op: 'is', label: t('op_is') },
            { op: 'is_not', label: t('op_is_not') },
          ]),
      { op: 'starts', label: t('op_starts') },
      { op: 'ends', label: t('op_ends') },
      { op: 'empty', label: t('op_empty') },
      { op: 'not_empty', label: t('op_not_empty') },
    ];
  }
  if (def.kind === 'range') {
    return [
      { op: 'between', label: t('op_between') },
      { op: 'is', label: t('op_is') },
      { op: 'lt', label: t('op_lt') },
      { op: 'gt', label: t('op_gt') },
      ...(def.nullable
        ? [
            { op: 'empty', label: t('op_empty') },
            { op: 'not_empty', label: t('op_not_empty') },
          ]
        : []),
    ];
  }
  const many = parseList(f[def.key]).length > 1;
  return [
    { op: 'in', label: many ? t('op_any_of') : t('op_is') },
    { op: 'not_in', label: many ? t('op_none_of') : t('op_is_not') },
    ...(def.nullable
      ? [
          { op: 'empty', label: t('op_empty') },
          { op: 'not_empty', label: t('op_not_empty') },
        ]
      : []),
  ];
}

function operatorLabel(def, f) {
  if (def.kind === 'range') {
    const op = rangeOp(f, def);
    if (op === 'between') {
      const from = f[def.fromKey];
      const to = f[def.toKey];
      return from && !to ? t('op_at_least') : to && !from ? t('op_at_most') : t('op_between');
    }
  }
  const current =
    def.kind === 'text'
      ? textOp(f, def)
      : def.kind === 'range'
        ? rangeOp(f, def)
        : selectOp(f, def);
  return operators(def, f).find((o) => o.op === current)?.label ?? t('op_contains');
}

function withOp(f, def, op) {
  if (def.kind === 'text') return withTextOp(f, def, op);
  if (def.kind === 'range') return withRangeOp(f, def, op);
  return withSelectOp(f, def, op);
}

function currentOp(def, f) {
  return def.kind === 'text'
    ? textOp(f, def)
    : def.kind === 'range'
      ? rangeOp(f, def)
      : selectOp(f, def);
}

// ─── Bar ───

export function createFilterBar(root, opts) {
  // Fields added from the menu that have no value yet; their pill shows "Choose a value".
  let pending = [];
  let searchTimer = null;

  root.className = 'space-y-2';
  root.innerHTML = `
    <div class="flex items-center gap-2">
      <div class="relative min-w-0 flex-1">
        ${icon('search', 'text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2')}
        <input class="input pl-9" data-fb="search" type="search" />
      </div>
      <button type="button" class="btn btn-outline btn-sm h-9 shrink-0 gap-1.5 border-dashed text-sm" data-fb="add" data-layer="fb-add">
        ${icon('plus', 'h-3.5 w-3.5')}<span data-fb="add-label"></span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm text-muted-foreground h-9 shrink-0 gap-1.5 px-2.5 text-sm" data-fb="sort" data-layer="fb-sort"></button>
    </div>
    <div class="flex flex-wrap items-center gap-2" data-fb="pills"></div>`;

  const $ = (name) => root.querySelector(`[data-fb="${name}"]`);
  const search = $('search');
  const pills = $('pills');

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => opts.setSearch(search.value), 300);
  });

  const update = (change) => opts.setFilters(change(opts.filters()));

  $('add').addEventListener('click', () =>
    toggleLayer('fb-add', () => {
      const f = opts.filters();
      const addable = opts.fields().filter((d) => !isActive(f, d) && !pending.includes(d.id));
      const el = h(`<div class="${POPOVER} w-60 p-0"></div>`);
      el.appendChild(
        command({
          placeholder: t('filter_search_fields'),
          items: addable.map((d) => ({
            value: d.id,
            label: d.label(),
            group: d.group,
            html: `${icon(d.icon, 'text-muted-foreground mr-2 h-4 w-4')}<span class="truncate">${escHtml(d.label())}</span>`,
          })),
          onPick: (it) => {
            pending = [...pending, it.value];
            render();
            openValue(it.value);
          },
        })
      );
      openLayer($('add'), el, { align: 'end', key: 'fb-add' });
      el.querySelector('input').focus();
    })
  );

  $('sort').addEventListener('click', () =>
    toggleLayer('fb-sort', () => {
      const sort = opts.sort();
      const arrow =
        sort.dir === 'asc' ? icon('arrow-up', 'h-3 w-3') : icon('arrow-down', 'h-3 w-3');
      menu(
        $('sort'),
        opts.sortOptions().map((o) => ({
          label: o.label,
          trailing: o.value === sort.by ? arrow : '',
          // Choosing the active column again flips the direction.
          pick: () =>
            opts.setSort({
              by: o.value,
              dir: sort.by === o.value ? (sort.dir === 'asc' ? 'desc' : 'asc') : 'desc',
            }),
        })),
        { align: 'end', key: 'fb-sort' }
      );
    })
  );

  pills.addEventListener('click', (e) => {
    const el = e.target.closest('[data-pill-act]');
    if (!el) return;
    const act = el.dataset.pillAct;
    if (act === 'clear') {
      pending = [];
      closeLayer();
      opts.setFilters({});
      return;
    }
    const id = el.closest('[data-pill]').dataset.pill;
    const def = opts.fields().find((d) => d.id === id);
    if (!def) return;
    if (act === 'remove') {
      pending = pending.filter((p) => p !== id);
      if (layer?.key?.endsWith(`:${id}`)) closeLayer();
      update((f) => cleared(f, def));
    } else if (act === 'op') {
      toggleLayer(`fb-op:${id}`, () =>
        menu(
          el,
          operators(def, opts.filters()).map((o) => ({
            label: o.label,
            pick: () => update((f) => withOp(f, def, o.op)),
          })),
          { key: `fb-op:${id}` }
        )
      );
    } else if (act === 'value') {
      toggleLayer(`fb-val:${id}`, () => openValue(id));
    }
  });

  function openValue(id) {
    const def = opts.fields().find((d) => d.id === id);
    const anchor = pills.querySelector(`[data-pill="${id}"] [data-pill-act="value"]`);
    if (!def || !anchor) return;
    const f = opts.filters();
    const listing = def.kind === 'select' || (def.kind === 'text' && isListOp(textOp(f, def)));
    const el = h(`<div class="${POPOVER} ${listing ? 'w-60 p-0' : 'w-64 p-3'}"></div>`);
    const key = `fb-val:${id}`;

    if (listing) {
      const values = () => parseList(opts.filters()[def.key]);
      const toggle = (v) => {
        const cur = values();
        const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
        update((f2) => set(f2, { [def.key]: stringifyList(next) }));
      };
      const cmd = command({
        placeholder: t('filter_search_options'),
        empty: t('filter_no_values'),
        stay: true,
        // A chosen value no track holds any more still shows, so it can be unticked.
        items: () => {
          const chosen = values();
          const all = [...new Set([...def.options(), ...chosen])];
          return all.map((v) => ({
            value: v,
            label: v,
            html: checkHtml(chosen.includes(v), v),
          }));
        },
        onPick: (it) => toggle(it.value),
      });
      el.appendChild(cmd);
      openLayer(anchor, el, { key });
      cmd.focusInput();
      return;
    }

    if (def.kind === 'text') {
      const input = h('<input class="input" />');
      input.value = f[def.key] ?? '';
      let timer = null;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const next = input.value.trim() || undefined;
          update((f2) => (f2[def.key] === next ? f2 : set(f2, { [def.key]: next })));
        }, 300);
      });
      el.appendChild(input);
      openLayer(anchor, el, { key });
      input.focus();
      return;
    }

    // Range: one value, or "at least" and "at most".
    const single = singleValue(rangeOp(f, def));
    const field = (label, k, value) =>
      `<label class="block space-y-1"><span class="text-muted-foreground text-xs font-medium">${escHtml(
        label
      )}</span><input class="input text-sm" type="number" inputmode="decimal" step="any" data-k="${k}" value="${escHtml(
        value ?? ''
      )}" /></label>`;
    el.innerHTML = single
      ? field(t('filter_value'), def.fromKey, f[def.fromKey])
      : `<div class="space-y-2">${field(t('op_at_least'), def.fromKey, f[def.fromKey])}${field(
          t('op_at_most'),
          def.toKey,
          f[def.toKey]
        )}</div>`;
    el.addEventListener('input', (e) => {
      const k = e.target.dataset.k;
      if (k) update((f2) => set(f2, { [k]: e.target.value || undefined }));
    });
    openLayer(anchor, el, { key });
    el.querySelector('input').focus();
  }

  function pillHtml(def, f) {
    const noValue = valueless(currentOp(def, f));
    return `<div class="border-border bg-background inline-flex h-9 items-stretch overflow-hidden rounded-md border shadow-xs" data-pill="${def.id}">
      <span class="${SEGMENT} text-muted-foreground gap-1.5">${icon(def.icon, 'h-3.5 w-3.5')}${escHtml(def.label())}</span>
      <button type="button" class="${TRIGGER}" data-pill-act="op" data-layer="fb-op:${def.id}">${escHtml(
        operatorLabel(def, f)
      )}${icon('chevron-down', 'h-3 w-3')}</button>
      ${
        noValue
          ? ''
          : `<button type="button" class="${SEGMENT} border-border hover:bg-muted/50 focus-visible:bg-muted/50 max-w-56 cursor-pointer border-l font-medium focus-visible:outline-none" data-pill-act="value" data-layer="fb-val:${def.id}"><span class="truncate">${escHtml(
              valueLabel(def, f)
            )}</span></button>`
      }
      <button type="button" class="border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:bg-muted/50 flex cursor-pointer items-center border-l px-2 focus-visible:outline-none" data-pill-act="remove" aria-label="${escHtml(
        `${t('filter_remove')}: ${def.label()}`
      )}">${icon('x', 'h-3.5 w-3.5')}</button>
    </div>`;
  }

  function render() {
    const f = opts.filters();
    const fields = opts.fields();
    const ids = new Set(fields.map((d) => d.id));
    pending = pending.filter(
      (id) =>
        ids.has(id) &&
        !isActive(
          f,
          fields.find((d) => d.id === id)
        )
    );
    const shown = fields.filter((d) => isActive(f, d) || pending.includes(d.id));
    const active = countActiveFilters(fields, f);

    $('add-label').textContent = t('filter_add');
    $('add').disabled = shown.length === fields.length;
    if (document.activeElement !== search) search.value = opts.search();
    search.placeholder = opts.placeholder();

    const sort = opts.sort();
    const current = opts.sortOptions().find((o) => o.value === sort.by) || opts.sortOptions()[0];
    $('sort').innerHTML =
      `${icon('arrow-up-down', 'h-3.5 w-3.5')}<span class="hidden lg:inline">${escHtml(
        t('sort_label')
      )}</span><span class="text-foreground hidden font-medium sm:inline">${escHtml(
        current?.label || ''
      )}</span>${sort.dir === 'asc' ? icon('arrow-up', 'h-3 w-3') : icon('arrow-down', 'h-3 w-3')}`;
    $('sort').setAttribute('aria-label', `${t('sort_label')} ${current?.label || ''}`);

    pills.style.display = shown.length ? '' : 'none';
    pills.innerHTML =
      shown.map((d) => pillHtml(d, f)).join('') +
      (active > 0
        ? `<button type="button" class="btn btn-ghost btn-sm text-muted-foreground h-9 gap-1.5 text-sm" data-pill-act="clear">${icon(
            'x',
            'h-3.5 w-3.5'
          )}${escHtml(t('filter_clear'))}</button>`
        : '');
    // An open value list or field menu belongs to a pill that was just redrawn: keep it
    // pointing at the new one.
    if (layer?.key?.startsWith('fb-val:')) {
      const id = layer.key.slice(7);
      const anchor = pills.querySelector(`[data-pill="${id}"] [data-pill-act="value"]`);
      if (!anchor) closeLayer();
      else layer.anchor = anchor;
    } else if (layer?.key?.startsWith('fb-op:')) closeLayer();
  }

  function clearAll() {
    pending = [];
    search.value = '';
  }

  return { render, clearAll, focusSearch: () => search.focus() };
}

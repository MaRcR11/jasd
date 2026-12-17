import { icon } from '../lib/icons.js';

// Custom dropdown with the look and behaviour of the shared Select component. The native
// <select> stays in the DOM (hidden) as the source of truth: code keeps reading and setting
// .value, listening for "change" and rewriting options; the trigger follows along.

const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
const nativeIndex = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

let openState = null;

export function enhanceSelects(root = document) {
  root.querySelectorAll('select.sel').forEach(enhance);
}

function enhance(select) {
  if (select._trigger) return;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = `select-trigger ${select.dataset.class || ''}`.trim();
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'listbox');
  if (select.title) trigger.title = select.title;
  trigger.innerHTML = `<span class="select-value"></span>${icon('chevron-down', 'h-4 w-4 opacity-50')}`;

  select.hidden = true;
  select.tabIndex = -1;
  select.after(trigger);
  select._trigger = trigger;

  const refresh = () => {
    const opt = select.options[select.selectedIndex];
    trigger.querySelector('.select-value').textContent = opt ? opt.textContent : '';
    trigger.disabled = select.disabled;
  };
  select._refresh = refresh;

  // Programmatic changes (select.value = …) don't fire events, so hook the setters.
  Object.defineProperty(select, 'value', {
    configurable: true,
    get: () => nativeValue.get.call(select),
    set: (v) => {
      nativeValue.set.call(select, v);
      refresh();
    },
  });
  Object.defineProperty(select, 'selectedIndex', {
    configurable: true,
    get: () => nativeIndex.get.call(select),
    set: (v) => {
      nativeIndex.set.call(select, v);
      refresh();
    },
  });
  new MutationObserver(refresh).observe(select, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  select.addEventListener('change', refresh);

  trigger.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || trigger.disabled) return;
    e.preventDefault();
    if (openState?.select === select) close();
    else open(select);
  });
  trigger.addEventListener('keydown', (e) => {
    if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      open(select);
    }
  });

  refresh();
}

function open(select) {
  close();
  const trigger = select._trigger;
  const rect = trigger.getBoundingClientRect();

  // Invisible layer: an outside click closes the list without reaching what lies beneath.
  const guard = document.createElement('div');
  guard.style.cssText = 'position:fixed;inset:0;z-index:50';
  guard.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    close();
  });

  const content = document.createElement('div');
  content.className = 'select-content';
  content.setAttribute('role', 'listbox');
  content.dataset.state = 'open';
  content.dir = document.documentElement.dir || 'ltr';

  const viewport = document.createElement('div');
  viewport.className = 'select-viewport';
  content.appendChild(viewport);

  const items = [...select.options].map((opt, i) => {
    const item = document.createElement('div');
    const checked = i === select.selectedIndex;
    item.className = 'select-item';
    item.setAttribute('role', 'option');
    item.tabIndex = -1;
    item.dataset.state = checked ? 'checked' : 'unchecked';
    item.setAttribute('aria-selected', String(checked));
    if (opt.disabled) item.dataset.disabled = '';
    item.innerHTML = `<span class="select-item-indicator">${checked ? icon('check', 'h-4 w-4') : ''}</span><span></span>`;
    item.lastElementChild.textContent = opt.textContent;
    item.addEventListener('pointermove', () => {
      if (document.activeElement !== item) item.focus({ preventScroll: true });
    });
    item.addEventListener('pointerleave', () => content.focus({ preventScroll: true }));
    item.addEventListener('pointerup', (e) => {
      if (e.button === 0 && !opt.disabled) choose(i);
    });
    viewport.appendChild(item);
    return item;
  });

  content.tabIndex = -1;
  content.addEventListener('keydown', (e) => onKey(e, items));

  document.body.append(guard, content);

  // Position below the trigger (or above when there is no room), start-aligned.
  const margin = 10;
  const below = window.innerHeight - rect.bottom - margin;
  const above = rect.top - margin;
  const side = below < 200 && above > below ? 'top' : 'bottom';
  content.dataset.side = side;
  content.style.minWidth = `${rect.width}px`;
  content.style.maxHeight = `${Math.min(384, side === 'bottom' ? below : above)}px`;
  if (side === 'bottom') content.style.top = `${rect.bottom}px`;
  else content.style.bottom = `${window.innerHeight - rect.top}px`;
  if (content.dir === 'rtl') content.style.right = `${window.innerWidth - rect.right}px`;
  else content.style.left = `${rect.left}px`;
  const overflow = content.getBoundingClientRect().right - (window.innerWidth - margin);
  if (overflow > 0 && content.dir !== 'rtl') content.style.left = `${rect.left - overflow}px`;

  trigger.setAttribute('aria-expanded', 'true');
  trigger.dataset.state = 'open';

  const current = items[select.selectedIndex] || items[0];
  if (current) {
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: 'nearest' });
  }

  const onWindow = () => close();
  window.addEventListener('resize', onWindow);
  window.addEventListener('blur', onWindow);

  openState = { select, guard, content, onWindow, typeahead: '', typeTimer: null };

  function choose(i) {
    const changed = i !== select.selectedIndex;
    nativeIndex.set.call(select, i);
    select._refresh();
    close();
    trigger.focus();
    if (changed) {
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  openState.choose = choose;
}

function onKey(e, items) {
  const st = openState;
  if (!st) return;
  const idx = items.indexOf(document.activeElement);
  const enabled = items.filter((it) => !('disabled' in it.dataset));
  const move = (target) => {
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  };

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      move(enabled.find((it) => items.indexOf(it) > idx) || (idx < 0 ? enabled[0] : null));
      break;
    case 'ArrowUp':
      e.preventDefault();
      move([...enabled].reverse().find((it) => items.indexOf(it) < idx));
      break;
    case 'Home':
      e.preventDefault();
      move(enabled[0]);
      break;
    case 'End':
      e.preventDefault();
      move(enabled.at(-1));
      break;
    case 'Enter':
    case ' ':
      e.preventDefault();
      if (idx >= 0 && !('disabled' in items[idx].dataset)) st.choose(idx);
      break;
    case 'Escape':
    case 'Tab':
      e.preventDefault();
      close();
      st.select._trigger.focus();
      break;
    default:
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        clearTimeout(st.typeTimer);
        st.typeahead += e.key.toLowerCase();
        st.typeTimer = setTimeout(() => (st.typeahead = ''), 1000);
        const match = enabled.find((it) =>
          it.textContent.trim().toLowerCase().startsWith(st.typeahead)
        );
        move(match);
      }
  }
}

function close() {
  const st = openState;
  if (!st) return;
  openState = null;
  window.removeEventListener('resize', st.onWindow);
  window.removeEventListener('blur', st.onWindow);
  st.guard.remove();
  const trigger = st.select._trigger;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.dataset.state = 'closed';
  st.content.dataset.state = 'closed';
  st.content.style.pointerEvents = 'none';
  let done = false;
  const remove = () => {
    if (done) return;
    done = true;
    st.content.remove();
  };
  st.content.addEventListener('animationend', remove, { once: true });
  setTimeout(remove, 200);
}

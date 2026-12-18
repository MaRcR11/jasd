import { S } from '../state.js';

// Dark and Light are defined as design tokens in styles/app.css. The hex values here seed the
// custom-theme editor. Midnight, Ocean and Custom are drawn on top of the dark tokens.
export const THEMES = {
  dark: {
    bg: '#0a0a0a',
    bg2: '#121212',
    bg3: '#1c1c1c',
    bg4: '#242424',
    border: '#262626',
    text: '#f5f5f5',
    text2: '#a8a8a8',
    accent: '#0070f0',
    success: '#00d492',
    danger: '#d34545',
    warn: '#ffb900',
  },
  light: {
    bg: '#fafafa',
    bg2: '#ffffff',
    bg3: '#f5f5f5',
    bg4: '#f0f0f0',
    border: '#dbdbdb',
    text: '#171717',
    text2: '#737373',
    accent: '#0070f0',
    success: '#00d492',
    danger: '#d34545',
    warn: '#ffb900',
  },
  midnight: {
    bg: '#000000',
    bg2: '#0a0a0a',
    bg3: '#111111',
    bg4: '#1a1a1a',
    border: '#222222',
    text: '#ffffff',
    text2: '#888888',
    accent: '#7c5cf6',
    success: '#00e676',
    danger: '#ff1744',
    warn: '#ff9100',
  },
  ocean: {
    bg: '#0a1628',
    bg2: '#0f2040',
    bg3: '#142855',
    bg4: '#1a3370',
    border: '#1e3d8a',
    text: '#e0f0ff',
    text2: '#7099cc',
    accent: '#2196f3',
    success: '#4caf50',
    danger: '#f44336',
    warn: '#ff9800',
  },
};

// Theme colour → design tokens (HSL triplets, used as hsl(var(--token))).
const TOKENS = {
  bg: ['background'],
  bg2: ['card', 'popover'],
  bg3: ['secondary', 'muted', 'input'],
  bg4: ['accent'],
  border: ['border'],
  text: [
    'foreground',
    'card-foreground',
    'popover-foreground',
    'secondary-foreground',
    'accent-foreground',
  ],
  text2: ['muted-foreground'],
  accent: ['primary', 'ring'],
  danger: ['destructive'],
};

// Theme colour → palette colours used by status badges and text (full colour values).
const PALETTE = {
  accent: ['blue-400', 'blue-500'],
  success: ['emerald-400', 'emerald-500'],
  danger: ['red-400', 'red-500'],
  warn: ['amber-400', 'amber-500'],
};

export function hexToHslTriplet(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const round = (v) => Math.round(v * 10) / 10;
  return `${round(h)} ${round(s * 100)}% ${round(l * 100)}%`;
}

const applied = new Set();

function setProp(root, name, value) {
  root.style.setProperty(name, value);
  applied.add(name);
}

const BOOT_KEY = 'jasd.theme';

export function applyTheme(name) {
  const root = document.documentElement;
  root.classList.add('no-transitions');
  applied.forEach((p) => root.style.removeProperty(p));
  applied.clear();

  const known = name === 'custom' || Object.hasOwn(THEMES, name);
  root.dataset.theme = known ? name : 'dark';

  let colors = null;
  if (name === 'custom') colors = { ...THEMES.dark, ...(S.settings.customTheme || {}) };
  else if (name === 'midnight' || name === 'ocean') colors = THEMES[name];

  if (colors) {
    Object.entries(TOKENS).forEach(([key, tokens]) => {
      const triplet = hexToHslTriplet(colors[key]);
      if (triplet) tokens.forEach((t) => setProp(root, `--${t}`, triplet));
    });
    Object.entries(PALETTE).forEach(([key, shades]) => {
      if (colors[key]) shades.forEach((c) => setProp(root, `--color-${c}`, colors[key]));
    });
  }

  // Remembered for js/theme-boot.js, which applies it before the first paint.
  try {
    const props = {};
    applied.forEach((p) => (props[p] = root.style.getPropertyValue(p)));
    localStorage.setItem(BOOT_KEY, JSON.stringify({ name: root.dataset.theme, props }));
  } catch {}
  // Let the new colours paint, then bring transitions back.
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-transitions')));

  try {
    window.api.updateTitlebarOverlay(name);
  } catch {}
}

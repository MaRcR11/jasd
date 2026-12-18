import { t } from '../lib/i18n.js';
import { escHtml, formatBytes } from '../lib/formatters.js';
import {
  CONTAINERS,
  AUDIO_FORMATS,
  VIDEO_HEIGHTS,
  normalizeOptions,
  isValidRate,
  cleanSubLangs,
  clipRange,
  availableHeights,
  closestHeight,
} from '../lib/download-options.js';

// One options panel (Media and Options tabs) for every place that starts downloads.
// context "single" adds file name and clip, "playlist" adds playlist items, "list" adds nothing.

const LABEL = { mp4: 'MP4', mkv: 'MKV', webm: 'WebM', mov: 'MOV', opus: 'Opus' };
const label = (f) => LABEL[f] || f.toUpperCase();

const QUALITY_OPTIONS = `
  <option value="0" data-i18n="aud_best">Best (VBR 0)</option>
  <option value="2" data-i18n="aud_high">High (VBR 2)</option>
  <option value="5" data-i18n="aud_mid">Medium (VBR 5)</option>
  <option value="128K">128 kbps</option>
  <option value="192K">192 kbps</option>
  <option value="320K">320 kbps</option>`;

const row = (key, control, attrs = '') => `
  <div class="setting-row" ${attrs}>
    <span class="setting-label" data-i18n="${key}"></span>
    ${control}
  </div>`;

const toggle = (name) =>
  `<label class="switch"><input type="checkbox" data-o="${name}" /><span class="slider"></span></label>`;

const select = (name, options, width = 'max-w-[200px]') =>
  `<select class="sel" data-o="${name}" data-class="${width}">${options}</select>`;

const input = (name, ph, width = 'max-w-[220px]') =>
  `<input type="text" class="input ${width}" data-o="${name}" data-i18n-placeholder="${ph}" spellcheck="false" />`;

function markup() {
  return `
  <div class="border-border border-b px-4 py-3">
    <div class="tabs-list">
      <button type="button" class="tabs-trigger active" data-otab="media" data-i18n="tab_media"></button>
      <button type="button" class="tabs-trigger" data-otab="options" data-i18n="tab_options"></button>
    </div>
  </div>
  <div class="tab-body active overflow-hidden" data-opane="media">
    <div class="-mt-px">
      ${row(
        'label_mode',
        `<div class="tabs-list">
          <button type="button" class="tabs-trigger tgl" data-mode="video" data-i18n="mode_video"></button>
          <button type="button" class="tabs-trigger tgl" data-mode="audio" data-i18n="mode_audio"></button>
        </div>`
      )}
      <div data-show="video">
        ${row('label_format', select('container', CONTAINERS.map((f) => `<option value="${f}">${label(f)}</option>`).join('')))}
        ${row('label_quality', select('videoQuality', ''))}
        ${row('label_video_audio_q', select('videoAudioQuality', QUALITY_OPTIONS))}
      </div>
      <div data-show="audio">
        ${row('label_format', select('audioFormat', AUDIO_FORMATS.map((f) => `<option value="${f}">${label(f)}</option>`).join('')))}
        ${row('label_audio_quality', select('audioQuality', QUALITY_OPTIONS))}
      </div>
    </div>
  </div>
  <div class="tab-body overflow-hidden" data-opane="options">
    <div class="-mt-px">
      ${row('label_embed_thumb', toggle('embedThumbnail'))}
      ${row('opt_square_cover', toggle('squareCover'), 'data-show="cover"')}
      ${row('label_embed_meta', toggle('addMetadata'))}
      ${row('opt_chapters', toggle('embedChapters'))}
      <div data-show="video">
        ${row('label_embed_subs', toggle('writeSubs'))}
        ${row('opt_sub_langs', input('subLangs', 'opt_sub_langs_ph'), 'data-show="subs"')}
      </div>
      ${row(
        'opt_sponsorblock',
        select(
          'sponsorBlock',
          `<option value="off" data-i18n="opt_sb_off"></option>
           <option value="mark" data-i18n="opt_sb_mark"></option>
           <option value="remove" data-i18n="opt_sb_remove"></option>`
        )
      )}
      ${row('label_rate', input('rateLimit', 'opt_rate_ph'))}
      ${row('label_filename', input('customFilename', 'opt_filename_ph'), 'data-ctx="single"')}
      ${row(
        'opt_clip',
        `<div class="flex max-w-[220px] items-center gap-2">
          ${input('clipStart', 'opt_clip_start_ph', 'min-w-0 flex-1')}
          ${input('clipEnd', 'opt_clip_end_ph', 'min-w-0 flex-1')}
        </div>`,
        'data-ctx="single"'
      )}
      ${row('label_playlist', input('playlistItems', 'opt_items_ph'), 'data-ctx="playlist"')}
    </div>
  </div>`;
}

export function createDownloadOptions(root, { context = 'single', value, base, onChange } = {}) {
  root.innerHTML = markup();
  const $ = (name) => root.querySelector(`[data-o="${name}"]`);
  let ctx = context;
  let opts = normalizeOptions(value, base);
  let heights = null; // offered heights of a fetched video; null means the fixed list
  let itemsMax = 0;

  root.querySelectorAll('[data-otab]').forEach((tab) => {
    tab.addEventListener('pointerdown', () => {
      root.querySelectorAll('[data-otab]').forEach((x) => x.classList.toggle('active', x === tab));
      root
        .querySelectorAll('[data-opane]')
        .forEach((p) => p.classList.toggle('active', p.dataset.opane === tab.dataset.otab));
    });
  });

  function qualityOptions() {
    const sel = $('videoQuality');
    const best = `<option value="best">${escHtml(t('quality_best'))}</option>`;
    if (heights) {
      sel.innerHTML =
        best +
        heights
          .map(({ height, fps, size }) => {
            const f = fps && fps > 30 ? String(fps) : '';
            const s = size ? ` · ${formatBytes(size)}` : '';
            return `<option value="${height}">${height}p${f}${s}</option>`;
          })
          .join('');
      sel.value = String(
        closestHeight(
          opts.videoQuality,
          heights.map((h) => h.height)
        )
      );
    } else {
      sel.innerHTML =
        best + VIDEO_HEIGHTS.map((h) => `<option value="${h}">${h}p</option>`).join('');
      sel.value = String(closestHeight(opts.videoQuality, VIDEO_HEIGHTS));
    }
  }

  function sync() {
    const audio = opts.mode === 'audio';
    root
      .querySelectorAll('[data-mode]')
      .forEach((b) => b.classList.toggle('active', b.dataset.mode === opts.mode));
    root.querySelectorAll('[data-show="video"]').forEach((el) => (el.hidden = audio));
    root.querySelectorAll('[data-show="audio"]').forEach((el) => (el.hidden = !audio));
    root.querySelector('[data-show="subs"]').hidden = !opts.writeSubs;
    root.querySelector('[data-show="cover"]').hidden = !(audio && opts.embedThumbnail);
    root.querySelectorAll('[data-ctx]').forEach((el) => (el.hidden = el.dataset.ctx !== ctx));
  }

  function fill() {
    for (const k of [
      'container',
      'videoAudioQuality',
      'audioFormat',
      'audioQuality',
      'sponsorBlock',
    ])
      $(k).value = String(opts[k]);
    for (const k of ['embedThumbnail', 'squareCover', 'addMetadata', 'embedChapters', 'writeSubs'])
      $(k).checked = !!opts[k];
    $('subLangs').value = opts.subLangs;
    $('rateLimit').value = opts.rateLimit;
    $('rateLimit').removeAttribute('aria-invalid');
    qualityOptions();
    sync();
  }

  const changed = () => onChange?.({ ...opts });

  root.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      opts.mode = b.dataset.mode;
      sync();
      changed();
    })
  );
  for (const k of [
    'container',
    'videoAudioQuality',
    'audioFormat',
    'audioQuality',
    'sponsorBlock',
  ]) {
    $(k).addEventListener('change', (e) => {
      opts[k] = e.target.value;
      changed();
    });
  }
  $('videoQuality').addEventListener('change', (e) => {
    opts.videoQuality = e.target.value === 'best' ? 'best' : Number(e.target.value);
    changed();
  });
  for (const k of ['embedThumbnail', 'squareCover', 'addMetadata', 'embedChapters', 'writeSubs']) {
    $(k).addEventListener('change', (e) => {
      opts[k] = e.target.checked;
      sync();
      changed();
    });
  }
  $('subLangs').addEventListener('change', (e) => {
    opts.subLangs = cleanSubLangs(e.target.value);
    e.target.value = opts.subLangs;
    changed();
  });
  $('rateLimit').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    if (!isValidRate(v)) {
      e.target.setAttribute('aria-invalid', 'true');
      return;
    }
    e.target.removeAttribute('aria-invalid');
    opts.rateLimit = v;
    changed();
  });
  for (const k of ['clipStart', 'clipEnd']) {
    $(k).addEventListener('input', () => {
      $('clipStart').removeAttribute('aria-invalid');
      $('clipEnd').removeAttribute('aria-invalid');
    });
  }
  $('playlistItems').addEventListener('input', (e) => {
    if (itemsMax > 0) sanitizePlaylistItems(e.target, itemsMax);
  });
  document.addEventListener('jasd:lang', () => {
    const keep = $('videoQuality').value;
    qualityOptions();
    $('videoQuality').value = keep;
  });

  fill();

  return {
    get: () => ({ ...opts }),
    set(value) {
      opts = normalizeOptions(value, base);
      fill();
    },
    setContext(next) {
      ctx = next;
      sync();
    },
    // Offered formats of a fetched video; an empty list goes back to the fixed heights.
    setFormats(formats) {
      const hs = availableHeights(formats);
      heights = hs.length ? hs : null;
      qualityOptions();
    },
    setItemsMax(n) {
      itemsMax = n || 0;
    },
    resetExtras() {
      for (const k of ['customFilename', 'clipStart', 'clipEnd', 'playlistItems']) {
        $(k).value = '';
        $(k).removeAttribute('aria-invalid');
      }
    },
    // Per download fields; { error } when the clip range cannot be used.
    extras() {
      const out = {
        customFilename: $('customFilename').value.trim() || null,
        playlistItems: $('playlistItems').value.trim().replace(/,$/, '') || null,
      };
      if (ctx !== 'single') return { ...out, customFilename: null };
      const clip = clipRange($('clipStart').value, $('clipEnd').value);
      if (clip.error) {
        $('clipStart').setAttribute('aria-invalid', 'true');
        $('clipEnd').setAttribute('aria-invalid', 'true');
        root.querySelector('[data-otab="options"]').dispatchEvent(new Event('pointerdown'));
        return { error: clip.error };
      }
      return { ...out, ...clip, playlistItems: null };
    },
  };
}

// Keeps "1-5,8" style input inside 1..max while typing.
export function sanitizePlaylistItems(input, max) {
  const orig = input.value;
  const cursor = input.selectionStart;
  const endsWithComma = orig.endsWith(',');

  const parts = orig.replace(/[^\d\-,]/g, '').split(',');

  const sanitized = parts.map((part) => {
    if (!part) return '';
    const dashIdx = part.indexOf('-');

    if (dashIdx === -1) {
      const n = parseInt(part, 10);
      if (isNaN(n) || n < 1) return '';
      return String(Math.min(n, max));
    }

    if (dashIdx === 0) return '';

    const a = parseInt(part.slice(0, dashIdx), 10);
    if (isNaN(a)) return '';
    const aVal = Math.min(Math.max(a, 1), max);

    const bStr = part.slice(dashIdx + 1);
    if (!bStr) return `${aVal}-`;

    const b = parseInt(bStr, 10);
    if (isNaN(b)) return `${aVal}-`;
    const bVal = Math.min(Math.max(b, aVal), max);
    return `${aVal}-${bVal}`;
  });

  let result = sanitized.filter((p) => p !== '').join(',');
  if (endsWithComma) result += ',';

  if (result !== orig) {
    const diff = result.length - orig.length;
    input.value = result;
    const pos = Math.max(0, Math.min(cursor + diff, result.length));
    input.setSelectionRange(pos, pos);
  }
}

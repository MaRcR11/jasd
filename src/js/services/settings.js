import { S } from '../state.js';
import { formatBytes } from '../lib/formatters.js';
import { openDialog, closeDialog } from '../components/ui.js';
import { applyTheme, THEMES } from '../lib/themes.js';
import { t } from '../lib/i18n.js';
import { notify } from './notify.js';
import { notifySettings, NOTIFY_DEFAULTS } from '../lib/notify-policy.js';

const FOLDER_SWITCHES = [
  ['chkFolderPlaylist', 'folderPerPlaylist'],
  ['chkFolderSection', 'folderPerSection'],
];

const PROXY_RE = /^(https?|socks4a?|socks5h?):\/\/\S+$/i;

export function applySettings() {
  const downloadsDir = S._downloadsDir || '';
  document.getElementById('settOutputDir').value = S.settings.outputDir || downloadsDir;
  const chkOw = document.getElementById('chkAlwaysOverwrite');
  if (chkOw) chkOw.checked = !!S.settings.alwaysOverwrite;
  const chkUpdEl = document.getElementById('chkCheckUpdates');
  if (chkUpdEl) chkUpdEl.checked = S.settings.checkForUpdates !== false;
  const chkOpus = document.getElementById('chkPreferOpus');
  if (chkOpus) chkOpus.checked = !!S.settings.preferOpus;
  for (const [id, key] of FOLDER_SWITCHES) {
    const el = document.getElementById(id);
    if (el) el.checked = !!S.settings[key];
  }
  const chkMarks = document.getElementById('chkMarkDownloaded');
  if (chkMarks) chkMarks.checked = S.settings.markDownloaded !== false;
  const chkAwake = document.getElementById('chkKeepAwake');
  if (chkAwake) chkAwake.checked = S.settings.keepAwake !== false;
  const chkTray = document.getElementById('chkMinimizeToTray');
  if (chkTray) chkTray.checked = !!S.settings.minimizeToTray;
  sendTrayOptions();
  const chkPaste = document.getElementById('chkFetchOnPaste');
  if (chkPaste) chkPaste.checked = S.settings.fetchOnPaste !== false;
  const chkCache = document.getElementById('chkCacheBinPath');
  if (chkCache) chkCache.checked = !!S.settings.cacheBinPath;
  const chkNoCert = document.getElementById('chkNoCheckCertificate');
  if (chkNoCert) chkNoCert.checked = !!S.settings.noCheckCertificate;
  const proxyEl = document.getElementById('settProxy');
  if (proxyEl) {
    proxyEl.value = S.settings.proxy || '';
    proxyEl.removeAttribute('aria-invalid');
  }
  const themeEl = document.getElementById('settTheme');
  if (themeEl && S.settings.theme) themeEl.value = S.settings.theme;
  const mcEl = document.getElementById('settMaxConcurrent');
  if (mcEl) mcEl.value = String(S.settings.maxConcurrent || 1);
  const fragEl = document.getElementById('settFragments');
  if (fragEl) fragEl.value = String(S.settings.concurrentFragments || 1);
  const archEl = document.getElementById('chkDownloadArchive');
  if (archEl) archEl.checked = !!S.settings.downloadArchive;
  const browserEl = document.getElementById('settBrowserCookies');
  if (browserEl) browserEl.value = S.settings.cookiesFromBrowser || '';
  const ctRow = document.getElementById('customThemeRow');
  if (ctRow) ctRow.style.display = S.settings.theme === 'custom' ? '' : 'none';
  applyNotifySettings();
}

function applyNotifySettings() {
  const n = notifySettings(S.settings.notify);
  document.querySelectorAll('[data-notify]').forEach((el) => (el.checked = !!n[el.dataset.notify]));
  const done = document.getElementById('settNotifyDone');
  if (done) done.value = n.done;
  // The single settings only matter while notifications are on.
  document.querySelectorAll('[data-notify-row]').forEach((el) => (el.hidden = !n.enabled));
}

async function saveNotify(patch) {
  await saveSetting('notify', { ...notifySettings(S.settings.notify), ...patch });
  applyNotifySettings();
}

// The tray lives in the main process, which has no translations of its own.
export function sendTrayOptions() {
  window.api.setTrayOptions?.({
    enabled: !!S.settings.minimizeToTray,
    labels: { show: t('tray_show'), quit: t('tray_quit') },
  });
}

export async function saveSetting(key, val) {
  S.settings[key] = val;
  await window.api.saveSettings({ [key]: val });
}

export async function checkTools() {
  const res = await window.api.checkTools();

  const ytEl = document.getElementById('settYtdlpVer');
  const ffEl = document.getElementById('settFfmpegVer');

  if (res.ytdlpVersion) {
    ytEl.textContent = res.ytdlpVersion;
    ytEl.className = 'tool-badge ok';
  } else {
    ytEl.textContent = t('tool_not_found');
    ytEl.className = 'tool-badge err';
  }
  if (res.ffmpegVersion) {
    ffEl.textContent = res.ffmpegVersion;
    ffEl.className = 'tool-badge ok';
  } else {
    ffEl.textContent = t('tool_not_found');
    ffEl.className = 'tool-badge err';
  }

  updateCookieStatus(res.hasCookies, res.cookieSize);
}

let cookieState = { has: false, size: 0 };

// yt-dlp replaces its own file, which fails while a download uses it.
async function updateYtdlp() {
  const btn = document.getElementById('btnUpdateYtdlp');
  const status = document.getElementById('ytdlpUpdateStatus');
  if (S.activeDownloadIds.size) {
    status.textContent = t('ytdlp_busy');
    return;
  }
  btn.disabled = true;
  status.textContent = t('ytdlp_updating');
  const r = await window.api.updateYtdlp().catch((e) => ({ error: e.message }));
  btn.disabled = false;
  if (r.updated) status.textContent = t('ytdlp_updated').replace('{v}', r.version || '');
  else if (r.upToDate) status.textContent = t('ytdlp_up_to_date');
  else status.textContent = t('ytdlp_update_failed').replace('{e}', r.error || '');
  checkTools();
}

export function updateCookieStatus(has = cookieState.has, size = cookieState.size) {
  cookieState = { has, size };
  const ok = has && size > 100;
  const browser = S.settings.cookiesFromBrowser;
  const el = document.getElementById('settBrowserCookies');
  const browserName = browser && el ? el.selectedOptions[0]?.textContent || browser : '';
  document.getElementById('cookieDot').className = ok || browser ? 'cookie-dot ok' : 'cookie-dot';
  // Browser cookies win over the file, as in the yt-dlp call.
  document.getElementById('cookieStatusText').textContent = browser
    ? t('cookie_browser').replace('{browser}', browserName)
    : ok
      ? t('cookie_active').replace('{size}', formatBytes(size))
      : t('cookie_none');
  const delBtn = document.getElementById('btnDeleteCookie');
  if (delBtn) delBtn.style.display = ok ? '' : 'none';
}

export async function importCookieFile() {
  const r = await window.api.pickCookieFile();
  if (!r) return;
  if (r.success) {
    updateCookieStatus(true, r.size);
    notify('general', t('toast_cookie_imported'), 'success');
  } else {
    notify('errors', t('toast_cookie_import_failed'), 'error');
  }
}

export async function deleteCookies() {
  await window.api.deleteCookies();
  updateCookieStatus(false, 0);
  notify('general', t('toast_cookie_removed'), 'info');
}

let _updateChecking = false;
let _lastUpdateResult = null;

function _lockBtnWidth(btn) {
  if (!btn || btn.style.minWidth) return;
  const w = btn.getBoundingClientRect().width;
  if (w > 0) btn.style.minWidth = w + 'px';
}

function _resetDownloadUI() {
  const progressEl = document.getElementById('updateDlProgress');
  const barEl = document.getElementById('updateDlBar');
  const cancelBtn = document.getElementById('btnCancelUpdate');
  const installBtn = document.getElementById('btnInstallUpdate');
  if (barEl) barEl.style.width = '0%';
  if (progressEl) progressEl.style.display = 'none';
  if (cancelBtn) {
    cancelBtn.style.display = 'none';
    cancelBtn.disabled = false;
    cancelBtn.style.pointerEvents = '';
  }
  if (installBtn) {
    installBtn.disabled = false;
    installBtn.style.pointerEvents = '';
  }
}

export async function checkForUpdate(showIfNone = false) {
  if (_updateChecking) return;
  _updateChecking = true;

  const statusEl = document.getElementById('updateStatusText');
  const badge = document.getElementById('updateBadge');
  const checkBtn = document.getElementById('btnCheckUpdate');
  const installBtn = document.getElementById('btnInstallUpdate');

  if (checkBtn) {
    _lockBtnWidth(checkBtn);
    checkBtn.classList.add('checking');
  }
  if (statusEl) {
    statusEl.textContent = '';
    statusEl.className = 'update-status-text';
  }

  const result = await window.api.checkForUpdate().catch(() => ({ error: 'Network error' }));

  if (checkBtn) checkBtn.classList.remove('checking');
  _updateChecking = false;
  _lastUpdateResult = { result, showIfNone };

  if (!statusEl) return;

  if (result.error) {
    if (showIfNone) {
      statusEl.textContent = t('update_check_failed') + ': ' + result.error;
      statusEl.className = 'update-status-text error';
    }
    return;
  }

  if (result.hasUpdate) {
    statusEl.textContent = t('update_available').replace('{v}', result.latest);
    statusEl.className = 'update-status-text has-update';
    S._updateUrl = result.url;
    S._updateDownloadUrl = result.downloadUrl || null;
    S._updateLatest = result.latest;
    if (badge) badge.style.display = '';
    if (installBtn) {
      installBtn.style.minWidth = '';
      installBtn.textContent = result.downloadUrl
        ? t('btn_install_update') + ' v' + result.latest
        : t('btn_view_update') + ' v' + result.latest;
      installBtn.style.display = '';
      requestAnimationFrame(() => _lockBtnWidth(installBtn));
    }
  } else {
    if (showIfNone) {
      statusEl.textContent = t('update_up_to_date');
      statusEl.className = 'update-status-text up-to-date';
    } else {
      statusEl.textContent = '';
      statusEl.className = 'update-status-text';
    }
    if (badge) badge.style.display = 'none';
    if (installBtn) installBtn.style.display = 'none';
  }
}

function _retranslateUpdateStatus() {
  if (!_lastUpdateResult) return;
  const { result, showIfNone } = _lastUpdateResult;
  const statusEl = document.getElementById('updateStatusText');
  const installBtn = document.getElementById('btnInstallUpdate');
  if (!statusEl) return;

  if (result.error) {
    if (showIfNone) {
      statusEl.textContent = t('update_check_failed') + ': ' + result.error;
    }
    return;
  }

  if (result.hasUpdate) {
    statusEl.textContent = t('update_available').replace('{v}', result.latest);
    if (installBtn && installBtn.style.display !== 'none') {
      installBtn.textContent = result.downloadUrl
        ? t('btn_install_update') + ' v' + result.latest
        : t('btn_view_update') + ' v' + result.latest;
    }
  } else if (showIfNone) {
    statusEl.textContent = t('update_up_to_date');
  }
}

export async function installUpdate() {
  const btn = document.getElementById('btnInstallUpdate');
  const statusEl = document.getElementById('updateStatusText');
  if (!btn || btn.disabled) return;

  if (!S._updateDownloadUrl) {
    if (S._updateUrl) window.api.openExternal(S._updateUrl);
    return;
  }

  // JASD restarts to update; running downloads would stop halfway.
  if (S.activeDownloadIds.size) {
    if (statusEl) {
      statusEl.textContent = t('ytdlp_busy');
      statusEl.className = 'update-status-text error';
    }
    return;
  }

  _lockBtnWidth(btn);
  btn.disabled = true;
  btn.style.pointerEvents = 'none';
  if (statusEl) {
    statusEl.textContent = t('update_downloading');
    statusEl.className = 'update-status-text downloading';
  }

  const progressEl = document.getElementById('updateDlProgress');
  const barEl = document.getElementById('updateDlBar');
  const cancelBtn = document.getElementById('btnCancelUpdate');
  if (barEl) barEl.style.width = '0%';
  if (progressEl) progressEl.style.display = '';
  if (cancelBtn) cancelBtn.style.display = '';

  const result = await window.api.downloadAndInstallUpdate();

  _resetDownloadUI();

  if (result.cancelled) return;

  if (result.error) {
    if (statusEl) {
      const why = result.error === 'verify' ? t('update_err_verify') : result.error;
      statusEl.textContent = t('update_dl_failed') + ': ' + why;
      statusEl.className = 'update-status-text error';
    }
  } else {
    if (statusEl) {
      statusEl.textContent = t('update_installing');
      statusEl.className = 'update-status-text downloading';
    }
    if (btn) btn.style.display = 'none';
  }
}

export async function viewLog() {
  const modal = document.getElementById('logModal');
  const pre = document.getElementById('logContent');
  const loading = document.getElementById('logLoading');
  pre.textContent = '';
  pre.style.display = 'none';
  loading.style.display = 'flex';
  openDialog(modal);
  const content = await window.api.getLogContent();
  loading.style.display = 'none';
  pre.style.display = '';
  pre.textContent = content;
  pre.scrollTop = pre.scrollHeight;
}

export function setupSettingsListeners() {
  document.getElementById('btnSettFolder').onclick = async () => {
    const d = await window.api.pickFolder();
    if (d) {
      document.getElementById('settOutputDir').value = d;
      await saveSetting('outputDir', d);
    }
  };

  document.getElementById('settLang').addEventListener('change', async (e) => {
    S.lang = e.target.value;
    await saveSetting('lang', S.lang);
    const { applyLang } = await import('../lib/i18n.js');
    applyLang();
    _retranslateUpdateStatus();
    updateCookieStatus();
    checkTools();
    const { renderQueue } = await import('./queue.js');
    renderQueue();
  });

  document.getElementById('settTheme').addEventListener('change', async (e) => {
    S.theme = e.target.value;
    applyTheme(S.theme);
    await saveSetting('theme', S.theme);
    const ctRow = document.getElementById('customThemeRow');
    if (ctRow) ctRow.style.display = S.theme === 'custom' ? '' : 'none';
  });

  const chkOw = document.getElementById('chkAlwaysOverwrite');
  if (chkOw) {
    chkOw.addEventListener('change', async (e) => {
      await saveSetting('alwaysOverwrite', e.target.checked);
    });
  }

  for (const [id, key] of FOLDER_SWITCHES) {
    document
      .getElementById(id)
      ?.addEventListener('change', (e) => saveSetting(key, e.target.checked));
  }
  document.getElementById('chkMarkDownloaded')?.addEventListener('change', async (e) => {
    await saveSetting('markDownloaded', e.target.checked);
    document.dispatchEvent(new Event('jasd:list-marks'));
  });
  document.getElementById('chkKeepAwake')?.addEventListener('change', async (e) => {
    await saveSetting('keepAwake', e.target.checked);
    window.api.keepAwakeChanged();
  });
  document.getElementById('chkMinimizeToTray')?.addEventListener('change', async (e) => {
    await saveSetting('minimizeToTray', e.target.checked);
    sendTrayOptions();
  });
  document.addEventListener('jasd:lang', sendTrayOptions);

  document
    .getElementById('chkFetchOnPaste')
    ?.addEventListener('change', (e) => saveSetting('fetchOnPaste', e.target.checked));

  const chkOpus = document.getElementById('chkPreferOpus');
  if (chkOpus) {
    chkOpus.addEventListener('change', async (e) => {
      await saveSetting('preferOpus', e.target.checked);
    });
  }

  const chkCache = document.getElementById('chkCacheBinPath');
  if (chkCache) {
    chkCache.addEventListener('change', async (e) => {
      await saveSetting('cacheBinPath', e.target.checked);
      await window.api.setCacheBinPath(e.target.checked);
    });
  }

  const chkNoCert = document.getElementById('chkNoCheckCertificate');
  if (chkNoCert) {
    chkNoCert.addEventListener('change', async (e) => {
      await saveSetting('noCheckCertificate', e.target.checked);
    });
  }

  const proxyEl = document.getElementById('settProxy');
  if (proxyEl) {
    proxyEl.addEventListener('change', async (e) => {
      const val = e.target.value.trim();
      if (val && !PROXY_RE.test(val)) {
        e.target.setAttribute('aria-invalid', 'true');
        return;
      }
      e.target.removeAttribute('aria-invalid');
      e.target.value = val;
      await saveSetting('proxy', val);
    });
  }

  const mcEl = document.getElementById('settMaxConcurrent');
  if (mcEl) {
    mcEl.addEventListener('change', async (e) => {
      const val = Number(e.target.value) || 1;
      S.settings.maxConcurrent = val;
      await saveSetting('maxConcurrent', val);
      // A higher limit starts waiting downloads right away.
      const { processNextInQueue } = await import('./queue.js');
      processNextInQueue();
    });
  }

  document
    .querySelectorAll('[data-notify]')
    .forEach((el) =>
      el.addEventListener('change', () => saveNotify({ [el.dataset.notify]: el.checked }))
    );
  document
    .getElementById('settNotifyDone')
    ?.addEventListener('change', (e) => saveNotify({ done: e.target.value }));

  document.getElementById('settFragments')?.addEventListener('change', async (e) => {
    await saveSetting('concurrentFragments', Number(e.target.value) || 1);
  });
  document.getElementById('chkDownloadArchive')?.addEventListener('change', async (e) => {
    await saveSetting('downloadArchive', e.target.checked);
  });
  document.getElementById('settBrowserCookies')?.addEventListener('change', async (e) => {
    await saveSetting('cookiesFromBrowser', e.target.value);
    updateCookieStatus();
  });

  document.getElementById('btnEditCustomTheme')?.addEventListener('click', () => {
    openCustomThemeModal();
  });
  document.getElementById('btnCustomThemeCancel')?.addEventListener('click', () => {
    closeDialog(document.getElementById('customThemeModal'));
  });
  document.getElementById('btnCustomThemeSave')?.addEventListener('click', async () => {
    saveCustomTheme();
    closeDialog(document.getElementById('customThemeModal'));
    applyTheme('custom');
    await saveSetting('customTheme', S.settings.customTheme);
  });
  document.getElementById('btnCustomThemeReset')?.addEventListener('click', () => {
    buildCustomThemeGrid(null);
  });

  document.getElementById('btnUpdateYtdlp').onclick = updateYtdlp;
  document.getElementById('btnImportCookie').onclick = importCookieFile;
  document.getElementById('btnDeleteCookie').onclick = deleteCookies;

  document.getElementById('btnOpenLog').onclick = () => window.api.openLog();
  document.getElementById('btnViewLog').onclick = viewLog;
  document.getElementById('btnClearLog').onclick = () => {
    window.api.clearLog();
    notify('general', t('toast_log_cleared'), 'info');
  };

  const chkUpd = document.getElementById('chkCheckUpdates');
  if (chkUpd) {
    chkUpd.addEventListener('change', async (e) => {
      await saveSetting('checkForUpdates', e.target.checked);
    });
  }

  document.getElementById('btnCheckUpdate').onclick = () => checkForUpdate(true);
  document.getElementById('btnInstallUpdate').onclick = installUpdate;
  document.getElementById('btnCancelUpdate').onclick = async () => {
    const cancelBtn = document.getElementById('btnCancelUpdate');
    cancelBtn.disabled = true;
    cancelBtn.style.pointerEvents = 'none';
    await window.api.cancelUpdateDownload();
  };

  window.api.onInstallProgress((pct) => {
    const bar = document.getElementById('updateDlBar');
    if (bar) bar.style.width = pct + '%';
  });

  document.getElementById('btnRestoreDefaults').onclick = async () => {
    const DEFAULTS = {
      outputDir: S._downloadsDir || '',
      alwaysOverwrite: false,
      preferOpus: false,
      fetchOnPaste: true,
      keepAwake: true,
      minimizeToTray: false,
      markDownloaded: true,
      folderPerPlaylist: false,
      folderPerSection: false,
      noCheckCertificate: false,
      proxy: '',
      maxConcurrent: 1,
      concurrentFragments: 1,
      downloadArchive: false,
      cookiesFromBrowser: '',
      notify: NOTIFY_DEFAULTS,
      theme: 'dark',
      lang: 'auto',
      checkForUpdates: true,
    };
    S.settings = { ...S.settings, ...DEFAULTS };
    await window.api.saveSettings(DEFAULTS);
    window.api.keepAwakeChanged();
    applySettings();
    document.dispatchEvent(new Event('jasd:list-marks'));
    const { applyTheme } = await import('../lib/themes.js');
    applyTheme('dark');
    const { applyLang, detectSystemLang } = await import('../lib/i18n.js');
    S.lang = detectSystemLang();
    applyLang();
    notify('general', t('toast_settings_restored'), 'info');
  };
}

const CUSTOM_THEME_LABELS = {
  bg: 'Background',
  bg2: 'Surface',
  bg3: 'Surface Alt',
  bg4: 'Surface High',
  border: 'Border',
  text: 'Text',
  text2: 'Text Muted',
  accent: 'Accent',
  success: 'Success',
  danger: 'Danger',
  warn: 'Warning',
};

function openCustomThemeModal() {
  buildCustomThemeGrid(S.settings.customTheme || null);
  openDialog(document.getElementById('customThemeModal'));
}

function buildCustomThemeGrid(colors) {
  const defaults = THEMES.dark || {};
  const current = colors || defaults;
  const grid = document.getElementById('customThemeGrid');
  grid.innerHTML = '';
  Object.entries(CUSTOM_THEME_LABELS).forEach(([key, label]) => {
    const val = current[key] || defaults[key] || '#888888';
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-4 py-2';
    row.innerHTML = `
      <span class="text-sm font-medium">${label}</span>
      <div class="flex items-center gap-2">
        <span class="ct-hex text-muted-foreground font-mono text-xs">${val}</span>
        <input type="color" class="ct-pick border-input bg-input h-8 w-10 cursor-pointer rounded-md border p-1 shadow-sm" data-key="${key}" value="${val}"/>
      </div>`;
    const pick = row.querySelector('.ct-pick');
    const hex = row.querySelector('.ct-hex');
    pick.addEventListener('input', () => {
      hex.textContent = pick.value;
    });
    grid.appendChild(row);
  });
}

function saveCustomTheme() {
  const picks = document.querySelectorAll('#customThemeGrid .ct-pick');
  const result = {};
  picks.forEach((p) => {
    result[p.dataset.key] = p.value;
  });
  S.settings.customTheme = result;
}

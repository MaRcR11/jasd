'use strict';
/**
 * Records the demo video for the README.
 *
 *   npm run demo:video                → dist/demo.mp4
 *   DEMO_OUT=path/to/file.mp4 npm run demo:video
 *   DEMO_SCALE=1.5 npm run demo:video → smaller video (default 2)
 *
 * It starts JASD with a fresh profile in a temporary folder, plays a fixed scene with a drawn
 * cursor and real mouse and keyboard input, and pipes the window's frames into ffmpeg. The
 * downloads are real (short videos and three classical pieces), so it needs a network
 * connection, yt-dlp and ffmpeg on PATH. Everything it downloads is deleted at the end.
 *
 * The window must stay on screen while it records (about a minute).
 */

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.env.DEMO_OUT || path.join(ROOT, 'dist', 'demo.mp4'));
const SCALE = Number(process.env.DEMO_SCALE) || 2;
const FPS = 30;
const WIDTH = 1280;
const HEIGHT = 800;

const VIDEO_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const TRACKS = `### Classical ###
Erik Satie - Gymnopédie No. 1 (1888)
Claude Debussy - Clair de Lune (1905)
Johann Sebastian Bach - Cello Suite No. 1 Prelude (1720)
`;

app.commandLine.appendSwitch('force-device-scale-factor', String(SCALE));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jasd-demo-'));
const profile = path.join(work, 'profile');
const downloads = path.join(work, 'downloads');
const listFile = path.join(work, 'Favorites.txt');
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(downloads, { recursive: true });
fs.writeFileSync(listFile, TRACKS);
fs.writeFileSync(
  path.join(profile, 'settings.json'),
  JSON.stringify({
    lang: 'en',
    theme: 'dark',
    outputDir: downloads,
    trackListPath: listFile,
    checkForUpdates: false,
    maxConcurrent: 3,
    windowWidth: WIDTH,
    windowHeight: HEIGHT,
  })
);
app.setPath('userData', profile);
const { version } = require(path.join(ROOT, 'package.json'));
app.getVersion = () => version;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Recording ───

function startRecorder(wc) {
  let frame = null;
  let size = null;
  let ffmpeg = null;
  let written = 0;
  let t0 = 0;
  let timer = null;
  let closed = null;
  let pausedAt = 0;

  wc.beginFrameSubscription(false, (image) => {
    frame = image;
    if (!size) begin(image.getSize());
  });

  function begin({ width, height }) {
    size = { width: width - (width % 2), height: height - (height % 2) };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    ffmpeg = spawn(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'bgra',
        '-s',
        `${size.width}x${size.height}`,
        '-r',
        String(FPS),
        '-i',
        '-',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        OUT,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] }
    );
    closed = new Promise((r) => ffmpeg.on('close', r));
    t0 = Date.now();
    // Frames are written by the clock, so the video keeps real time even when the page does
    // not repaint.
    timer = setInterval(
      () => {
        if (pausedAt) return;
        const due = Math.floor(((Date.now() - t0) * FPS) / 1000);
        if (written >= due) return;
        const img = sameSize(frame) ? frame : frame.resize(size);
        const buf = img.toBitmap().subarray(0, size.width * size.height * 4);
        while (written < due) {
          ffmpeg.stdin.write(buf);
          written++;
        }
      },
      1000 / FPS / 2
    );
  }

  const sameSize = (img) => {
    const s = img.getSize();
    return s.width === size.width && s.height === size.height;
  };

  return {
    ready: async () => {
      while (!size) await wait(50);
    },
    // A jump cut: records keepMs of the wait, then leaves out the rest of it.
    cut: async (promise, keepMs) => {
      await Promise.race([promise, wait(keepMs)]);
      pausedAt = Date.now();
      const result = await promise;
      await wait(150);
      t0 += Date.now() - pausedAt;
      pausedAt = 0;
      return result;
    },
    stop: async () => {
      clearInterval(timer);
      wc.endFrameSubscription();
      if (!ffmpeg) return;
      ffmpeg.stdin.end();
      await closed;
    },
  };
}

// ─── Cursor and input ───

// A drawn cursor (screen captures leave the real one out) and the window buttons, which the
// system draws outside the page.
const STAGE_JS = `(() => {
  if (window.__demo) return;
  const c = document.createElement('div');
  c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L9.6 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '-5px', top: '-3px', zIndex: 2147483647, pointerEvents: 'none',
    transform: 'translate(${WIDTH / 2}px, ${HEIGHT / 2}px)', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.6))' });
  document.body.appendChild(c);
  const ctl = document.createElement('div');
  ctl.innerHTML = ['M0 5.5h10', 'M.5.5h9v9h-9z', 'M0 0l10 10M10 0L0 10'].map(d =>
    '<span style="width:46px;display:grid;place-items:center"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="#a8a8a8"><path d="' + d + '"/></svg></span>').join('');
  Object.assign(ctl.style, { position: 'fixed', top: '0', right: '0', height: '32px', display: 'flex', zIndex: 2147483646, pointerEvents: 'none' });
  document.body.appendChild(ctl);
  window.__demo = {
    move(x, y, ms) {
      c.style.transition = 'transform ' + ms + 'ms cubic-bezier(.45,0,.2,1)';
      c.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    },
    ripple(x, y) {
      const r = document.createElement('div');
      Object.assign(r.style, { position: 'fixed', left: x - 16 + 'px', top: y - 16 + 'px', width: '32px', height: '32px',
        borderRadius: '50%', background: 'rgba(255,255,255,.35)', zIndex: 2147483646, pointerEvents: 'none',
        transition: 'transform .45s ease-out, opacity .45s ease-out' });
      document.body.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.9)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 500);
    },
  };
})()`;

function stage(wc) {
  const js = (code) => wc.executeJavaScript(code);
  let pos = { x: WIDTH / 2, y: HEIGHT / 2 };

  const until = async (cond, ms = 60000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(cond).catch(() => false)) return true;
      await wait(200);
    }
    return false;
  };

  const point = (selector) =>
    js(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length);
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);

  const moveTo = async (selector, ms = 650) => {
    const p = typeof selector === 'string' ? await point(selector) : selector;
    if (!p) throw new Error(`Not found: ${selector}`);
    const dist = Math.hypot(p.x - pos.x, p.y - pos.y);
    const dur = Math.max(250, Math.min(ms, dist * 1.4));
    await js(`window.__demo.move(${p.x}, ${p.y}, ${dur})`);
    await wait(dur);
    wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    pos = p;
    return p;
  };

  const click = async (selector, pause = 350) => {
    const p = await moveTo(selector);
    await wait(120);
    await js(`window.__demo.ripple(${p.x}, ${p.y})`);
    wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await wait(60);
    wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await wait(pause);
  };

  const type = async (text, delay = 38) => {
    for (const ch of text) {
      wc.insertText(ch);
      await wait(delay + Math.random() * 30);
    }
  };

  const key = (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };

  const scroll = async (selector, to, ms) => {
    await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const from = el.scrollTop, target = ${to} === -1 ? el.scrollHeight : ${to};
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / ${ms});
        el.scrollTop = from + (target - from) * (k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })()`);
    await wait(ms + 100);
  };

  return { js, until, moveTo, click, type, key, scroll };
}

// ─── Scene ───

async function scene(s, rec) {
  const queueState = `import('./js/state.js').then(({ S }) => S.queue)`;

  await s.js(STAGE_JS);
  await wait(1200);

  // A single video, as audio.
  await s.click('#urlInput');
  await s.type(VIDEO_URL);
  await wait(300);
  await s.click('#btnFetch');
  await rec.cut(s.until(`document.getElementById('optionsPanel').style.display === ''`), 1200);
  await wait(1400);
  await s.click('#dlOptions [data-mode=audio]', 900);
  await s.click('#dlOptions [data-otab=options]', 1800);
  // Slow enough to show the progress, set where the scene does not look.
  await s.js(`(() => {
    const r = document.querySelector('#dlOptions [data-o=rateLimit]');
    r.value = '30K';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await s.click('#dlOptions [data-otab=media]', 600);
  await s.click('#btnDownload', 900);

  // A track list: select all and download.
  await s.click('.nav-item[data-view=lists]', 1200);
  await s.until(`document.querySelectorAll('#tlBody tr[data-id]').length > 0`, 10000);
  await wait(800);
  await s.click('#tlBody tr[data-id]', 400);
  s.key('a', ['control']);
  await wait(900);
  await s.click('#btnTlDownload', 800);

  // The queue: stages, pause and resume.
  await s.click('.nav-item[data-view=queue]', 2500);
  if (
    await s.until(
      `${queueState}.then(q => q.some(x => x.status === 'downloading' && x.percent > 5))`,
      20000
    )
  ) {
    await s.click('.qi-expand', 1500);
    await s.click('.qi-pause', 1800);
    await s.click('.qi-resume', 800);
  }
  await s.moveTo({ x: WIDTH - 360, y: HEIGHT - 160 }, 900);
  await rec.cut(
    s.until(
      `${queueState}.then(q => q.length && q.every(x => x.isPlaylistGroup || ['done', 'error'].includes(x.status)))`,
      120000
    ),
    12000
  );
  await wait(2500);

  // Settings, a quick look.
  // The real folder is in the temp folder of whoever records; show a neutral one.
  const hidePath = `document.getElementById('settOutputDir').value = 'C:\\\\Users\\\\you\\\\Music\\\\JASD'`;
  await s.js(hidePath);
  await s.click('.nav-item[data-view=settings]', 0);
  await s.js(hidePath);
  await wait(900);
  await s.moveTo({ x: WIDTH / 2 + 200, y: HEIGHT / 2 }, 600);
  await s.scroll('#view-settings > .overflow-y-auto', -1, 5500);
  await wait(800);
  await s.scroll('#view-settings > .overflow-y-auto', 0, 1500);

  await s.click('.nav-item[data-view=queue]', 2500);
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    win.setContentSize(WIDTH, HEIGHT);
    win.center();
    // One fetch before recording, so yt-dlp's first slow start is not in the video.
    await wc
      .executeJavaScript(`window.api.fetchInfo(${JSON.stringify(VIDEO_URL)}, {})`)
      .catch(() => {});
    let failed = null;
    const rec = startRecorder(wc);
    try {
      await wait(1500);
      wc.invalidate();
      await rec.ready();
      await scene(stage(wc), rec);
    } catch (e) {
      failed = e;
    }
    await rec.stop();
    if (failed) console.error('Demo failed:', failed.stack);
    else console.log(`Wrote ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
    process.exitCode = failed ? 1 : 0;
    app.quit();
  });
});

// The downloads go; the rest of the profile may still be held by Chromium and is left to the
// system's temp cleanup if it cannot be removed.
app.on('will-quit', () => {
  for (const p of [downloads, listFile, work]) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
    } catch {}
  }
});

process.chdir(ROOT);
require(path.join(ROOT, 'src/browser/index.js'));

'use strict';
/**
 * Records the demo video for the README.
 *
 *   npm run demo:video                → dist/demo.mp4
 *   DEMO_OUT=path/to/file.mp4 npm run demo:video
 *   DEMO_SCALE=1.5 npm run demo:video → smaller video (default 2, 2560×1600)
 *   DEMO_FPS=30 / DEMO_CRF=20         → frame rate (60) and quality (16, lower is better)
 *   DEMO_COOKIES=none | path          → cookies for YouTube (default: the installed JASD's)
 *
 * It starts JASD with a fresh profile in a temporary folder, plays a fixed scene with a drawn
 * cursor and real mouse and keyboard input, and records the window with the system's window
 * capture. The downloads are real (a short video and a track list), so it needs a network
 * connection, yt-dlp and ffmpeg on PATH. Everything it downloads is deleted at the end.
 *
 * YouTube asks many downloads in a row to sign in; the cookies of the installed JASD
 * (Settings, Cookies) prevent that. They are copied into the temporary profile and deleted
 * with it.
 *
 * The window must fit on the screen at the chosen scale and must not be minimized while it
 * records (a few minutes). Keep the mouse off it: the capture shows the real cursor too.
 */

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.env.DEMO_OUT || path.join(ROOT, 'dist', 'demo.mp4'));
const SCALE = Number(process.env.DEMO_SCALE) || 2;
const FPS = Number(process.env.DEMO_FPS) || 60;
const BITRATE = 50e6;
const CRF = Number(process.env.DEMO_CRF) || 16;
const WIDTH = 1280;
const HEIGHT = 800;

const VIDEO_URL = 'https://www.youtube.com/watch?v=ER8e9rO8XNg';
// The scene searches the list for this and downloads only the tracks that match.
const SEARCH = 'kalkbrenner';
const TRACKS = `### Electronic ###
Digitalism - Blitz
Error Error - Your Everlasting Breath (Paul Kalkbrenner Remix)
Paul Kalkbrenner - Schmökelung (2008)
Paul Kalkbrenner - The Grouch (2008)
Paul Kalkbrenner - Since 77 (2008)
Paul Kalkbrenner - Zeit
Paul Kalkbrenner - Böxig Leise (2008)

### Classics ###
Culture Beat - Mr. Vain (1993)
Torch - Wir waren mal Stars (2000)
Falco - Ganz Wien (1981)
The Notorious B.I.G. - Playa Hater (1997)
`;
const TRACK_COUNT = TRACKS.split('\n').filter((l) => l.includes(' - ')).length;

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
    // All matching tracks at once, so the queue finishes on screen.
    maxConcurrent: 6,
    windowWidth: WIDTH,
    windowHeight: HEIGHT,
  })
);
const cookies =
  process.env.DEMO_COOKIES === 'none'
    ? null
    : process.env.DEMO_COOKIES || path.join(app.getPath('appData'), 'JASD', 'cookies.txt');
if (cookies && fs.existsSync(cookies)) {
  fs.copyFileSync(cookies, path.join(profile, 'cookies.txt'));
  console.log(`Using cookies from ${cookies}`);
}
app.setPath('userData', profile);
const { version } = require(path.join(ROOT, 'package.json'));
app.getVersion = () => version;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Recording ───

const run = (args) =>
  new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

// The system's window capture (the one screen recorders use) at 60 frames, with the real
// window buttons, recorded by Chromium's hardware encoder. The page hands over the recorded
// chunks every second; a jump cut pauses the recorder.
function startRecorder(win) {
  const wc = win.webContents;
  let file = null;
  let fd = null;
  let poll = null;
  let draining = Promise.resolve();

  const drain = () =>
    (draining = draining.then(async () => {
      const b64 = await wc.executeJavaScript(`(async () => {
        const parts = window.__rec.chunks.splice(0);
        if (!parts.length) return '';
        const buf = new Uint8Array(await new Blob(parts).arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return btoa(s);
      })()`);
      if (b64) fs.writeSync(fd, Buffer.from(b64, 'base64'));
    }));

  return {
    start: async () => {
      const width = Math.round(WIDTH * SCALE);
      const height = Math.round(HEIGHT * SCALE);
      const mime = await wc.executeJavaScript(`(async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
          chromeMediaSource: 'desktop', chromeMediaSourceId: ${JSON.stringify(win.getMediaSourceId())},
          minWidth: ${width}, maxWidth: ${width}, minHeight: ${height}, maxHeight: ${height},
          minFrameRate: ${FPS}, maxFrameRate: ${FPS} } } });
        const mimeType = ['video/mp4;codecs=avc1.640034', 'video/webm;codecs=h264', 'video/webm;codecs=vp9']
          .find((t) => MediaRecorder.isTypeSupported(t));
        const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: ${BITRATE} });
        rec.chunks = [];
        rec.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
        window.__rec = rec;
        rec.start(500);
        return mimeType;
      })()`);
      file = path.join(work, mime.includes('mp4') ? 'capture.mp4' : 'capture.webm');
      fd = fs.openSync(file, 'w');
      poll = setInterval(drain, 1000);
    },
    // A jump cut: records keepMs of the wait, then leaves out the rest of it.
    cut: async (promise, keepMs) => {
      await Promise.race([promise, wait(keepMs)]);
      await wc.executeJavaScript('window.__rec.pause()');
      const result = await promise;
      await wait(400);
      await wc.executeJavaScript('window.__rec.resume()');
      return result;
    },
    stop: async () => {
      clearInterval(poll);
      if (!fd) return null;
      await wc.executeJavaScript(`new Promise((r) => {
        window.__rec.onstop = r;
        window.__rec.stop();
        window.__rec.stream.getTracks().forEach((t) => t.stop());
      })`);
      await drain();
      fs.closeSync(fd);
      return file;
    },
  };
}

// The capture has a varying frame rate and a high bitrate; this makes an even 60 frames with
// a slow preset and a low CRF, so text stays sharp at a small size.
async function encode(file) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await run([
    ...['-y', '-loglevel', 'error', '-i', file, '-vf', `fps=${FPS},format=yuv420p`],
    ...['-c:v', 'libx264', '-preset', 'slow', '-crf', String(CRF), '-tune', 'animation'],
    ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
    ...['-movflags', '+faststart', OUT],
  ]);
}

// ─── Cursor and input ───

// A drawn cursor that glides and shows clicks; the real one would jump.
const STAGE_JS = `(() => {
  if (window.__demo) return;
  const c = document.createElement('div');
  c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L9.6 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '-5px', top: '-3px', zIndex: 2147483647, pointerEvents: 'none',
    transform: 'translate(${WIDTH / 2}px, ${HEIGHT / 2}px)', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.6))' });
  document.body.appendChild(c);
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
    r.value = '700K';
    r.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await s.click('#dlOptions [data-otab=media]', 600);
  await s.click('#btnDownload', 900);

  // A track list: search it, select what matches and download only that.
  await s.click('.nav-item[data-view=lists]', 1200);
  await s.until(`document.querySelectorAll('#tlBody tr[data-id]').length > 0`, 10000);
  await wait(800);
  await s.click('#tlFilterBar [data-fb=search]', 300);
  await s.type(SEARCH, 70);
  await s.until(`document.querySelectorAll('#tlBody tr[data-id]').length < ${TRACK_COUNT}`, 5000);
  await wait(1200);
  await s.click('#tlBody tr[data-id]', 400);
  s.key('a', ['control']);
  await wait(1100);
  await s.click('#btnTlDownload', 800);

  // The queue: stages, pause and resume while the tracks are still loading.
  await s.click('.nav-item[data-view=queue]', 1200);
  await s.click('.qi-expand', 600);
  const midway = `${queueState}.then(q => q.some(x => x.parentId && x.status === 'downloading' && x.percent > 10 && x.percent < 60))`;
  if (await s.until(midway, 30000)) {
    await s.click('.qi-pause', 2000);
    await s.click('.qi-resume', 800);
  }
  await s.moveTo({ x: WIDTH - 360, y: HEIGHT - 160 }, 900);
  // The whole run is shown; only a very slow one is cut short.
  await rec.cut(
    s.until(
      `${queueState}.then(q => q.length && q.every(x => x.isPlaylistGroup || ['done', 'error'].includes(x.status)))`,
      240000
    ),
    50000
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
  await s.scroll('#view-settings > .overflow-y-auto', -1, 6000);
  await wait(2000);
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
    const rec = startRecorder(win);
    try {
      await wait(1500);
      await rec.start();
      await scene(stage(wc), rec);
    } catch (e) {
      failed = e;
    }
    const file = await rec.stop().catch((e) => ((failed = failed || e), null));
    if (!failed && file) {
      console.log('Encoding…');
      await encode(file).catch((e) => (failed = e));
    }
    if (failed) console.error('Demo failed:', failed.stack);
    else console.log(`Wrote ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
    process.exitCode = failed ? 1 : 0;
    app.quit();
  });
});

// The downloads and the cookies go; the rest of the profile may still be held by Chromium and
// is left to the system's temp cleanup if it cannot be removed.
app.on('will-quit', () => {
  for (const p of [downloads, listFile, path.join(profile, 'cookies.txt'), work]) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
    } catch {}
  }
});

process.chdir(ROOT);
require(path.join(ROOT, 'src/browser/index.js'));

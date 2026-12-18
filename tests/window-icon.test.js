import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const mainPath = fileURLToPath(new URL('../src/browser/index.js', import.meta.url));
const source = fs.readFileSync(mainPath, 'utf8');
const build = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).build;

async function startApp(platform, isPackaged) {
  const windows = [];
  const appEvents = {};
  const app = {
    isPackaged,
    getPath: () => 'test-profile',
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: () => true,
    on: (event, handler) => {
      appEvents[event] = handler;
    },
    whenReady: () => Promise.resolve(),
    getVersion: () => '0.6.0',
  };
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.setAppDetails = vi.fn();
      this.loadFile = vi.fn();
      this.on = vi.fn();
      this.webContents = { on: vi.fn() };
      windows.push(this);
    }
    static getAllWindows() {
      return [];
    }
  }
  const electron = {
    app,
    BrowserWindow,
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    Menu: { setApplicationMenu: vi.fn() },
  };
  const modules = {
    electron,
    path,
    './utils/logger': { init: vi.fn(), writeLog: vi.fn() },
    './utils/storage': { readJSON: () => ({}), writeJSON: vi.fn() },
    './ipc/data': { register: vi.fn() },
    './ipc/tools': { register: vi.fn() },
    './ipc/download': { register: vi.fn(), shutdown: vi.fn() },
    './ipc/tracklist': { register: vi.fn() },
    './tray': { setupTray: () => ({ show: vi.fn() }) },
  };
  const execPath = path.resolve('test install', isPackaged ? 'JASD.exe' : 'electron.exe');
  vm.runInNewContext(source, {
    require: (name) => {
      if (!(name in modules)) throw new Error(`Unexpected module: ${name}`);
      return modules[name];
    },
    __dirname: path.dirname(mainPath),
    process: { platform, execPath },
  });
  await Promise.resolve();
  return { app, appEvents, windows, execPath };
}

describe('Windows taskbar identity', () => {
  it('uses the installer app ID and packaged executable for pinned relaunches', async () => {
    const { app, windows, execPath } = await startApp('win32', true);
    const win = windows[0];
    expect(app.setAppUserModelId).toHaveBeenCalledWith(build.appId);
    expect(win.options.icon).toBe(path.resolve(path.dirname(mainPath), '../../assets/icon.ico'));
    expect(fs.existsSync(win.options.icon)).toBe(true);
    expect(win.setAppDetails).toHaveBeenCalledWith({
      appId: build.appId,
      appIconPath: execPath,
      appIconIndex: 0,
      relaunchCommand: `"${execPath}"`,
      relaunchDisplayName: build.productName,
    });
    expect(win.setAppDetails.mock.invocationCallOrder[0]).toBeLessThan(
      win.loadFile.mock.invocationCallOrder[0]
    );
  });

  it('isolates development runs and never pins electron.exe as the installed app', async () => {
    const { app, windows } = await startApp('win32', false);
    const win = windows[0];
    expect(app.setAppUserModelId).toHaveBeenCalledWith(`${build.appId}.dev`);
    expect(win.setAppDetails).toHaveBeenCalledWith({
      appId: `${build.appId}.dev`,
      appIconPath: win.options.icon,
      appIconIndex: 0,
    });
  });

  it('applies taskbar details again when recreating the window', async () => {
    const { appEvents, windows } = await startApp('win32', true);
    appEvents.activate();
    expect(windows).toHaveLength(2);
    expect(windows[1].setAppDetails).toHaveBeenCalledWith(
      windows[0].setAppDetails.mock.calls[0][0]
    );
  });

  it.each(['linux', 'darwin'])(
    'preserves the PNG icon and avoids Windows APIs on %s',
    async (platform) => {
      const { app, windows } = await startApp(platform, true);
      expect(windows[0].options.icon).toBe(
        path.resolve(path.dirname(mainPath), '../../assets/icon.png')
      );
      expect(app.setAppUserModelId).not.toHaveBeenCalled();
      expect(windows[0].setAppDetails).not.toHaveBeenCalled();
    }
  );
});

import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  compareVersions,
  pickAsset,
  INSTALLER_ARGS,
  isTrustedUrl,
} = require('../src/browser/utils/self-update.js');

const DIGEST = 'b587854167cfbb40cbbfcb22a32720069f89849a8429116214f23aad0f380f77';
const asset = (name, extra = {}) => ({
  name,
  size: 100,
  digest: `sha256:${DIGEST}`,
  browser_download_url: `https://github.com/MaRcR11/jasd/releases/download/v0.6.0/${name}`,
  ...extra,
});
const ASSETS = [
  asset('JASD-0.6.0-arm64.dmg'),
  asset('JASD-0.6.0.AppImage'),
  asset('JASD.Setup.0.6.0.exe'),
  asset('JASD.Setup.0.6.0.exe.blockmap'),
  asset('jasd_0.6.0_amd64.deb'),
];

describe('compareVersions', () => {
  it('compares numbers, not text', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('0.5.1', '0.5.2')).toBeLessThan(0);
  });
  it('ranks a release above its pre-releases', () => {
    expect(compareVersions('0.6.0', '0.6.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('0.6.0-beta.1', '0.5.9')).toBeGreaterThan(0);
  });
  it('never reports an update for a tag it cannot read', () => {
    expect(compareVersions('nightly', '0.5.1')).toBe(0);
  });
});

describe('pickAsset', () => {
  it('takes the Windows installer with its checksum', () => {
    expect(pickAsset(ASSETS, { platform: 'win32' })).toEqual({
      url: ASSETS[2].browser_download_url,
      name: 'JASD.Setup.0.6.0.exe',
      size: 100,
      sha256: DIGEST,
    });
  });
  it('takes the AppImage only when JASD runs as one', () => {
    expect(pickAsset(ASSETS, { platform: 'linux', appImage: '/home/u/JASD.AppImage' }).name).toBe(
      'JASD-0.6.0.AppImage'
    );
    expect(pickAsset(ASSETS, { platform: 'linux' })).toBeNull();
  });
  it('sends macOS to the release page', () => {
    expect(pickAsset(ASSETS, { platform: 'darwin' })).toBeNull();
  });
  it('works without a digest', () => {
    const a = pickAsset([asset('JASD.Setup.0.6.0.exe', { digest: null })], { platform: 'win32' });
    expect(a.sha256).toBeNull();
  });
});

describe('installer', () => {
  it('runs as an update so shortcuts and the folder stay as they are', () => {
    expect(INSTALLER_ARGS).toEqual(['/S', '--updated', '--force-run']);
  });
  it('follows GitHub downloads only', () => {
    expect(isTrustedUrl('https://github.com/MaRcR11/jasd/releases/download/v1/a.exe')).toBe(true);
    expect(isTrustedUrl('https://release-assets.githubusercontent.com/x')).toBe(true);
    expect(isTrustedUrl('http://github.com/a.exe')).toBe(false);
    expect(isTrustedUrl('https://evilgithub.com/a.exe')).toBe(false);
    expect(isTrustedUrl('https://github.com.evil.io/a.exe')).toBe(false);
  });
});

'use strict';

// Pieces of the in-app update that need no Electron, kept here so they can be tested.

function parseVersion(v) {
  const m = String(v || '')
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?/);
  if (!m) return null;
  return { nums: [+m[1], +m[2], +m[3]], pre: m[4] || '' };
}

// A version without a pre-release tag is newer than the same version with one.
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    const diff = pa.nums[i] - pb.nums[i];
    if (diff !== 0) return diff;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

// The release file this install can update itself from: the Windows installer, or on Linux
// the AppImage when JASD runs as one. macOS and .deb installs get the release page instead.
function pickAsset(assets, { platform, appImage }) {
  const list = (assets || []).filter((a) => a && a.name && a.browser_download_url);
  let asset = null;
  if (platform === 'win32') {
    const exes = list.filter((a) => /\.exe$/i.test(a.name));
    asset = exes.find((a) => /setup/i.test(a.name)) || exes[0] || null;
  } else if (platform === 'linux' && appImage) {
    asset = list.find((a) => /\.AppImage$/i.test(a.name)) || null;
  }
  if (!asset) return null;
  const sha256 = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || '');
  return {
    url: asset.browser_download_url,
    name: asset.name,
    size: asset.size || 0,
    sha256: sha256 ? sha256[1].toLowerCase() : null,
  };
}

// --updated makes the installer treat this as an update: it keeps the install folder, leaves
// the shortcuts where the user put them (and does not bring back deleted ones) and keeps the
// settings. --force-run starts JASD again once it is done.
const INSTALLER_ARGS = ['/S', '--updated', '--force-run'];

// Only plain https downloads from GitHub are followed.
function isTrustedUrl(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

module.exports = { compareVersions, parseVersion, pickAsset, INSTALLER_ARGS, isTrustedUrl };

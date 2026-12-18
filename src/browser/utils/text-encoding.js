'use strict';

// Reads text files the way playlist exports come: UTF-8 (with or without a byte
// order mark), UTF-16 LE/BE (Apple Music "export as text"), else Latin-1.
// encodeText writes them back in the same encoding, with the same mark.

function looksUtf16le(buf) {
  // Mostly ASCII text in UTF-16 LE has a zero in every second byte.
  const n = Math.min(buf.length, 4096) & ~1;
  if (n < 4) return false;
  let zeros = 0;
  for (let i = 1; i < n; i += 2) if (buf[i] === 0) zeros++;
  return zeros / (n / 2) > 0.6;
}

function decodeText(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.toString('utf8', 3), encoding: 'utf8', bom: true };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: buf.toString('utf16le', 2), encoding: 'utf16le', bom: true };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const le = Buffer.from(buf.subarray(2));
    le.swap16();
    return { text: le.toString('utf16le'), encoding: 'utf16be', bom: true };
  }
  if (looksUtf16le(buf)) return { text: buf.toString('utf16le'), encoding: 'utf16le', bom: false };
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(buf),
      encoding: 'utf8',
      bom: false,
    };
  } catch {
    return { text: buf.toString('latin1'), encoding: 'latin1', bom: false };
  }
}

function encodeText(text, encoding = 'utf8', bom = false) {
  if (encoding === 'utf16le' || encoding === 'utf16be') {
    const body = Buffer.from(text, 'utf16le');
    const buf = bom ? Buffer.concat([Buffer.from([0xff, 0xfe]), body]) : body;
    if (encoding === 'utf16be') buf.swap16();
    return buf;
  }
  if (encoding === 'latin1') return Buffer.from(text, 'latin1');
  const body = Buffer.from(text, 'utf8');
  return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

module.exports = { decodeText, encodeText };

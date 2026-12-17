import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { isValidProxy, redactProxy } = require('../src/browser/utils/proxy.js');

describe('isValidProxy', () => {
  it('accepts http, https and socks proxies', () => {
    for (const p of [
      'http://127.0.0.1:8080',
      'https://proxy.example.com:443',
      'socks4://127.0.0.1:1080',
      'socks5://user:pass@127.0.0.1:1080',
      'socks5h://127.0.0.1:9050',
    ])
      expect(isValidProxy(p)).toBe(true);
  });

  it('rejects empty, unknown schemes and non-strings', () => {
    for (const p of ['', 'ftp://host:21', '127.0.0.1:8080', 'http://', null, undefined, 42])
      expect(isValidProxy(p)).toBe(false);
  });
});

describe('redactProxy', () => {
  it('hides credentials', () =>
    expect(redactProxy('socks5://user:secret@10.0.0.1:1080')).toBe('socks5://***@10.0.0.1:1080'));
  it('keeps proxies without credentials as they are', () =>
    expect(redactProxy('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080'));
  it('leaves other arguments untouched', () =>
    expect(redactProxy('--no-check-certificate')).toBe('--no-check-certificate'));
});

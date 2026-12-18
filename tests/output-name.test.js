import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { outputKey, findOutput, existingNames } = require('../src/browser/utils/output-name.js');

describe('outputKey', () => {
  it('folds the characters yt-dlp and JASD replace', () => {
    expect(outputKey('AC／DC： Back in Black ｜ Live?')).toBe(
      outputKey('AC_DC_ Back in Black _ Live_')
    );
    expect(outputKey('a\u29f8b')).toBe('a_b');
    expect(outputKey('Song.  ')).toBe('song');
  });
});

describe('findOutput', () => {
  const files = [
    'Paul Kalkbrenner - Schmökelung.mp3',
    'Paul Kalkbrenner - Since 77.part',
    '.jasd-tmp-1',
    'Falco - Ganz Wien.m4a',
  ];

  it('needs the whole name, not just its start', () => {
    expect(findOutput(files, 'Paul Kalkbrenner - Since 77', 'mp3')).toBe(null);
    expect(findOutput(files, 'paul kalkbrenner - schmökelung', 'mp3')).toBe(
      'Paul Kalkbrenner - Schmökelung.mp3'
    );
  });

  it('needs the same format', () => {
    expect(findOutput(files, 'Falco - Ganz Wien', 'mp3')).toBe(null);
    expect(findOutput(files, 'Falco - Ganz Wien', 'M4A')).toBe('Falco - Ganz Wien.m4a');
  });
});

describe('existingNames', () => {
  it('finds names with a media file in any format', () => {
    const files = ['A - One.mp3', 'B - Two.flac', 'C - Three.part', 'notes.txt'];
    expect(existingNames(files, ['B - Two', 'C - Three', 'A - One', 'notes'])).toEqual([0, 2]);
  });
});

import { describe, it, expect } from 'vitest';
import { hexToHslTriplet } from '../src/js/lib/themes.js';

describe('hexToHslTriplet', () => {
  it('converts the primary blue', () => expect(hexToHslTriplet('#0070f0')).toBe('212 100% 47.1%'));
  it('converts greys without hue', () => expect(hexToHslTriplet('#0a0a0a')).toBe('0 0% 3.9%'));
  it('converts white', () => expect(hexToHslTriplet('#ffffff')).toBe('0 0% 100%'));
  it('accepts values without #', () => expect(hexToHslTriplet('d34545')).toBe('0 61.7% 54.9%'));
  it('rejects invalid input', () => {
    expect(hexToHslTriplet('#fff')).toBeNull();
    expect(hexToHslTriplet('')).toBeNull();
    expect(hexToHslTriplet(undefined)).toBeNull();
  });
});

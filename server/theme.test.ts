import { describe, expect, it } from 'vitest';
import { resolveTheme } from '../shared/theme.js';

describe('resolveTheme', () => {
  it('selects the classic theme only when explicitly configured', () => {
    expect(resolveTheme('classic')).toBe('classic');
  });

  it('defaults to the Christmas theme for missing or unrecognised values', () => {
    expect(resolveTheme('christmas')).toBe('christmas');
    expect(resolveTheme(undefined)).toBe('christmas');
    expect(resolveTheme('other')).toBe('christmas');
  });
});

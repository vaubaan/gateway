import { describe, expect, it } from 'vitest';

import { imagePrefixesOf } from '../../src/identifiers.js';
import { flyAccountSettings } from '../../src/settings.js';

const setting = flyAccountSettings.find((s) => s.name === 'image_prefixes');
if (!setting?.pattern || setting.default === undefined) {
  throw new Error('the image_prefixes setting declares a pattern and a default');
}
const { pattern, default: fallback } = setting;

/** The host's check on save (`readAccountSettings`): the trimmed value against the pattern. */
const hostAccepts = (value: string): boolean => new RegExp(pattern).test(value.trim());

/** The browser's check: an input's `pattern` is compiled as `^(?:…)$` with the `v` flag. */
const browserAccepts = (value: string): boolean => new RegExp(`^(?:${pattern})$`, 'v').test(value);

describe('the image_prefixes setting', () => {
  it('accepts its own default, written with a space after each comma', () => {
    expect(hostAccepts(fallback)).toBe(true);
    expect(browserAccepts(fallback)).toBe(true);
  });

  it('accepts a list with spaces around the commas, and reads both prefixes from it', () => {
    const typed = 'ghcr.io/vaubaan/gateway, registry.fly.io/vbn-images';
    expect(hostAccepts(typed)).toBe(true);
    expect(browserAccepts(typed)).toBe(true);
    expect(imagePrefixesOf(typed)).toEqual([
      'ghcr.io/vaubaan/gateway',
      'registry.fly.io/vbn-images',
    ]);
  });

  it('refuses a space inside a prefix and an empty entry, in the host and the browser alike', () => {
    for (const value of [
      'ghcr.io/vaubaan gateway',
      'ghcr.io/vaubaan/gateway,',
      ',registry.fly.io/',
    ]) {
      expect(hostAccepts(value)).toBe(false);
      expect(browserAccepts(value)).toBe(false);
    }
  });
});

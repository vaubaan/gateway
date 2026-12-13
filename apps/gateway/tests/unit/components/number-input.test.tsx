/**
 * A number typed as a person writes it (`NumberInput`): a plain text box with no arrows, that
 * reads a whole number within its bounds and says what it expects otherwise.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { expectedNumber, NumberInput, wholeNumberOf } from '@/components/ui';

describe('a number field of the app', () => {
  it('is a plain text box: no up and down arrows, no step, a numeric keyboard on a phone', () => {
    const html = renderToStaticMarkup(<NumberInput aria-label="Quota" min={1} value={20} />);
    expect(html).toContain('type="text"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('value="20"');
    expect(html).not.toMatch(/type="number"|step=|\smin=|\smax=/);
  });

  it('may be empty, and is not marked invalid before the person leaves it', () => {
    const html = renderToStaticMarkup(<NumberInput aria-label="Quota" min={1} value={null} />);
    expect(html).toContain('value=""');
    expect(html).not.toContain('aria-invalid=');
  });

  it('reads 20, 100 and 1000 as typed, and nothing else as a number', () => {
    expect(wholeNumberOf('20', 1)).toBe(20);
    expect(wholeNumberOf(' 100 ', 1)).toBe(100);
    expect(wholeNumberOf('1000', 1)).toBe(1000);
    expect(wholeNumberOf('', 1)).toBeNull();
    expect(wholeNumberOf('2O', 1)).toBeNull();
    expect(wholeNumberOf('1.5', 1)).toBeNull();
    expect(wholeNumberOf('-3')).toBeNull();
  });

  it('keeps to its bounds, and says them when the value is outside', () => {
    expect(wholeNumberOf('0', 1)).toBeNull();
    expect(wholeNumberOf('721', 1, 720)).toBeNull();
    expect(wholeNumberOf('720', 1, 720)).toBe(720);
    expect(expectedNumber(1, 720)).toBe('A whole number from 1 to 720');
    expect(expectedNumber(1)).toBe('A whole number, 1 or more');
  });

  it('is the only number field of the app: no page draws a native number input', () => {
    const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
    let found: string;
    try {
      found = execFileSync(
        'git',
        ['grep', '-l', '-E', 'type=("|\\{.)number', '--', 'apps/gateway/src'],
        {
          cwd: repo,
          encoding: 'utf8',
        },
      );
    } catch {
      found = ''; // git grep exits 1 when nothing matches.
    }
    expect(found.trim()).toBe('');
  });
});

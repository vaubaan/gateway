/**
 * The style sheet Tailwind generates from the interface's classes is valid CSS.
 *
 * Tailwind writes an arbitrary variant as a selector without checking it: an
 * element name written after the `&` is glued to the class into an invalid
 * selector, an empty `:not()` is invalid too. `next dev` parses the generated
 * sheet strictly and fails the whole page on such a rule ("Invalid
 * empty selector"); `next build` recovers by dropping the rule, so the style
 * silently never ships. This compiles `globals.css` the way the app does
 * (Tailwind over the app's own sources) and parses it with Lightning CSS
 * without error recovery, the way dev does, so a bad variant fails here first.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwind from '@tailwindcss/postcss';
import { transform } from 'lightningcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const GLOBALS = resolve(APP, 'src/app/globals.css');

describe('the generated style sheet', () => {
  it('parses without error recovery, as next dev reads it', async () => {
    const { css } = await postcss([tailwind({ base: APP })]).process(
      readFileSync(GLOBALS, 'utf8'),
      {
        from: GLOBALS,
      },
    );
    let error: string | undefined;
    try {
      transform({ filename: 'globals.css', code: Buffer.from(css), errorRecovery: false });
    } catch (caught) {
      const { message, loc } = caught as { message: string; loc?: { line: number } };
      const line = loc ? css.split('\n')[loc.line - 1]?.trim() : undefined;
      error = `${message}${line ? ` in: ${line}` : ''}`;
    }
    expect(error).toBeUndefined();
  }, 60_000);
});

/**
 * The app wears the Trace brand of the site: the same symbol, the same icons
 * (ADR design-system-on-shadcn-shared-by-the-app-and-the-site; intent
 * recognise-vaubaan-at-a-glance). The site's sources are the reference.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TOKENS } from '@vaubaan/design-tokens';
import { describe, expect, it } from 'vitest';

import { TRACE } from '@/lib/brand';
import { PRODUCT } from '@/lib/vocabulary';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '../../..');
const SITE = resolve(HERE, '../../../../website');

/** Width and height read from a PNG's header. */
function pngSize(path: string): [number, number] {
  const bytes = readFileSync(path);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

describe('the Trace brand in the app', () => {
  it('draws the symbol of the site', () => {
    const lockup = readFileSync(resolve(SITE, 'src/components/Lockup.tsx'), 'utf8');
    expect(lockup).toContain(`'${TRACE}'`);
    expect(Object.keys(PRODUCT)).toEqual(['name']);
  });

  it('paints the demo sign-in page in the shared palette only', () => {
    const page = readFileSync(resolve(APP, 'tests/demo/demo-idp.ts'), 'utf8');
    const palette = new Set(TOKENS.flatMap((token) => [token.light, token.dark]));
    const colours = page.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    expect(colours.length).toBeGreaterThan(5);
    expect(colours.filter((colour) => !palette.has(colour.toLowerCase()))).toEqual([]);
    expect(page).not.toMatch(/rgba?\(/);
  });

  it('serves the icons of the site', () => {
    for (const name of ['icon.svg', 'apple-icon.png']) {
      expect(readFileSync(resolve(APP, 'src/app', name))).toEqual(
        readFileSync(resolve(SITE, 'src/app', name)),
      );
    }
  });

  it('fills about three quarters of every square tile with the V', () => {
    // [source, side of the tile]: the touch icon, the install and notification icon, and
    // the desktop app's rounded tile (824 of its 1024 canvas, Apple's grid).
    const tiles: [string, number][] = [
      [resolve(SITE, 'brand/apple-touch-icon.svg'), 180],
      [resolve(APP, 'public/logo-vaubaan.svg'), 512],
      [resolve(APP, '../desktop/icon.svg'), 824],
    ];
    for (const [path, side] of tiles) {
      const svg = readFileSync(path, 'utf8');
      expect(svg).toContain(`d="${TRACE}"`);
      // The V spans 60 units of its 64-unit grid.
      const scale = Number(svg.match(/scale\(([\d.]+)\)/)?.[1]);
      expect((60 * scale) / side).toBeCloseTo(0.75, 2);
    }
  });

  it('renders each tile at its size', () => {
    expect(pngSize(resolve(APP, 'public/logo-vaubaan.png'))).toEqual([512, 512]);
    expect(pngSize(resolve(APP, 'src/app/apple-icon.png'))).toEqual([180, 180]);
  });
});

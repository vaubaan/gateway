/**
 * Structural test (ADR service-icons-declared-by-the-plugin): every plugin the image ships declares its
 * icon — the `d` of one SVG path on a 24×24 grid — and the brand colour it is
 * drawn in, so no service of this repository falls back to two letters on a
 * hue or to the plain ink, and the interface never keeps a list of service
 * icons or colours of its own.
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`), not
 * from a list kept here. `definePlugin` already refuses an icon that is not
 * path data; this holds the shipped plugins to *having* one, and to one that
 * fits the grid the mark is drawn on.
 */
import { HEX_COLOUR_PATTERN, SVG_PATH_DATA_PATTERN } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const GRID = 24;
/** Every number of the path data, as written (`1.5`, `-.25`, `1e-3`). */
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi;

describe('every shipped plugin declares the icon the interface shows it by', () => {
  it('the image ships plugins at all', () => {
    expect(REPOSITORY_PLUGINS.length).toBeGreaterThan(0);
  });

  it('declares an icon: the path data of one SVG path', () => {
    const offenders = REPOSITORY_PLUGINS.filter(
      (plugin) => typeof plugin.icon !== 'string' || !SVG_PATH_DATA_PATTERN.test(plugin.icon),
    ).map((plugin) => `${plugin.id}: ${plugin.icon ?? 'no icon'}`);
    expect(offenders, 'plugins without the path data of one SVG path').toEqual([]);
  });

  it('declares the brand colour it is drawn in: one #RRGGBB', () => {
    const offenders = REPOSITORY_PLUGINS.filter(
      (plugin) =>
        typeof plugin.iconColor !== 'string' || !HEX_COLOUR_PATTERN.test(plugin.iconColor),
    ).map((plugin) => `${plugin.id}: ${plugin.iconColor ?? 'no iconColor'}`);
    expect(offenders, 'plugins without one #RRGGBB brand colour').toEqual([]);
  });

  it('draws it on the 24-unit grid: no coordinate far outside it', () => {
    // Arc flags and relative moves are numbers too; a glyph drawn on a 24×24
    // grid has none beyond about twice the grid, a glyph drawn for another
    // grid (a 512×512 export) has many.
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) => {
      const numbers = (plugin.icon ?? '').match(NUMBER) ?? [];
      const outside = numbers.map(Number).filter((n) => Math.abs(n) > GRID * 2);
      if (numbers.length <= 2) return [`${plugin.id}: ${numbers.length} numbers`];
      return outside.length > 0 ? [`${plugin.id}: ${outside.join(' ')}`] : [];
    });
    expect(offenders, 'icons drawn off the 24-unit grid').toEqual([]);
  });
});

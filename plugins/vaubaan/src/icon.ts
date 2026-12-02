/**
 * The mark of the service, as the web interface draws it: the `d` of one SVG
 * path on a 24×24 grid, filled with the colour declared below, on a neutral
 * fill beside the service's name (ADR service-icons-declared-by-the-plugin).
 *
 * The Trace V of the brand (`apps/gateway/src/lib/brand.ts`, 64-unit grid), scaled
 * to span the whole 24-unit grid, so that it fills its tile as the app's icons do.
 */
export const VAUBAAN_ICON =
  'M0 5.98 L3.6 5.98 L3.6 8.87 L12 21.22 L20.4 8.87 L20.4 5.98 L24 5.98 L24 2.78 L17.2 2.78 L17.2 7.89 L12 15.53 L6.8 7.89 L6.8 2.78 L0 2.78Z';

/**
 * The colour the mark is drawn in (`#RRGGBB`): the ink of the brand. A
 * near-black colour is drawn in the ink of the dark theme, so the mark stays
 * visible there.
 */
export const VAUBAAN_ICON_COLOR = '#1B2128';

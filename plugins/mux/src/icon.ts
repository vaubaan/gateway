/**
 * The mark of the service, as the web interface draws it: the `d` of one SVG
 * path on a 24×24 grid, filled with the colour declared below, on a neutral
 * fill beside the service's name (ADR service-icons-declared-by-the-plugin).
 *
 * Simple Icons has no `mux` mark (checked 2026-12-01, simple-icons 13.21.0):
 * drawn by hand for this plugin, a play triangle in a rounded frame, not
 * Mux's logo.
 */
export const MUX_ICON =
  'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm4 5v8l7-4z';

/** The colour the mark is drawn in (`#RRGGBB`): a pink close to Mux's. */
export const MUX_ICON_COLOR = '#FA50B5';

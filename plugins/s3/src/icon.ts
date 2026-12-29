/**
 * The mark of the service, as the web interface draws it: the `d` of one SVG path on a 24×24
 * grid, filled with the colour declared below (ADR service-icons-declared-by-the-plugin).
 *
 * A bucket, drawn for this plugin: the service is any S3-compatible store, so no vendor's
 * mark. The inner band is drawn in the opposite direction, so the default fill rule leaves it
 * open.
 */
export const S3_ICON =
  'M3 5c0-1.7 4-3 9-3s9 1.3 9 3l-2 15c0 1.1-3.1 2-7 2s-7-.9-7-2zm2.3.2C6 6 8.6 6.8 12 6.8S18 6 18.7 5.2C18 4.4 15.4 3.6 12 3.6S6 4.4 5.3 5.2z';

/** The colour the mark is drawn in (`#RRGGBB`): a neutral storage blue, no vendor's. */
export const S3_ICON_COLOR = '#3B6EA5';

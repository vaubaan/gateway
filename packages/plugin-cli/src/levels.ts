/**
 * The `--levels` option of `vaubaan-plugin port-actions` (port-actions.ts): which SDK 6
 * resource type each SDK 5 level maps to. Apart, so that parsing the command line never
 * loads the SDK.
 */

/** `<level>=<type>,…` as a map; `null` when an item is not of that shape. */
export function parseLevels(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const item of text.split(',')) {
    const match = /^\s*([\w-]+)\s*=\s*([a-z][a-z0-9-]*)\s*$/.exec(item);
    if (match === null) return null;
    out[match[1] as string] = match[2] as string;
  }
  return out;
}

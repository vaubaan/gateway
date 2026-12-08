/**
 * A call's arguments, as the person answering an approval request sees them.
 *
 * Secret arguments. A plugin names, per tool, the arguments whose values are
 * secrets (`ServicePlugin.secretArguments` : `fly__set_secrets` → `values`).
 * The approval view shows the call's arguments in clear while the request is
 * open; for those arguments it shows, instead of each string value, a short
 * fingerprint — enough to tell two values apart and to compare with the
 * digest the service lists, never enough to read the value. The keys of an
 * object (the secret names) stay.
 *
 * Long values. Any string, at any depth, over `LONG_VALUE_CHARACTERS` (a whole
 * file as base64, `github__upload_release_asset`) is cut for display: its size,
 * the start of its SHA-256 and its first characters. Not a secret, only too
 * long to read; secrets are masked first, so a secret is never cut.
 *
 * The sealed arguments, their fingerprint and the call that may be replayed
 * are unchanged: this is display only. Pure.
 *
 * Handbook: docs/handbook/requests.md, Invariants.
 */
import { createHash } from 'node:crypto';

import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import { splitToolName } from '@vaubaan/shared';

import { formatBytes } from '../../lib/vocabulary';

/** Hex characters of the SHA-256 shown. */
const FINGERPRINT_HEX = 12;

/** A string longer than this many characters is cut on the approval page. */
export const LONG_VALUE_CHARACTERS = 4096;

/** Characters of a cut value shown after its size and fingerprint. */
export const LONG_VALUE_PREFIX = 200;

function fingerprintOf(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, FINGERPRINT_HEX);
}

/** What replaces one secret string. */
export function maskedValue(value: string): string {
  return `[secret · sha256:${fingerprintOf(value)}]`;
}

/**
 * What replaces one long string: `[1.4 MB, sha256:<12 hex>] <first 200 characters>…`.
 * The size is the value's, in UTF-8 bytes.
 */
export function cutValue(value: string): string {
  let prefix = value.slice(0, LONG_VALUE_PREFIX);
  // Never end on half a surrogate pair.
  if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
  const size = formatBytes(Buffer.byteLength(value, 'utf8'));
  return `[${size}, sha256:${fingerprintOf(value)}] ${prefix}…`;
}

/** Every string inside `value` replaced by `replace`; keys, numbers, booleans and null kept. */
function mapStrings(value: unknown, replace: (text: string) => string): unknown {
  if (typeof value === 'string') return replace(value);
  if (Array.isArray(value)) return value.map((inner) => mapStrings(inner, replace));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, mapStrings(inner, replace)]),
    );
  }
  return value;
}

/** The arguments of `tool` with the plugin's secret arguments masked. */
export function maskSecretArguments(
  registry: Pick<PluginRegistry, 'get'>,
  tool: string,
  args: unknown,
): unknown {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return args;
  const split = splitToolName(tool);
  const names = split ? registry.get(split.serviceId)?.plugin.secretArguments?.[tool] : undefined;
  if (!names || names.length === 0) return args;
  const secret = new Set(names);
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      secret.has(key) ? mapStrings(value, maskedValue) : value,
    ]),
  );
}

/** `args` with every string over `LONG_VALUE_CHARACTERS`, at any depth, cut. */
export function cutLongValues(args: unknown): unknown {
  return mapStrings(args, (text) => (text.length > LONG_VALUE_CHARACTERS ? cutValue(text) : text));
}

/** The arguments of `tool` as the approval page shows them: secrets masked, then long values cut. */
export function shownArguments(
  registry: Pick<PluginRegistry, 'get'>,
  tool: string,
  args: unknown,
): unknown {
  return cutLongValues(maskSecretArguments(registry, tool, args));
}

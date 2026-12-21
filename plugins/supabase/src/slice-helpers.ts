/**
 * The slice builders the `supabase` classifier shares with its SQL slicing
 * (`classify.ts`, `sql-slices.ts`). Pure.
 */
import { identSegment, type Slice, type SliceSegment } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export function n(value: string): SliceSegment {
  return { kind: 'name', value };
}
/**
 * An identifier segment. Bucket ids, object paths, secret names and e-mail addresses
 * may hold characters the slice grammar has no place for (`@`, `+`, `:`) : such a value
 * is emitted as `ANY_IDENT` (`identSegment`), so the slice the audit stores reads back
 * as itself.
 */
export function i(value: string): SliceSegment {
  return identSegment(value);
}

/**
 * The marker of an identifier the risk does not depend on (the schema and
 * table a migration writes, the buckets a listing reads) : a literal, like
 * `bulk`, that the catalog's `[*]` matches and no specific pattern does. Not
 * the SDK's `ANY_IDENT` : an executed `[*]` stands for every instance, so
 * `schema[*]` would meet `schema[managed]` and price every query as a read
 * of the managed schemas.
 */
export const UNNAMED = i('any');
export function slice(path: readonly SliceSegment[], action: 'R' | 'W'): Slice {
  return { service: SERVICE_ID, path: [...path], action };
}
export function project(ref: string): SliceSegment[] {
  return [n('project'), i(ref)];
}

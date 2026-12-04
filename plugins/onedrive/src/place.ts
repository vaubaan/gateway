/**
 * The proof that an item is under the folder a call's resource is.
 *
 * ADR      : docs/decisions/drive-folder-is-a-resource-proven-by-its-parents.md ;
 *            docs/spec/gateway-risk-model.md §7.3.
 * Handbook : docs/handbook/services/onedrive.md ("Folders").
 *
 * An item id says nothing of where the item lives. Before anything is sent or
 * returned, `execute` walks `parentReference.id`, one `GET /me/drive/items/{id}`
 * per level, until it meets the folder. Refused (`false`): an item Graph does
 * not find (404), a chain that ends (the top of the drive has no parent id),
 * an item of another drive (`remoteItem`: shared with the person, or added to
 * their OneDrive), an id met twice, or more than `MAX_FOLDER_DEPTH` levels.
 * Graph's ids are compared without their case.
 *
 * Memo within one call (siblings share their parents), nothing across calls:
 * an item can be moved out of the folder at any moment.
 */

import { isRecord, isUpstreamHttpError, type Guard } from '@vaubaan/plugin-sdk';

import { sameItem } from './folders.ts';

/** Most levels walked between an item and its folder; deeper is refused. */
export const MAX_FOLDER_DEPTH = 50;

/** The `$select` of what a walk reads of an item. */
export const PARENT_FIELDS = 'id,parentReference,remoteItem';

/** What a walk reads of an item: its parent's id, when Graph gives one. */
export interface Placed {
  readonly id: string;
  readonly parentReference?: { readonly id?: string };
  readonly remoteItem?: unknown;
}

export const isPlaced: Guard<Placed> = (x): x is Placed =>
  isRecord(x) &&
  typeof x.id === 'string' &&
  (x.parentReference === undefined ||
    (isRecord(x.parentReference) &&
      (x.parentReference.id === undefined || typeof x.parentReference.id === 'string')));

/** Reads one item at Graph; `null` when Graph finds no such item. */
export type ReadItem = (id: string) => Promise<Placed | null>;

/** A `ReadItem` that answers `null` for Graph's 404, and throws anything else. */
export function readingOrMissing(read: (id: string) => Promise<Placed>): ReadItem {
  return async (id) => {
    try {
      return await read(id);
    } catch (err) {
      if (isUpstreamHttpError(err) && err.status === 404) return null;
      throw err;
    }
  };
}

/** Proves items under one folder, for the length of one call. */
export class Placer {
  readonly #folder: string;
  readonly #read: ReadItem;
  readonly #known = new Map<string, Placed | null>();

  constructor(folder: string, read: ReadItem) {
    this.#folder = folder;
    this.#read = read;
  }

  /** An item Graph already answered (a search result, a read's metadata). */
  know(item: Placed): void {
    this.#known.set(item.id.toLowerCase(), item);
  }

  async #itemOf(id: string): Promise<Placed | null> {
    const key = id.toLowerCase();
    if (!this.#known.has(key)) this.#known.set(key, await this.#read(id));
    return this.#known.get(key) ?? null;
  }

  /** Whether `id` is the folder or under it. */
  async holds(id: string): Promise<boolean> {
    if (sameItem(id, this.#folder)) return true;
    const seen = new Set<string>();
    let current = id;
    for (let depth = 0; depth < MAX_FOLDER_DEPTH; depth += 1) {
      const key = current.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      const item = await this.#itemOf(current);
      if (item === null || !sameItem(item.id, current) || item.remoteItem !== undefined) {
        return false;
      }
      const parent = item.parentReference?.id;
      if (parent === undefined) return false;
      if (sameItem(parent, this.#folder)) return true;
      current = parent;
    }
    return false;
  }
}

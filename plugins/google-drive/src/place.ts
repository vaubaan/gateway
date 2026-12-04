/**
 * The proof that an item is under the folder a call's resource is.
 *
 * ADR      : docs/decisions/drive-folder-is-a-resource-proven-by-its-parents.md ;
 *            docs/spec/gateway-risk-model.md §7.3.
 * Handbook : docs/handbook/services/google-drive.md ("Folders").
 *
 * A Drive id says nothing of where the item lives, and the account's token
 * opens everything the person can open. Before anything is sent or returned,
 * `execute` walks the parents of every item the call names, one `files.get`
 * per level, until it meets the folder. Refused (`false`): an item Drive does
 * not find (404), a chain that ends (the top of My Drive or of a shared
 * drive, an item shared with the person whose parent they cannot open), an
 * item with several parents, an id met twice, or more than
 * `MAX_FOLDER_DEPTH` levels. A shortcut is an item like any other: its target
 * is never followed, so it is proven only when the agent names it.
 *
 * Memo within one call (siblings share their parents), nothing across calls:
 * an item can be moved out of the folder at any moment.
 */

import { isRecord, isUpstreamHttpError, type Guard } from '@vaubaan/plugin-sdk';

/** Most levels walked between an item and its folder; deeper is refused. */
export const MAX_FOLDER_DEPTH = 50;

/** What a walk reads of an item: its parents, when Drive gives them. */
export interface Parents {
  readonly id: string;
  readonly parents?: readonly string[];
}

export const isParents: Guard<Parents> = (x): x is Parents =>
  isRecord(x) &&
  typeof x.id === 'string' &&
  (x.parents === undefined ||
    (Array.isArray(x.parents) && x.parents.every((p) => typeof p === 'string')));

/** Reads one item's parents at Drive; `null` when Drive finds no such item. */
export type ReadParents = (id: string) => Promise<Parents | null>;

/** A `ReadParents` that answers `null` for Drive's 404, and throws anything else. */
export function readingOrMissing(read: (id: string) => Promise<Parents>): ReadParents {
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
  readonly #read: ReadParents;
  readonly #known = new Map<string, Parents | null>();

  constructor(folder: string, read: ReadParents) {
    this.#folder = folder;
    this.#read = read;
  }

  /** An item Drive already answered (a listing, a search, a read's metadata). */
  know(item: Parents): void {
    this.#known.set(item.id, item);
  }

  async #parentsOf(id: string): Promise<Parents | null> {
    if (!this.#known.has(id)) this.#known.set(id, await this.#read(id));
    return this.#known.get(id) ?? null;
  }

  /** Whether `id` is the folder or under it. */
  async holds(id: string): Promise<boolean> {
    if (id === this.#folder) return true;
    const seen = new Set<string>();
    let current = id;
    for (let depth = 0; depth < MAX_FOLDER_DEPTH; depth += 1) {
      if (seen.has(current)) return false;
      seen.add(current);
      const item = await this.#parentsOf(current);
      if (item === null || item.id !== current) return false;
      const parents = item.parents ?? [];
      if (parents.length !== 1) return false;
      const parent = parents[0]!;
      if (parent === this.#folder) return true;
      current = parent;
    }
    return false;
  }
}

/**
 * The path a call named, resource by resource, as its audit entry keeps it (spec §8 "A call";
 * intent let-my-agent-work-alone-on-a-mission, "Read the resources of a request and of the
 * Activity by their names"). The Activity's "Where" reads it: Railway account › api ›
 * api/production, not the ref `9d6150be-…:1dc0622b-…`.
 *
 * Read off the call's parts (SDK 6): each part's resource and its parents, as the account lists
 * them, from the top of the tree down. The path is what every part agrees on: a part on the
 * root (the account itself, which the Activity shows before the path) takes no side; two
 * parts in two environments stop it at their project. A resource the account does not list
 * yet ends its own chain, unnamed. Each step keeps the name the resource has when the call is
 * decided.
 */
import type { AuditEntry, AuditPart, AuditWriter, CallPathStep } from '@vaubaan/gateway-core';
import { rootTypeOf, type PluginRegistry, type ResourceType } from '@vaubaan/plugin-sdk';

import type { AccountsRepo } from '../store';

/** A resource of the account as the path reads it. */
export interface PathResource {
  readonly ref: string;
  /** Its type (`AccountResourceRecord.level`); `null`: none recorded. */
  readonly type: string | null;
  readonly parentRef: string | null;
  readonly displayName: string;
}

/** One resource of a chain, before it becomes a step. */
interface Link {
  readonly ref: string;
  readonly type: string;
  readonly name: string | null;
}

/** The chain of `part`, from below the root down to its resource. */
function chainOf(
  part: AuditPart,
  byRef: ReadonlyMap<string, PathResource>,
  rootType: string | undefined,
): Link[] {
  const listed = byRef.get(part.resource);
  if (listed === undefined) return [{ ref: part.resource, type: part.type, name: null }];
  const chain: Link[] = [];
  const seen = new Set<string>();
  let at: PathResource | undefined = listed;
  while (at !== undefined && !seen.has(at.ref)) {
    seen.add(at.ref);
    const type = at.type ?? (at === listed ? part.type : null);
    if (type === null || type === rootType) break;
    chain.unshift({ ref: at.ref, type, name: at.displayName || null });
    at = at.parentRef === null ? undefined : byRef.get(at.parentRef);
  }
  return chain;
}

/**
 * The path every part of a call agrees on, from the top of the tree down (root excluded).
 * `resources` are the account's, `types` the plugin's. Pure.
 */
export function callPath(
  types: readonly ResourceType[],
  parts: readonly AuditPart[],
  resources: readonly PathResource[],
): CallPathStep[] {
  const rootType = rootTypeOf(types)?.id;
  const byRef = new Map(resources.map((r) => [r.ref, r]));
  const chains = parts
    .filter((part) => part.type !== rootType)
    .map((part) => chainOf(part, byRef, rootType));
  const [first, ...others] = chains;
  if (first === undefined) return [];
  const steps: CallPathStep[] = [];
  for (const [i, link] of first.entries()) {
    if (others.some((chain) => chain[i]?.ref !== link.ref)) break;
    const type = types.find((t) => t.id === link.type);
    steps.push({
      level: link.type,
      word: type?.word.one ?? link.type,
      ref: link.ref,
      name: link.name,
    });
  }
  return steps;
}

/**
 * The stages' audit writer, writing each decided call with the path it named. The path is a
 * reading aid: a failure to build it never holds the entry back.
 */
export function withCallPath(
  audit: AuditWriter,
  deps: {
    readonly registry: PluginRegistry;
    readonly accounts: Pick<AccountsRepo, 'getById' | 'listResources'>;
    readonly onError: (error: unknown) => void;
  },
): AuditWriter {
  async function pathOf(entry: AuditEntry): Promise<CallPathStep[] | null> {
    if (entry.kind !== 'call' || entry.account_id === null) return null;
    if (!entry.parts || entry.parts.length === 0) return null;
    const account = await deps.accounts.getById(entry.account_id);
    const types = account ? deps.registry.get(account.service)?.plugin.resourceTypes : undefined;
    if (!account || !types) return null;
    const resources = (await deps.accounts.listResources(account.id)).map((r) => ({
      ref: r.ref,
      type: r.level,
      parentRef: r.parentRef,
      displayName: r.displayName,
    }));
    const steps = callPath(types, entry.parts, resources);
    return steps.length > 0 ? steps : null;
  }

  return {
    async write(entry: AuditEntry): Promise<void> {
      let where: CallPathStep[] | null = null;
      try {
        where = await pathOf(entry);
      } catch (error) {
        deps.onError(error);
      }
      await audit.write(where && entry.kind === 'call' ? { ...entry, where } : entry);
    },
  };
}

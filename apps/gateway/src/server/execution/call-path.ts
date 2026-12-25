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
import type {
  AuditEntry,
  AuditPart,
  AuditWriter,
  CallAuditEntry,
  CallPathStep,
} from '@vaubaan/gateway-core';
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

/** What the writer adds to a decided call: its path, the name of its resource and of each part's. */
interface Named {
  readonly where: CallPathStep[] | null;
  readonly resource_name: string | null;
  readonly parts: AuditPart[] | null;
}

/**
 * The stages' audit writer, writing each decided call with the path it named, the name of
 * the resource it resolved to (migration 0084) and of each part's resource (`AuditPart.name`),
 * all as the account lists them when the call is decided. A reading aid: a failure to read them never holds the entry back.
 */
export function withCallPath(
  audit: AuditWriter,
  deps: {
    readonly registry: PluginRegistry;
    readonly accounts: Pick<AccountsRepo, 'getById' | 'listResources'>;
    readonly onError: (error: unknown) => void;
  },
): AuditWriter {
  async function namesOf(entry: CallAuditEntry): Promise<Named | null> {
    if (entry.account_id === null) return null;
    const parts = entry.parts ?? [];
    if (parts.length === 0 && entry.resource_ref === null) return null;
    const account = await deps.accounts.getById(entry.account_id);
    if (!account) return null;
    const resources: PathResource[] = (await deps.accounts.listResources(account.id)).map((r) => ({
      ref: r.ref,
      type: r.level,
      parentRef: r.parentRef,
      displayName: r.displayName,
    }));
    const types = deps.registry.get(account.service)?.plugin.resourceTypes;
    const steps = types && parts.length > 0 ? callPath(types, parts, resources) : [];
    const nameOf = (ref: string | null) =>
      resources.find((r) => r.ref === ref)?.displayName || null;
    return {
      where: steps.length > 0 ? steps : null,
      resource_name: nameOf(entry.resource_ref),
      parts: parts.length > 0 ? parts.map((p) => ({ ...p, name: nameOf(p.resource) })) : null,
    };
  }

  return {
    async write(entry: AuditEntry): Promise<void> {
      if (entry.kind !== 'call') return audit.write(entry);
      let named: Named | null = null;
      try {
        named = await namesOf(entry);
      } catch (error) {
        deps.onError(error);
      }
      await audit.write(
        named
          ? {
              ...entry,
              ...(named.where ? { where: named.where } : {}),
              ...(named.resource_name ? { resource_name: named.resource_name } : {}),
              ...(named.parts ? { parts: named.parts } : {}),
            }
          : entry,
      );
    },
  };
}

/**
 * The path a call named, level by level, as its audit entry keeps it (spec §8 "A call",
 * migration 0049; intent scope-a-mission-with-my-own-labels, "Label and grant each
 * service at its own level"). The Activity's "Where" reads it: Vercel Acme › web ›
 * preview, not only the item.
 *
 * The levels are the plugin's (`paths.levels`, from the top down); what the call named at
 * each is read off the slices it was classified into, as far as every slice names one
 * same identifier there. A wildcard, a list or two slices that differ end the path: the
 * call reached more than one item of that level. A level no slice names is passed over, so
 * a level beside another in the model reads too: a Brevo list under no domain, a GitHub
 * organisation variable after the secrets level. Each item keeps the name it has when the
 * call is decided: a resource's display name, or the service's word for a label read on
 * the path (`production` for `prod`).
 */
import type { AuditEntry, AuditWriter, CallPathStep } from '@vaubaan/gateway-core';
import { qualifiedRef, type PathsDeclaration, type PluginRegistry } from '@vaubaan/plugin-sdk';
import type { Slice } from '@vaubaan/shared';

import type { AccountsRepo } from '../store';

/**
 * The one identifier a slice names at `entity`; `undefined` when it names several (a
 * wildcard, a list, the level without an identifier); `null` when it does not name the level.
 */
function identAt(slice: Slice, entity: string): string | null | undefined {
  for (let i = 0; i < slice.path.length; i += 1) {
    const segment = slice.path[i];
    if (segment?.kind !== 'name' || segment.value !== entity) continue;
    const next = slice.path[i + 1];
    return next?.kind === 'ident' && !next.value.includes('*') ? next.value : undefined;
  }
  return null;
}

/**
 * The path every slice of a call agrees on, from the top of `paths.levels` down. `nameOf`
 * gives an item's name by its ref (`null`: none known). Pure.
 */
export function callPath(
  paths: Pick<PathsDeclaration, 'levels' | 'serviceLabels'>,
  slices: readonly Slice[],
  nameOf: (ref: string) => string | null,
): CallPathStep[] {
  const steps: CallPathStep[] = [];
  if (slices.length === 0) return steps;
  // The item ref of each level named so far: a qualified level's item is found by its
  // parent's ref and its identifier (`acme/web:main`), its step keeps the identifier.
  const itemRefs = new Map<string, string>();
  for (const level of paths.levels) {
    const refs = new Set(slices.map((slice) => identAt(slice, level.entity)));
    const [ref] = refs;
    if (refs.size === 1 && ref === null) continue;
    if (refs.size !== 1 || ref === undefined || ref === null) break;
    const parent = level.qualifiedBy === undefined ? undefined : itemRefs.get(level.qualifiedBy);
    const itemRef = parent === undefined ? ref : qualifiedRef(parent, ref);
    itemRefs.set(level.entity, itemRef);
    const label = (paths.serviceLabels ?? []).find(
      (l) => l.level === level.entity && l.readFrom === 'path' && l.name === ref,
    );
    steps.push({
      level: level.entity,
      word: level.word.one,
      ref,
      name: label ? (label.word ?? null) : nameOf(itemRef),
    });
  }
  return steps;
}

/**
 * The stages' audit writer, writing each classified call with the path it named. The
 * path is a reading aid: a failure to build it never holds the entry back.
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
    if (entry.slices_executed.length === 0) return null;
    const account = await deps.accounts.getById(entry.account_id);
    const paths = account ? deps.registry.get(account.service)?.plugin.paths : undefined;
    if (!account || !paths) return null;
    const names = new Map(
      (await deps.accounts.listResources(account.id)).map((r) => [r.ref, r.displayName]),
    );
    const steps = callPath(paths, entry.slices_executed, (ref) => names.get(ref) || null);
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

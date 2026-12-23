/**
 * A mission's part of an account in label terms (ADR
 * each-label-carries-its-rights-a-mission-picks-labels): the account gets a label catching
 * its resources with these rights, and the draft picks it. A label's rights are the account's:
 * writing the same label again changes them for every mission picking it.
 */
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import type { GatewayRoot } from '../../../src/server/compose/root';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  rightsAtTrustLevels,
  rightsOfLines,
  levelOfService,
  sortAccount,
  type LabelSpec,
  type RightSpec,
} from '../../support/store/labels';

export type Composition =
  | { readonly trustLevels: Readonly<Record<string, string>> }
  | { readonly policy: readonly MissionPolicyEntry[] }
  | { readonly rights: Readonly<Record<string, RightSpec>> };

/** The rights a composition gives on `account`'s service. */
export function rightsOn(
  root: GatewayRoot,
  account: Pick<AccountRecord, 'service'>,
  composition: Composition,
): Record<string, RightSpec> {
  if ('rights' in composition) return { ...composition.rights };
  if ('policy' in composition) return rightsOfLines(composition.policy);
  const registered = root.registry.get(account.service);
  if (!registered) throw new Error(`no plugin ${account.service}`);
  return rightsAtTrustLevels(
    catalogOfPlugin(registered.plugin),
    composition.trustLevels as MacroActionTrustLevels,
  );
}

/**
 * Sorts `account` into the labels given (in order, first match wins), each with its rights,
 * and the built-in "account" label with `account`'s rights; returns each label's id by name.
 */
export function sortInto(
  root: GatewayRoot,
  account: Pick<AccountRecord, 'id' | 'service'>,
  labels: Readonly<
    Record<string, { readonly when?: readonly string[]; readonly with?: Composition }>
  >,
  accountRights?: Composition,
  /** The owner confirming the deletion of labels missions pick. */
  confirmedBy?: string,
): Record<string, string> {
  const spec: Record<string, LabelSpec> = {};
  for (const [name, label] of Object.entries(labels)) {
    spec[name] = {
      ...(label.when ? { when: label.when } : {}),
      ...(label.with ? { rights: rightsOn(root, account, label.with) } : {}),
    };
  }
  return sortAccount(root.store, account.id, {
    ...levelOfService(root.registry, account.service),
    labels: spec,
    ...(accountRights ? { account: rightsOn(root, account, accountRights) } : {}),
    ...(confirmedBy !== undefined ? { confirmedBy } : {}),
  });
}

/**
 * The draft account of a mission picking one label `name` (default `work`) that catches
 * `when` (default every resource) with these rights.
 */
export function labelled(
  root: GatewayRoot,
  account: Pick<AccountRecord, 'id' | 'service'>,
  composition: Composition,
  options: { readonly name?: string; readonly when?: readonly string[] } = {},
): { readonly account_id: string; readonly labels: readonly string[] } {
  const name = options.name ?? 'work';
  sortInto(root, account, { [name]: { when: options.when ?? ['name *'], with: composition } });
  return { account_id: account.id, labels: [name] };
}

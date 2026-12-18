/**
 * The store tests' way to give a mission rights (ADR
 * each-label-carries-its-rights-a-mission-picks-labels): a label of the account carrying
 * these lines, which the mission picks. Each call adds a label (`rights-<n>`) to what the
 * account already has; `when` rules place resources in it (none by default).
 */
import type { Store } from '../../../src/server/store/index.ts';
import { sortAccount, type LabelSpec } from '../../support/store/labels.ts';

/** A right as the store tests wrote a mission's line. */
export interface LineInput {
  readonly riskId: string;
  readonly quota: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
  readonly gate: 'auto' | 'approval';
}

const written = new WeakMap<object, Map<string, Record<string, LabelSpec>>>();

/** Writes a label of `accountId` with these lines as rights; returns its id. */
export function labelWith(
  store: Pick<Store, 'accountSorting' | 'db'>,
  accountId: string,
  lines: readonly LineInput[],
  options: { readonly periodSeconds?: number; readonly when?: readonly string[] } = {},
): string {
  const byAccount = written.get(store) ?? new Map<string, Record<string, LabelSpec>>();
  written.set(store, byAccount);
  const labels = byAccount.get(accountId) ?? {};
  byAccount.set(accountId, labels);
  const name = `rights-${Object.keys(labels).length + 1}`;
  labels[name] = {
    ...(options.when ? { when: options.when } : {}),
    rights: Object.fromEntries(
      lines.map((l) => [
        l.riskId,
        {
          gate: l.gate,
          quota: l.quota,
          periodSeconds: options.periodSeconds ?? 86_400,
          rateLimit: l.rateLimit,
          rateWindowSeconds: l.rateWindowSeconds,
        },
      ]),
    ),
  };
  const ids = sortAccount(store, accountId, { labels });
  const id = ids[name];
  if (!id) throw new Error(`label ${name} not written`);
  return id;
}

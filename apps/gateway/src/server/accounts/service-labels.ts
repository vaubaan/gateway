/**
 * The service labels of an account (spec §0 Service label; risk model §6): the words the
 * service itself gives (Vercel's environments, Stripe's mode, Supabase's preview), created
 * from the plugin's `paths.serviceLabels` before a discovery stores what it gives. Never
 * changed by a user; the catalog reads them (`serviceLabelOfItem`).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

import type { DeclaredServiceLabel } from '../store';
import type { AccountRecord } from '../store/types';
import type { AccountServiceDeps } from './account-views';

/** The service labels a plugin declares, as the store creates them. Pure. */
export function declaredServiceLabels(paths: PathsDeclaration | null): DeclaredServiceLabel[] {
  return (paths?.serviceLabels ?? []).map((label) => ({
    name: label.name,
    level: label.level,
    word: label.word ?? null,
    readFrom: label.readFrom,
  }));
}

/** Creates the service labels the plugin declares that the account lacks. Idempotent. */
export async function ensureServiceLabels(
  deps: Pick<AccountServiceDeps, 'registry' | 'store'>,
  account: Pick<AccountRecord, 'id' | 'service'>,
): Promise<void> {
  // An SDK 6 plugin declares none (`sdk6Issues`): nothing is written for its accounts.
  const declared = declaredServiceLabels(deps.registry.get(account.service)?.plugin.paths ?? null);
  if (declared.length === 0) return;
  await deps.store.labels.ensureServiceLabels(account.id, declared);
}

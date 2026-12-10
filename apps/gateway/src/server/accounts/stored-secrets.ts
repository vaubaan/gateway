/**
 * Reconnecting a pasted key without typing it again: the secret fields left blank on the
 * Reconnect form are taken from the key the account holds (the page says "A value is
 * stored; leave blank to keep it."), before the form is read and checked as on a first
 * connect (docs/handbook/accounts.md).
 */
import type { ApiKeyCredentialSpec } from '@vaubaan/plugin-sdk';

import type { AccountsRepo } from '../store/repositories/accounts';

import { parseStoredCredential } from './credential-codec';

/**
 * The reconnect's form with every secret field left blank filled from the account's key.
 * Only on a reconnect, and only from a pasted key: an account connected another way keeps
 * nothing to reuse, and a blank field is then refused as on a first connect.
 */
export async function withStoredSecrets(
  store: { readonly accounts: Pick<AccountsRepo, 'getCredential'> },
  flow: { readonly reconnectId: string | null },
  spec: ApiKeyCredentialSpec,
  typed: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  if (flow.reconnectId === null) return typed;
  const blank = spec.fields.filter((f) => f.secret && (typed[f.name] ?? '').trim() === '');
  if (blank.length === 0) return typed;
  const sealed = await store.accounts.getCredential(flow.reconnectId);
  if (sealed === null) return typed;
  const { secret } = parseStoredCredential(sealed);
  if (secret.kind !== 'api-key') return typed;
  const kept: Record<string, string> = { ...typed };
  for (const field of blank) {
    const stored = secret.fields[field.name];
    if (typeof stored === 'string' && stored !== '') kept[field.name] = stored;
  }
  return kept;
}

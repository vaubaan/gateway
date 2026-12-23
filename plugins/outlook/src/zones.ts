/**
 * The zoning lists of an `outlook` mailbox or calendar, read from the resource's
 * owner-edited metadata. Pure. The split reads the account's own address from them
 * (`parts.ts`: an attendee who is the account invites nobody); who a mail is from or to is
 * priced by the user's rules on each correspondent, no zone list.
 *
 * Handbook : docs/handbook/services/outlook.md.
 */

import type { Resource } from '@vaubaan/plugin-sdk';

/** The facts read from `Resource.metadata` (lists the owner edits). */
export interface MailboxMetadata {
  readonly internal_domains: readonly string[];
  readonly allowlist_domains: readonly string[];
  readonly allowlist_addresses: readonly string[];
  /** The account's own address, read by the split and the executor. */
  readonly account_email: string | null;
}

function strings(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase())
    : [];
}

/** The zoning lists of a mailbox resource; missing or ill-typed lists are empty. */
export function readMailboxMetadata(resource: Resource): MailboxMetadata {
  const raw: Readonly<Record<string, unknown>> = resource.metadata ?? {};
  return {
    internal_domains: strings(raw.internal_domains),
    allowlist_domains: strings(raw.allowlist_domains),
    allowlist_addresses: strings(raw.allowlist_addresses),
    account_email:
      typeof raw.account_email === 'string' && raw.account_email.includes('@')
        ? raw.account_email.toLowerCase()
        : null,
  };
}

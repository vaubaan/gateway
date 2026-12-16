/**
 * State of the mission screen — creation and edit are one screen (spec §4.2, §7.4) — and its
 * transitions, pure, so the ergonomics that matter are unit-tested without a browser.
 *
 * A mission is a role written as accounts and the labels picked on each (ADR
 * each-label-carries-its-rights-a-mission-picks-labels): "+ Add an account" adds an account
 * with every label that grants something ticked, and the creator unticks what the role leaves out. Nothing about
 * risks, gates or quotas is set here: they are the labels', set by the account's owners. The
 * decision itself is `previewDraft`, shared with the server.
 */
import type {
  DraftAccount,
  IssuanceAccount,
  MissionDraft,
  PreviewIssue,
  ResolvedDraftAccount,
} from '@/lib/missions/model';
import { MS_PER_DAY } from '@vaubaan/shared/time';

/** One account of the mission and the labels ticked on it, by stored name. */
export interface AccountPick {
  readonly accountId: string;
  /** The ticked labels' names (`*root` for the built-in one), in the account's order. */
  readonly labels: readonly string[];
}

export const EXPIRY_CHOICES = [
  { id: 'never', label: 'Never', days: null },
  { id: '1d', label: 'In 24 hours', days: 1 },
  { id: '7d', label: 'In 7 days', days: 7 },
  { id: '30d', label: 'In 30 days', days: 30 },
  { id: '90d', label: 'In 90 days', days: 90 },
  { id: 'custom', label: 'On a date…', days: null },
  /** Edit mode only: the end date the mission already has. */
  { id: 'keep', label: 'As it is', days: null },
] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number]['id'];

export interface FormState {
  readonly name: string;
  /** The accounts of the mission, in the order they were added. */
  readonly accounts: readonly AccountPick[];
  readonly expiry: ExpiryChoice;
  /** `datetime-local` value, used when `expiry` is `custom`. */
  readonly expiryCustom: string;
  /** Edit mode: the mission's end date, sent when `expiry` is `keep`. */
  readonly keptExpiry?: string | null;
}

/** A mission is a long-lived role: no end unless set (spec §7.4). */
export const DEFAULT_EXPIRY: ExpiryChoice = 'never';

export function initialFormState(): FormState {
  return { name: '', accounts: [], expiry: DEFAULT_EXPIRY, expiryCustom: '' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Accounts and labels: added, ticked, removed
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An account as "+ Add an account" adds it: every label that grants something ticked. A label
 * that grants nothing (Stripe's root, a label with no right yet) stays listed, unticked.
 */
export function pickOf(account: Pick<IssuanceAccount, 'id' | 'labels'>): AccountPick {
  return {
    accountId: account.id,
    labels: account.labels.filter((l) => l.rights.length > 0).map((l) => l.name),
  };
}

/** The account added at the end, every label that grants something ticked; an account already there stays as it is. */
export function addAccount(
  state: FormState,
  account: Pick<IssuanceAccount, 'id' | 'labels'>,
): FormState {
  if (state.accounts.some((a) => a.accountId === account.id)) return state;
  return { ...state, accounts: [...state.accounts, pickOf(account)] };
}

export function removeAccount(state: FormState, accountId: string): FormState {
  return { ...state, accounts: state.accounts.filter((a) => a.accountId !== accountId) };
}

/** One label ticked or unticked on one account; the ticked ones keep the account's order. */
export function tickLabel(
  state: FormState,
  account: Pick<IssuanceAccount, 'id' | 'labels'>,
  name: string,
  on: boolean,
): FormState {
  return {
    ...state,
    accounts: state.accounts.map((pick) => {
      if (pick.accountId !== account.id) return pick;
      const ticked = new Set(pick.labels);
      if (on) ticked.add(name);
      else ticked.delete(name);
      // A name the account no longer has stays until unticked: the preview names it.
      const known = account.labels.map((l) => l.name);
      return {
        ...pick,
        labels: [
          ...known.filter((n) => ticked.has(n)),
          ...pick.labels.filter((n) => ticked.has(n) && !known.includes(n)),
        ],
      };
    }),
  };
}

/** The accounts of the form that the reader may use now, in screen order. */
export function accountsOf(
  context: readonly IssuanceAccount[],
  state: Pick<FormState, 'accounts'>,
): { readonly account: IssuanceAccount; readonly pick: AccountPick }[] {
  return state.accounts.flatMap((pick) => {
    const account = context.find((c) => c.id === pick.accountId);
    return account ? [{ account, pick }] : [];
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// The draft
// ─────────────────────────────────────────────────────────────────────────────

export function expiryOf(
  state: Pick<FormState, 'expiry' | 'expiryCustom' | 'keptExpiry'>,
  now: Date,
): string | null {
  if (state.expiry === 'never') return null;
  if (state.expiry === 'keep') return state.keptExpiry ?? null;
  if (state.expiry === 'custom') {
    const at = new Date(state.expiryCustom);
    // An unusable date is sent as such: the preview answers "not a valid date".
    return Number.isNaN(at.getTime()) ? state.expiryCustom || 'unset' : at.toISOString();
  }
  const days = EXPIRY_CHOICES.find((e) => e.id === state.expiry)?.days ?? 0;
  return new Date(now.getTime() + days * MS_PER_DAY).toISOString();
}

/** The draft the screen stands for: each account with the labels ticked on it, by name. */
export function draftOf(state: FormState, now: Date): MissionDraft {
  return {
    name: state.name,
    accounts: state.accounts.map((pick): DraftAccount => ({
      account_id: pick.accountId,
      labels: [...pick.labels],
    })),
    expires_at: expiryOf(state, now),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Loading a mission, a copy or an agent's proposal
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Loads a resolved draft (a copy, the platform mission, an agent's proposal after preview) as
 * the form's accounts: each with the labels it picks, named as the account names them now. An
 * account the reader may not use, or a label it no longer has, is left out.
 */
export function loadResolved(
  context: readonly IssuanceAccount[],
  state: FormState,
  resolved: readonly ResolvedDraftAccount[],
): FormState {
  const accounts = resolved.flatMap((line): AccountPick[] => {
    const account = context.find((c) => c.id === line.account_id);
    if (!account) return [];
    const ids = new Set(line.label_ids);
    return [
      {
        accountId: account.id,
        labels: account.labels.filter((l) => ids.has(l.id)).map((l) => l.name),
      },
    ];
  });
  return { ...state, accounts };
}

// ─────────────────────────────────────────────────────────────────────────────
// The platform management mission
// ─────────────────────────────────────────────────────────────────────────────

/** The service id of the gateway's own account (the `vaubaan` plugin). */
export const PLATFORM_SERVICE = 'vaubaan';
export const PLATFORM_MISSION_NAME = 'Platform management';

/**
 * The prefill offered after connecting the Vaubaan account (ADR
 * platform-management-is-a-plugin-on-the-execution-door): that account alone, every label of
 * it, no end. What the agent may do there is the labels' rights, set by the account's owners. A
 * draft the person sees in the creation form and may change; nothing is issued from here.
 */
export function platformMissionDraft(account: Pick<IssuanceAccount, 'id'>): MissionDraft {
  return { name: PLATFORM_MISSION_NAME, expires_at: null, accounts: [{ account_id: account.id }] };
}

// ─────────────────────────────────────────────────────────────────────────────
// "New mission" from an account's page
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The account `?account=<id>` adds to a blank form: the id when it is one the reader may put
 * in a mission today (their `context`), else `null` and the form opens blank. An account that
 * is not theirs, not shared with them, revoked or unknown is never named.
 */
export function accountToAdd(
  context: readonly Pick<IssuanceAccount, 'id'>[],
  raw: string | null,
): string | null {
  return raw !== null && context.some((c) => c.id === raw) ? raw : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// What stands in the way, in the words of the interface
// ─────────────────────────────────────────────────────────────────────────────

/** The issues about one account of the form. */
export function issuesOfAccount(
  issues: readonly PreviewIssue[],
  accountId: string,
): PreviewIssue[] {
  return issues.filter((issue) => issue.account_id === accountId);
}

/**
 * One reason the draft cannot be created, said with the words a person reads. The code and
 * the fields are the protocol's (`PreviewIssue`, also answered to an agent on the management
 * door, in its own words): this is the same fact for the page. An issue this function has no
 * sentence for is printed as the server worded it.
 */
export function issueSentence(
  issue: PreviewIssue,
  context: readonly Pick<IssuanceAccount, 'id' | 'service_label' | 'display_name' | 'labels'>[],
): string {
  switch (issue.code) {
    case 'name-missing':
      return 'Give the mission a name.';
    case 'reaches-nothing':
      return 'This mission reaches nothing: add an account with a label that allows something.';
    case 'no-account':
      return 'Add at least one account.';
    case 'invalid-expiry':
      return 'The end date must be a valid date in the future.';
    default:
      break;
  }
  const found = context.find((c) => c.id === issue.account_id);
  if (!found) return issue.message;
  const account = `${found.service_label} · ${found.display_name}`;
  switch (issue.code) {
    case 'account-unavailable':
      return `${account} cannot be used now: it needs reconnecting, or it was disconnected.`;
    case 'duplicate-account':
      return `${account} is listed twice.`;
    case 'no-label-picked':
      return `${account}: tick at least one label, or remove the account.`;
    case 'unknown-label': {
      const names = (issue.labels ?? []).map(
        (name) => found.labels.find((l) => l.name === name)?.word ?? name,
      );
      return names.length > 0
        ? `${account} has no label ${names.map((n) => `“${n}”`).join(', ')} any more: untick it.`
        : issue.message;
    }
    default:
      return issue.message;
  }
}

/**
 * The issuance decision, as a pure function: a draft — a name, an optional end, the accounts
 * and the labels picked on each — checked against the accounts the creator may issue on,
 * yields a preview: what the mission reaches, with which rights, and whether it can be issued
 * as written (ADR each-label-carries-its-rights-a-mission-picks-labels).
 *
 * The mission service calls it with the context read from the store; the creation form calls
 * it with the context the page was rendered with, for instant feedback. Issuing always
 * recomputes it server-side: the browser's copy decides nothing. Browser-safe: no IO.
 */
import type {
  AccountPreview,
  DraftAccount,
  IssuanceAccount,
  IssuanceLabel,
  MissionDraft,
  MissionPreview,
  PreviewIssue,
  PreviewNotice,
  ResolvedDraftAccount,
} from './model';
import { summarize } from './summary';

export const MISSION_NAME_MAX_LENGTH = 120;

export interface PreviewContext {
  /** Accounts the creator may issue a mission on. */
  readonly accounts: readonly IssuanceAccount[];
  readonly now: Date;
}

function list(items: readonly string[]): string {
  return items.join(', ');
}

/** The account a draft line names, by id or by service. */
export function findAccount(
  context: Pick<PreviewContext, 'accounts'>,
  draft: Pick<DraftAccount, 'account_id' | 'service'>,
  index: number,
): { account: IssuanceAccount } | { issue: PreviewIssue } {
  if (draft.account_id) {
    const found = context.accounts.find((c) => c.id === draft.account_id);
    if (found) return { account: found };
    // One answer for "does not exist" and "not yours": no probing of other people's accounts.
    return {
      issue: {
        code: 'account-unknown',
        message: `Account ${draft.account_id} does not exist or you hold no authority on it.`,
        account_index: index,
        account_id: draft.account_id,
      },
    };
  }
  if (draft.service) {
    const candidates = context.accounts.filter(
      (c) => c.service === draft.service && c.status === 'active',
    );
    const [only] = candidates;
    if (candidates.length === 1 && only) return { account: only };
    return {
      issue:
        candidates.length === 0
          ? {
              code: 'account-unknown',
              message: `You hold no active ${draft.service} account.`,
              account_index: index,
            }
          : {
              code: 'account-ambiguous',
              message: `You hold ${candidates.length} ${draft.service} accounts; name one by account_id (${list(candidates.map((c) => c.id))}).`,
              account_index: index,
            },
    };
  }
  return {
    issue: {
      code: 'account-unknown',
      message: 'An account is named by account_id or by service.',
      account_index: index,
    },
  };
}

function expiryIssue(expiresAt: string | null, now: Date): PreviewIssue | null {
  if (expiresAt === null) return null;
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) {
    return { code: 'invalid-expiry', message: 'The expiry is not a valid date.' };
  }
  if (at <= now.getTime()) {
    return { code: 'invalid-expiry', message: 'The expiry is in the past.' };
  }
  return null;
}

/** The labels a draft account picks, by name, as the account has them; issues for the rest. */
export function previewAccount(
  account: IssuanceAccount,
  draft: DraftAccount,
  index: number,
): {
  readonly preview: AccountPreview;
  readonly issues: readonly PreviewIssue[];
  readonly notices: readonly PreviewNotice[];
} {
  const where = { account_index: index, account_id: account.id };
  const issues: PreviewIssue[] = [];
  const notices: PreviewNotice[] = [];
  // No list: every label of the account (spec §4.1 bis "Preview").
  const wanted = new Set(draft.labels ?? account.labels.map((l) => l.name));
  const labels = account.labels.filter((l) => wanted.has(l.name));
  const unknown = [...wanted].filter((name) => !account.labels.some((l) => l.name === name));
  if (unknown.length > 0) {
    issues.push({
      code: 'unknown-label',
      message: `Account "${account.display_name}" has no label ${list(unknown.map((n) => `"${n}"`))}: pick among ${list(account.labels.map((l) => `"${l.name}"`)) || 'none yet'}.`,
      labels: unknown,
      ...where,
    });
  }
  // Every label has nothing to allow (Stripe before its resources are sorted): the account
  // reaches nothing, and the mission is still issued.
  const allowsNothing =
    account.labels.length > 0 && account.labels.every((l) => l.offers_nothing === true);
  if (labels.length === 0 && unknown.length === 0 && allowsNothing) {
    notices.push({
      code: 'account-allows-nothing',
      message: `Nothing on account "${account.display_name}" can be allowed until its owners sort its resources into labels.`,
      labels: [],
      ...where,
    });
  } else if (labels.length === 0 && unknown.length === 0) {
    issues.push({
      code: 'no-label-picked',
      message:
        account.labels.length === 0
          ? `Account "${account.display_name}" has no label yet: its owners sort its resources into labels first.`
          : `Pick at least one label of account "${account.display_name}".`,
      ...where,
    });
  }
  const closed = labels.filter((l) => l.rights.length === 0).map((l) => l.word);
  if (closed.length > 0) {
    notices.push({
      code: 'label-grants-nothing',
      message: `${list(closed.map((w) => `"${w}"`))} grants nothing yet: its owners have opened no right on it.`,
      labels: closed,
      ...where,
    });
  }
  const empty = labels.filter((l) => l.builtin === null && l.resources.length === 0);
  if (empty.length > 0) {
    notices.push({
      code: 'label-holds-nothing',
      message: `${list(empty.map((l) => `"${l.word}"`))} holds no ${account.resource_noun.one} now.`,
      labels: empty.map((l) => l.word),
      ...where,
    });
  }
  const reached = labels.flatMap((l: IssuanceLabel) => l.resources);
  return {
    preview: {
      account_id: account.id,
      service: account.service,
      display_name: account.display_name,
      labels,
      reached,
    },
    issues,
    notices,
  };
}

/**
 * The whole draft. Never throws on a refusable draft: every reason is an issue, so the
 * creator (or the agent) fixes everything in one pass.
 */
export function previewDraft(context: PreviewContext, draft: MissionDraft): MissionPreview {
  const issues: PreviewIssue[] = [];
  const name = draft.name.trim();
  if (name.length === 0) {
    issues.push({ code: 'name-missing', message: 'Give the mission a name.' });
  } else if (name.length > MISSION_NAME_MAX_LENGTH) {
    issues.push({
      code: 'name-missing',
      message: `The name is longer than ${MISSION_NAME_MAX_LENGTH} characters.`,
    });
  }
  if (draft.accounts.length === 0) {
    issues.push({ code: 'no-account', message: 'A mission carries at least one account.' });
  }

  const notices: PreviewNotice[] = [];
  const previews: AccountPreview[] = [];
  const used: IssuanceAccount[] = [];
  const seen = new Set<string>();

  draft.accounts.forEach((draftAccount, index) => {
    const found = findAccount(context, draftAccount, index);
    if ('issue' in found) {
      issues.push(found.issue);
      return;
    }
    const { account } = found;
    const where = { account_index: index, account_id: account.id };
    if (seen.has(account.id)) {
      issues.push({
        code: 'duplicate-account',
        message: `Account "${account.display_name}" is listed twice.`,
        ...where,
      });
      return;
    }
    seen.add(account.id);
    if (account.status !== 'active') {
      issues.push({
        code: 'account-unavailable',
        message: `Account "${account.display_name}" is ${account.status}; reconnect it before issuing a mission on it.`,
        ...where,
      });
    }
    const outcome = previewAccount(account, draftAccount, index);
    issues.push(...outcome.issues);
    notices.push(...outcome.notices);
    previews.push(outcome.preview);
    used.push(account);
  });

  // Every account left with no label (each one's labels all have nothing to allow): the
  // mission would reach nothing, refused like a mission with no ticked label.
  if (
    previews.length > 0 &&
    previews.every((p) =>
      notices.some((n) => n.code === 'account-allows-nothing' && n.account_id === p.account_id),
    )
  ) {
    issues.push({
      code: 'reaches-nothing',
      message: 'This mission reaches nothing: add an account with a label that allows something.',
    });
  }

  const expiry = expiryIssue(draft.expires_at, context.now);
  if (expiry) issues.push(expiry);

  const resolved: ResolvedDraftAccount[] = previews.map((p) => ({
    account_id: p.account_id,
    label_ids: p.labels.map((l) => l.id),
  }));

  return {
    ok: issues.length === 0,
    issues,
    notices,
    name,
    accounts: previews,
    expires_at: draft.expires_at,
    summary: summarize({ accounts: used, previews, expires_at: draft.expires_at }),
    resolved,
  };
}

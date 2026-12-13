/**
 * An edit of a mission after issuance, as pure functions (ADR mission-editable-after-issuance,
 * amendment 2026-12-13): the editable state of a mission (`MissionSnapshot` — its name, its
 * end, its accounts and the labels picked on each), its revision, the draft that stands for
 * it, the judgement of an edited draft, and the changes between two states.
 *
 * The judgement is issuance's own: the edited draft goes through `previewDraft` under the
 * creator's authority now, and an issue is kept only when it is about something the edit
 * moves. An account the edit leaves as it is — the same labels picked — is carried over from
 * the stored mission, even when the creator could no longer pick it again.
 *
 * Browser-safe, no IO: the edit form judges with it for instant feedback and the server
 * judges again with the store's context; the browser's copy decides nothing.
 */
import type { MissionChangedEventDetails } from '@vaubaan/shared';

import type { MissionDraft, PreviewIssue, PreviewNotice } from './model';
import { previewDraft, type PreviewContext } from './preview';

export { describeMissionChange, missionChangeClauses } from './change-words';

/** A label a mission picks, as an edit names it. */
export interface MissionSnapshotLabel {
  readonly id: string;
  /** Its stored name (`*account` for the built-in one): what a draft names it by. */
  readonly name: string;
  /** How a person reads it. */
  readonly word: string;
}

export interface MissionSnapshotAccount {
  readonly account_id: string;
  readonly service: string;
  /** The account's name, for the words of a change; not part of the revision. */
  readonly display_name: string;
  /** The labels picked on it, in the account's order. */
  readonly labels: readonly MissionSnapshotLabel[];
}

/** Everything an edit may move. */
export interface MissionSnapshot {
  readonly name: string;
  readonly expires_at: string | null;
  readonly accounts: readonly MissionSnapshotAccount[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Revision
// ─────────────────────────────────────────────────────────────────────────────

/** What a revision is computed over: what the store holds, by id. */
export interface RevisionInput {
  readonly name: string;
  readonly expires_at: string | null;
  readonly accounts: readonly {
    readonly account_id: string;
    readonly label_ids: readonly string[];
  }[];
}

function canonical(state: RevisionInput): string {
  const at = state.expires_at === null ? null : Date.parse(state.expires_at);
  return JSON.stringify([
    state.name,
    at,
    [...state.accounts]
      .sort((a, b) => a.account_id.localeCompare(b.account_id))
      .map((c) => [c.account_id, [...c.label_ids].sort()]),
  ]);
}

/** The revision of a state given by ids (`RevisionInput`). */
export function revisionOf(state: RevisionInput): string {
  return `r${hash53(canonical(state))}`;
}

/** 53-bit string hash (cyrb53): a guard against concurrent edits, not a secret. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The revision of a mission's editable state: what an editor started from. The same name,
 * expiry instant, accounts and labels give the same revision, whatever their order.
 */
export function missionRevision(snapshot: MissionSnapshot): string {
  return revisionOf({
    name: snapshot.name,
    expires_at: snapshot.expires_at,
    accounts: snapshot.accounts.map((c) => ({
      account_id: c.account_id,
      label_ids: c.labels.map((l) => l.id),
    })),
  });
}

/** The mission as a draft, exactly: sent back unchanged, it is an edit that moves nothing. */
export function draftOfSnapshot(snapshot: MissionSnapshot): MissionDraft {
  return {
    name: snapshot.name,
    expires_at: snapshot.expires_at,
    accounts: snapshot.accounts.map((c) => ({
      account_id: c.account_id,
      labels: c.labels.map((l) => l.name),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Changes between two states
// ─────────────────────────────────────────────────────────────────────────────

export interface AccountRef {
  readonly account_id: string;
  readonly service: string;
  readonly display_name: string;
}

/** The labels picked on an account the edit keeps that moved. */
export interface LabelChange extends AccountRef {
  readonly added: readonly MissionSnapshotLabel[];
  readonly removed: readonly MissionSnapshotLabel[];
}

/** Every section of a mission that moved, before and after. */
export interface MissionChanges {
  readonly name: { readonly before: string; readonly after: string } | null;
  readonly expires_at: { readonly before: string | null; readonly after: string | null } | null;
  readonly accounts_added: readonly AccountRef[];
  readonly accounts_removed: readonly AccountRef[];
  readonly labels: readonly LabelChange[];
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

function refOf(c: MissionSnapshotAccount): AccountRef {
  return { account_id: c.account_id, service: c.service, display_name: c.display_name };
}

/** What moved from `before` to `after`. Nothing moved: every list empty, both fields `null`. */
export function diffSnapshots(before: MissionSnapshot, after: MissionSnapshot): MissionChanges {
  const beforeById = new Map(before.accounts.map((c) => [c.account_id, c]));
  const afterIds = new Set(after.accounts.map((c) => c.account_id));
  const labels: LabelChange[] = [];
  for (const c of after.accounts) {
    const was = beforeById.get(c.account_id);
    if (!was) continue;
    const wasIds = new Set(was.labels.map((l) => l.id));
    const isIds = new Set(c.labels.map((l) => l.id));
    const added = c.labels.filter((l) => !wasIds.has(l.id));
    const removed = was.labels.filter((l) => !isIds.has(l.id));
    if (added.length > 0 || removed.length > 0) labels.push({ ...refOf(c), added, removed });
  }
  return {
    name: before.name === after.name ? null : { before: before.name, after: after.name },
    expires_at: sameInstant(before.expires_at, after.expires_at)
      ? null
      : { before: before.expires_at, after: after.expires_at },
    accounts_added: after.accounts.filter((c) => !beforeById.has(c.account_id)).map(refOf),
    accounts_removed: before.accounts.filter((c) => !afterIds.has(c.account_id)).map(refOf),
    labels,
  };
}

export function hasChanges(changes: MissionChanges): boolean {
  return (
    changes.name !== null ||
    changes.expires_at !== null ||
    changes.accounts_added.length > 0 ||
    changes.accounts_removed.length > 0 ||
    changes.labels.length > 0
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The judgement
// ─────────────────────────────────────────────────────────────────────────────

export interface EditJudgement {
  /** True when the edit may be saved as written (it may move nothing). */
  readonly ok: boolean;
  /** The issues of the creation's preview that are about what the edit moves. */
  readonly issues: readonly PreviewIssue[];
  /** What the creator should know; never blocks. */
  readonly notices: readonly PreviewNotice[];
  /** The mission as it would be stored; equal to `before` where nothing moved. */
  readonly after: MissionSnapshot;
  readonly changes: MissionChanges;
}

function sameNames(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((n) => set.has(n));
}

/**
 * Judges an edited draft against the mission it edits (`before`), under the creator's
 * authority in `context` (the issuance context, read now). The issues are the creation's,
 * word for word, kept when they are about what moves.
 */
export function judgeEdit(
  context: PreviewContext,
  before: MissionSnapshot,
  draft: MissionDraft,
): EditJudgement {
  const preview = previewDraft(context, draft);
  const beforeById = new Map(before.accounts.map((c) => [c.account_id, c]));
  const name = draft.name.trim();
  const nameChanged = name !== before.name;
  const expiryChanged = !sameInstant(draft.expires_at, before.expires_at);

  // An account given with the labels it already picks, named, is kept as stored.
  const kept = new Set<number>();
  draft.accounts.forEach((d, index) => {
    const stored = d.account_id === undefined ? undefined : beforeById.get(d.account_id);
    if (
      stored &&
      d.labels !== undefined &&
      sameNames(
        d.labels,
        stored.labels.map((l) => l.name),
      )
    ) {
      kept.add(index);
    }
  });

  // An account left with fewer of the labels it picks only narrows: an account that needs
  // reconnecting does not refuse it (ADR mission-editable-after-issuance, rejected "re-run the
  // whole preview and refuse on any issue").
  const narrowed = new Set<number>();
  draft.accounts.forEach((d, index) => {
    const stored = d.account_id === undefined ? undefined : beforeById.get(d.account_id);
    if (!stored || d.labels === undefined || kept.has(index)) return;
    const names = new Set(stored.labels.map((l) => l.name));
    if (d.labels.every((n) => names.has(n))) narrowed.add(index);
  });

  const issues = preview.issues.filter((issue) => {
    if (issue.account_index !== undefined) {
      if (issue.code === 'duplicate-account') return true;
      if (narrowed.has(issue.account_index)) return issue.code !== 'account-unavailable';
      return !kept.has(issue.account_index);
    }
    if (issue.code === 'name-missing') return nameChanged;
    if (issue.code === 'invalid-expiry') return expiryChanged;
    return true;
  });
  const notices = preview.notices.filter(
    (n) => n.account_index === undefined || !kept.has(n.account_index),
  );

  const resolved = new Map(preview.accounts.map((p) => [p.account_id, p]));
  const accounts: MissionSnapshotAccount[] = [];
  const seen = new Set<string>();
  draft.accounts.forEach((d, index) => {
    const stored = d.account_id === undefined ? undefined : beforeById.get(d.account_id);
    if (kept.has(index) && stored) {
      if (!seen.has(stored.account_id)) accounts.push(stored);
      seen.add(stored.account_id);
      return;
    }
    const id =
      d.account_id ??
      context.accounts.find((c) => c.service === d.service && c.status === 'active')?.id;
    const p = id === undefined ? undefined : resolved.get(id);
    const account = id === undefined ? undefined : context.accounts.find((c) => c.id === id);
    if (!p || !account || seen.has(p.account_id)) return;
    seen.add(p.account_id);
    accounts.push({
      account_id: p.account_id,
      service: p.service,
      display_name: p.display_name,
      labels: p.labels.map((l) => ({ id: l.id, name: l.name, word: l.word })),
    });
  });
  const after: MissionSnapshot = {
    name: nameChanged ? name : before.name,
    expires_at: expiryChanged ? draft.expires_at : before.expires_at,
    accounts,
  };
  return {
    ok: issues.length === 0,
    issues,
    notices,
    after,
    changes: diffSnapshots(before, after),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// The summary of an edit, and its audit entry
// ─────────────────────────────────────────────────────────────────────────────

/** The `mission-changed` mission log event's details for these changes. */
export function changeSummaryOf(
  changes: MissionChanges,
  requestsClosed: number,
): MissionChangedEventDetails {
  const added = changes.labels.reduce((n, c) => n + c.added.length, 0);
  const removed = changes.labels.reduce((n, c) => n + c.removed.length, 0);
  return {
    name_changed: changes.name !== null,
    expiry_changed: changes.expires_at !== null,
    ...(changes.expires_at ? { expires_at: changes.expires_at.after } : {}),
    accounts_added: changes.accounts_added.length,
    accounts_removed: changes.accounts_removed.length,
    ...(added > 0 ? { labels_added: added } : {}),
    ...(removed > 0 ? { labels_removed: removed } : {}),
    resources_added: 0,
    resources_removed: 0,
    scopes_changed: 0,
    permissions_added: [],
    permissions_removed: [],
    limits: [],
    gates: [],
    requests_closed: requestsClosed,
  };
}

/** One side of the `mission-changed` entry: only the sections that moved, each in full. */
export interface MissionChangeAuditSide {
  readonly [key: string]: unknown;
  readonly name?: string;
  readonly expires_at?: string | null;
  readonly accounts?: readonly string[];
  readonly labels?: readonly {
    readonly account_id: string;
    readonly label_ids: readonly string[];
  }[];
}

function labelsOf(c: MissionSnapshotAccount): {
  account_id: string;
  label_ids: string[];
} {
  return { account_id: c.account_id, label_ids: c.labels.map((l) => l.id) };
}

/**
 * The `before` and `after` of the `mission-changed` administrative entry: built field by
 * field from snake_case domain shapes, so a rename in the store's types never changes what
 * the audit keeps.
 */
export function auditOfChanges(
  before: MissionSnapshot,
  after: MissionSnapshot,
  changes: MissionChanges,
): { before: MissionChangeAuditSide; after: MissionChangeAuditSide } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  if (changes.name) {
    b.name = changes.name.before;
    a.name = changes.name.after;
  }
  if (changes.expires_at) {
    b.expires_at = changes.expires_at.before;
    a.expires_at = changes.expires_at.after;
  }
  if (changes.accounts_added.length > 0 || changes.accounts_removed.length > 0) {
    b.accounts = before.accounts.map((c) => c.account_id);
    a.accounts = after.accounts.map((c) => c.account_id);
  }
  if (changes.labels.length > 0) {
    const moved = new Set(changes.labels.map((c) => c.account_id));
    b.labels = before.accounts.filter((c) => moved.has(c.account_id)).map(labelsOf);
    a.labels = after.accounts.filter((c) => moved.has(c.account_id)).map(labelsOf);
  }
  return { before: b, after: a };
}

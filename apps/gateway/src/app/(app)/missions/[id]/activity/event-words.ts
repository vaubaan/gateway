/**
 * What the activity of a mission says of one event, in the words of the
 * interface (spec §4.2 "Mission log — event timeline"). Pure, over the
 * typed fields of `MissionLogEventView`, so the wording is tested without a
 * browser.
 *
 * An event has a short outcome — "allowed", "refused", "asked first", "key
 * replaced" — a tone only when it is an exception (red: refused or stopped;
 * the accent: something asks the creator), and a few lines of detail. A date is a
 * field and not part of a text: the page prints it in the reader's time zone.
 * Protocol names (refusal codes, permission ids, key prefixes) are marked
 * `mono` and printed as the protocol spells them.
 */
import type { MissionLogEventKind } from '@vaubaan/shared';

import { GATE_WORDS, gateWordOf } from '@/lib/vocabulary';
import type { MissionLogEventView } from '@/server/audit';

export interface EventLine {
  readonly text: string;
  /** An instant printed after the text; `null` when the line has none. */
  readonly at: string | null;
  readonly mono: boolean;
}

export interface EventWords {
  readonly outcome: string;
  readonly tone: 'bad' | 'warn' | null;
  readonly lines: readonly EventLine[];
}

const line = (text: string, at: string | null = null): EventLine => ({ text, at, mono: false });
const identifier = (text: string): EventLine => ({ text, at: null, mono: true });

/** What a refusal means for the person reading, by the protocol's code. */
const REFUSAL_OUTCOME: Readonly<Record<string, { outcome: string; tone: 'bad' | 'warn' }>> = {
  'approval-required': { outcome: 'asked first', tone: 'warn' },
  'limit-reached': { outcome: 'limit reached', tone: 'bad' },
  'rate-limited': { outcome: 'too fast', tone: 'bad' },
  'creation-outside-mission': { outcome: 'creation outside the mission', tone: 'warn' },
};

function creditLines(event: MissionLogEventView): EventLine[] {
  return Object.entries(event.credits ?? {}).map(([risk, given]) =>
    identifier(`${risk} +${given} given back`),
  );
}

function permissionLines(permission: NonNullable<MissionLogEventView['permission']>): EventLine[] {
  return [
    line(`${permission.quota} a period`),
    line(`${permission.rate_limit_max} per ${permission.rate_window_seconds} s`),
    line(`“${GATE_WORDS[gateWordOf(permission.gate)]}”`),
  ];
}

function keyLines(event: MissionLogEventView): EventLine[] {
  if (!event.token_prefix) return [];
  // Whose key it is stands in the "Who" column of the row.
  return [identifier(`vbn_live_${event.token_prefix}_…`)];
}

const KNOWN: Readonly<Record<MissionLogEventKind, true>> = {
  'call-allowed': true,
  'call-refused': true,
  request: true,
  extension: true,
  reset: true,
  approval: true,
  'limits-changed': true,
  'permissions-changed': true,
  'resources-created': true,
  'permission-added': true,
  'permission-removed': true,
  'mission-changed': true,
  rotation: true,
  revocation: true,
};

function isKnown(kind: string): kind is MissionLogEventKind {
  return Object.hasOwn(KNOWN, kind);
}

/**
 * `requestOpen`: the request the event names still waits for the creator (the
 * page then links to it, or says who it waits for).
 */
export function eventWords(
  event: MissionLogEventView,
  options: { readonly requestOpen: boolean },
): EventWords {
  // A kind written by a later version is printed as it is stored.
  if (!isKnown(event.kind)) return { outcome: event.kind, tone: null, lines: [] };
  const answered = event.request_id !== null && !options.requestOpen;
  switch (event.kind) {
    case 'permissions-changed':
      return { outcome: 'permissions changed', tone: null, lines: [] };
    case 'resources-created': {
      const refs = event.created_refs ?? [];
      return {
        outcome: refs.length > 1 ? 'created resources' : 'created a resource',
        tone: null,
        lines: refs.map(identifier),
      };
    }
    case 'call-allowed':
      return {
        outcome: 'allowed',
        tone: null,
        lines: event.approvals_consumed > 0 ? [line('after the creator’s yes')] : [],
      };
    case 'call-refused': {
      const known = event.refusal_code ? REFUSAL_OUTCOME[event.refusal_code] : undefined;
      const lines: EventLine[] = event.refusal_code ? [identifier(event.refusal_code)] : [];
      if (answered) lines.push(line('the request it opened is closed'));
      return { outcome: known?.outcome ?? 'refused', tone: known?.tone ?? 'bad', lines };
    }
    case 'request': {
      const what =
        event.request_sort === 'reset-counter'
          ? 'asked for more room'
          : event.request_sort === 'add-label'
            ? 'asked for one more label'
            : event.request_sort === 'grant-action'
              ? 'asked for one more action'
              : event.request_sort === 'sort-resource'
                ? 'asked to sort a resource'
                : 'asked for a yes';
      if (event.request_state === 'refused' && event.request_reason === 'mission-changed') {
        return {
          outcome: 'closed by your edit',
          tone: null,
          lines: [line(what), line('the permission it was about was removed')],
        };
      }
      if (event.request_state === 'refused' && event.request_reason === 'moot') {
        return {
          outcome: 'no longer needed',
          tone: null,
          lines: [line(what), line('the mission already holds this label')],
        };
      }
      if (event.request_state === 'refused') {
        return { outcome: 'refused by the creator', tone: null, lines: [line(what)] };
      }
      if (event.request_state === 'expired') {
        return { outcome: 'expired unanswered', tone: null, lines: [line(what)] };
      }
      return {
        outcome: what,
        tone: answered ? null : 'warn',
        lines: answered ? [line('answered since')] : [],
      };
    }
    case 'approval':
      return {
        outcome: 'approved',
        tone: null,
        lines: event.expires_at ? [line('one call, usable until', event.expires_at)] : [],
      };
    case 'limits-changed':
      return {
        outcome: 'limits changed',
        tone: null,
        lines: event.limits
          ? [
              line(`${event.limits.quota_before} → ${event.limits.quota} a period`),
              line(
                `${event.limits.rate_limit_max_before} → ${event.limits.rate_limit_max} per rate window`,
              ),
            ]
          : [],
      };
    case 'permission-added':
      return {
        outcome: 'permission added',
        tone: null,
        lines: event.permission ? permissionLines(event.permission) : [],
      };
    case 'permission-removed':
      return { outcome: 'permission removed', tone: null, lines: [] };
    case 'mission-changed':
      return {
        outcome: 'changed the mission',
        tone: null,
        lines: (event.mission_change ?? []).map((clause) => line(clause)),
      };
    case 'reset':
      return { outcome: 'limits reset', tone: null, lines: creditLines(event) };
    case 'extension':
      return event.dimension === 'expiry' && event.expires_at
        ? { outcome: 'given more time', tone: null, lines: [line('ends', event.expires_at)] }
        : { outcome: 'limit raised', tone: null, lines: creditLines(event) };
    case 'rotation': {
      const lines = keyLines(event);
      if (event.replaced_prefix) {
        lines.push(identifier(`replaces vbn_live_${event.replaced_prefix}_…`));
      }
      return {
        outcome: event.replaced_prefix ? 'key replaced' : 'key generated',
        tone: null,
        lines,
      };
    }
    case 'revocation': {
      // One key revoked on its own names it; a mission that was stopped counts them.
      if (event.token_prefix)
        return { outcome: 'key revoked', tone: 'bad', lines: keyLines(event) };
      const revoked = event.tokens_revoked;
      return {
        outcome: 'mission stopped',
        tone: 'bad',
        lines:
          revoked === null ? [] : [line(`${revoked} ${revoked === 1 ? 'key' : 'keys'} revoked`)],
      };
    }
  }
}

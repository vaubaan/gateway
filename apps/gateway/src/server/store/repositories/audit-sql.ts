/**
 * The pieces of SQL the audit's search is built from, and the ones other repositories
 * share with it: the missions of a reader's scope, and what the Record's kinds select.
 * Plain subqueries and `IN` lists only, so each statement is the same on Postgres.
 */
import type { AdminAct } from '@vaubaan/gateway-core';
import type { RefusalCode } from '@vaubaan/shared';

import { missionsReachedBy } from '../reach.ts';
import { placeholders } from './context.ts';
import type { EventScope } from './mission-logs.ts';

/** A piece of SQL with the values of its own placeholders, in order. */
export interface SqlPiece {
  readonly sql: string;
  readonly params: readonly string[];
}

/** `column IN (<subquery>)`: the subquery's values travel with it, wherever it is placed. */
export function inSet(column: string, set: SqlPiece): SqlPiece {
  return { sql: `${column} IN (${set.sql})`, params: set.params };
}

/** Pieces joined by `OR`, between parentheses; their values in the same order. */
export function anyOf(pieces: readonly SqlPiece[]): SqlPiece {
  return {
    sql: `(${pieces.map((piece) => piece.sql).join(' OR ')})`,
    params: pieces.flatMap((piece) => piece.params),
  };
}

export const NOTHING: SqlPiece = { sql: '1 = 0', params: [] };
export const EVERYTHING: SqlPiece = { sql: '1 = 1', params: [] };

/** The missions a user reaches (`missionsReachedBy`), as a piece; `null`: none. */
export function reachedPiece(userId: string | null): SqlPiece {
  if (userId === null) return { sql: 'SELECT id FROM missions WHERE 1 = 0', params: [] };
  const reached = missionsReachedBy(userId);
  return { sql: reached.sql, params: [...reached.params] };
}

/**
 * `<column> IN` the missions of a reader's scope (`EventScope`): the missions the user
 * reaches now, or every mission. An empty scope matches nothing.
 */
export function missionScopePiece(column: string, scope: EventScope): SqlPiece {
  const pieces: SqlPiece[] = [];
  if (scope.allMissions) pieces.push(EVERYTHING);
  if (scope.missionReacherUserId !== null) {
    pieces.push(inSet(column, reachedPiece(scope.missionReacherUserId)));
  }
  return pieces.length === 0 ? NOTHING : anyOf(pieces);
}

/**
 * The administrative acts that are a mission's own events (what its mission log
 * records): its limits, gates, requests and their answers, its keys, its edits.
 */
export const MISSION_EVENT_ACTS: readonly AdminAct[] = [
  'budget-extended',
  'period-reset',
  'expiry-extended',
  'approval-granted',
  'limits-changed',
  'permissions-changed',
  'mission-changed',
  'mission-resources-added',
  'mission-rotated',
  'mission-token-issued',
  'mission-token-revoked',
  // History: entries of the members a mission had before migration 0071.
  'mission-member-removed',
  'mission-member-left',
  'mission-revoked',
  'permission-requested',
  'request-reason-added',
  'request-refused',
  'request-expired',
];

/** The refusals that are a mission event too: the call asked first, or reached a limit. */
const EVENT_REFUSALS: readonly RefusalCode[] = ['approval-required', 'budget-exhausted'];

/** What the Record's kind selects: calls, changes, or a mission's events. */
export type AuditSearchKind = 'call' | 'admin' | 'mission';

export function kindPiece(kind: AuditSearchKind): SqlPiece {
  if (kind !== 'mission') return { sql: 'kind = ?', params: [kind] };
  return {
    sql: `((kind = 'admin' AND act IN (${placeholders(MISSION_EVENT_ACTS.length)}))
      OR (kind = 'call' AND refusal_code IN (${placeholders(EVENT_REFUSALS.length)})))`,
    params: [...MISSION_EVENT_ACTS, ...EVENT_REFUSALS],
  };
}

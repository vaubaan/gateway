/**
 * The JSON columns of a call entry, read back (`audit.ts`): the slices it executed, the
 * path it named (migration 0049), and the content address of an accepted set (ADR
 * audit-risk-snapshot-stored-once). Pure.
 */
import { createHash } from 'node:crypto';

import type { AuditPart, CallPathStep } from '@vaubaan/gateway-core';
import type { Slice } from '@vaubaan/shared';

import { InvariantError } from '../errors.ts';
import type { RiskId } from '../types.ts';
import { parseJson } from './context.ts';

function isSlice(value: unknown): value is Slice {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { service?: unknown; path?: unknown; action?: unknown };
  return (
    typeof v.service === 'string' && Array.isArray(v.path) && (v.action === 'R' || v.action === 'W')
  );
}

export function parseSlices(text: string | null): Slice[] {
  const value = parseJson(text);
  if (value === null) return [];
  if (!Array.isArray(value) || !value.every(isSlice)) {
    throw new InvariantError('audit.slices_json: expected a list of slices');
  }
  return value;
}

function isPathStep(value: unknown): value is CallPathStep {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Record<keyof CallPathStep, unknown>>;
  return (
    typeof v.level === 'string' &&
    typeof v.word === 'string' &&
    typeof v.ref === 'string' &&
    (v.name === null || typeof v.name === 'string')
  );
}

/** `audit.where_json`; `null` for an entry written before migration 0049 or never classified. */
export function parseWhere(text: string | null): CallPathStep[] | null {
  const value = parseJson(text);
  if (value === null) return null;
  if (!Array.isArray(value) || !value.every(isPathStep)) {
    throw new InvariantError('audit.where_json: expected a list of { level, word, ref, name }');
  }
  return value;
}

function isAuditPart(value: unknown): value is AuditPart {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Record<keyof AuditPart, unknown>>;
  return (
    typeof v.resource === 'string' &&
    typeof v.type === 'string' &&
    typeof v.action === 'string' &&
    (v.label === null || typeof v.label === 'string') &&
    (v.name === undefined || v.name === null || typeof v.name === 'string')
  );
}

/** `audit.parts_json`; `null` for an SDK 5.x entry, one refused before the split, or older. */
export function parseParts(text: string | null): AuditPart[] | null {
  const value = parseJson(text);
  if (value === null) return null;
  if (!Array.isArray(value) || !value.every(isAuditPart)) {
    throw new InvariantError(
      'audit.parts_json: expected a list of { resource, type, action, label, name? }',
    );
  }
  return value;
}

/**
 * Where a call entry acted: the name of its resource then (`resource_name`, migration 0084),
 * the path it named (`where_json`) and its parts (`parts_json`).
 */
export function parsePlaces(row: {
  readonly resource_name: string | null;
  readonly where_json: string | null;
  readonly parts_json: string | null;
}): { resource_name: string | null; where: CallPathStep[] | null; parts: AuditPart[] | null } {
  return {
    resource_name: row.resource_name,
    where: parseWhere(row.where_json),
    parts: parseParts(row.parts_json),
  };
}

/** A distinct accepted set: its sorted members and its content address. */
export interface AcceptedSet {
  readonly id: string;
  readonly riskIds: readonly RiskId[];
}

/**
 * The content address of an accepted set: SHA-256 (hex) of its sorted, distinct risk
 * ids joined by a line feed (a risk id never holds one). The same set has the same id
 * whatever the mission, the call or the order the snapshot listed it in.
 */
export function acceptedSetOf(snapshot: readonly RiskId[]): AcceptedSet {
  const riskIds = [...new Set(snapshot)].sort();
  const id = createHash('sha256').update(riskIds.join('\n'), 'utf8').digest('hex');
  return { id, riskIds };
}

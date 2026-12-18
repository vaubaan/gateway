/**
 * The named tokens of a mission (spec §0 "Mission token"; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name): a token is a name, a
 * mission and an optional expiry. A name identifies one active token of its mission; a
 * replacement keeps it.
 */
import { withImmediateTransaction } from '../../db.ts';
import { TokenNotIssuableError } from '../../errors.ts';
import type { MissionTokenRecord } from '../../types.ts';
import { nowIso, requireRow, type RepoContext } from '../context.ts';
import type { MissionCore } from './core.ts';
import { MS_PER_SECOND, TOKEN_COLUMNS, tokenToRecord, type TokenRow } from './rows.ts';
import type { MissionsRepo } from './types.ts';

export function createMissionHolders(
  ctx: RepoContext,
  core: MissionCore,
): Pick<
  MissionsRepo,
  | 'issueToken'
  | 'findTokenByPrefix'
  | 'listTokens'
  | 'getToken'
  | 'revokeTokens'
  | 'revokeToken'
  | 'markTokenUsed'
> {
  const { db } = ctx;
  const { requireMission } = core;
  const activeOfName = db.prepare<[string, string], TokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM mission_tokens
     WHERE mission_id = ? AND name = ? AND status = 'active'`,
  );
  const retireOne = db.prepare<[string, string]>(
    `UPDATE mission_tokens SET status = 'rotated', retired_at = ? WHERE id = ? AND status = 'active'`,
  );
  const insertToken = db.prepare<
    [string, string, string, string, string, string, string, string, string | null]
  >(
    `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, name,
       created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
  );
  const tokenById = db.prepare<[string], TokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM mission_tokens WHERE id = ?`,
  );
  const tokenByPrefix = db.prepare<[string], TokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM mission_tokens WHERE prefix = ?`,
  );
  const tokensOf = db.prepare<[string], TokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM mission_tokens WHERE mission_id = ? ORDER BY created_at`,
  );
  const revokeTokensStmt = db.prepare<[string, string]>(
    `UPDATE mission_tokens SET status = 'revoked', retired_at = ? WHERE mission_id = ? AND status = 'active'`,
  );
  const tokenOfMission = db.prepare<[string, string], TokenRow>(
    `SELECT ${TOKEN_COLUMNS} FROM mission_tokens WHERE mission_id = ? AND id = ?`,
  );
  const revokeOneOfMission = db.prepare<[string, string, string]>(
    `UPDATE mission_tokens SET status = 'revoked', retired_at = ?
     WHERE mission_id = ? AND id = ? AND status = 'active'`,
  );
  // Written only when the stored instant is older than the granularity: one statement,
  // so two concurrent calls write once.
  const markUsed = db.prepare<[string, string, string, string]>(
    `UPDATE mission_tokens SET last_used_at = ?
     WHERE mission_id = ? AND id = ? AND (last_used_at IS NULL OR last_used_at < ?)`,
  );

  function requireToken(id: string): MissionTokenRecord {
    return tokenToRecord(requireRow(tokenById.get(id), 'mission_token', id));
  }

  return {
    async issueToken(input) {
      const id = ctx.newId();
      const now = nowIso(ctx);
      const replacedId = withImmediateTransaction(db, () => {
        const mission = requireMission(input.missionId);
        // The caller checked all of this before it computed the hash, which takes
        // tens of milliseconds: a revocation or a replacement committed meanwhile must
        // not be undone by the insert. Checked again here, in the transaction that writes.
        if (mission.status !== 'active') {
          throw new TokenNotIssuableError('mission-not-active', input.missionId);
        }
        let previous: TokenRow | undefined;
        if (input.replacing !== undefined) {
          const old = tokenById.get(input.replacing);
          if (
            !old ||
            old.mission_id !== input.missionId ||
            old.status !== 'active' ||
            old.name !== input.name
          ) {
            throw new TokenNotIssuableError('token-not-replaceable', input.missionId);
          }
          retireOne.run(now, old.id);
          previous = old;
        } else if (activeOfName.get(input.missionId, input.name)) {
          throw new TokenNotIssuableError('name-taken', input.missionId);
        }
        insertToken.run(
          id,
          input.missionId,
          input.prefix,
          input.hash,
          input.hashAlg,
          input.name,
          input.createdBy,
          now,
          input.expiresAt ?? null,
        );
        return previous?.id ?? null;
      });
      return {
        token: requireToken(id),
        replaced: replacedId === null ? null : requireToken(replacedId),
      };
    },
    async findTokenByPrefix(prefix) {
      const row = tokenByPrefix.get(prefix);
      if (!row) return null;
      return { token: tokenToRecord(row), mission: requireMission(row.mission_id) };
    },
    async listTokens(missionId) {
      return tokensOf.all(missionId).map(tokenToRecord);
    },
    async getToken({ missionId, tokenId }) {
      const row = tokenOfMission.get(missionId, tokenId);
      return row ? tokenToRecord(row) : null;
    },
    async revokeTokens(missionId) {
      return revokeTokensStmt.run(nowIso(ctx), missionId).changes;
    },
    async revokeToken({ missionId, tokenId }) {
      const changed = revokeOneOfMission.run(nowIso(ctx), missionId, tokenId).changes;
      return changed === 1 ? requireToken(tokenId) : null;
    },
    async markTokenUsed({ missionId, tokenId }, granularitySeconds) {
      const stale = new Date(ctx.clock.now().getTime() - granularitySeconds * MS_PER_SECOND);
      return markUsed.run(nowIso(ctx), missionId, tokenId, stale.toISOString()).changes === 1;
    },
  };
}

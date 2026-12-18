/**
 * "Rotate token", and what a presented token is worth (spec §0 "Mission token", §7.8). The
 * mission service delegates both here; making, replacing and revoking the tokens of a mission
 * by name is the `MissionTokenService`'s (`token-service.ts`).
 */
import type { Subject } from '../authority';
import { TokenNotIssuableError } from '../store/errors';
import { isKeyExpired } from '../../lib/missions/token-expiry';
import { personalKeyName } from '../../lib/missions/token-name';
import type { MissionRecord, MissionTokenRecord } from '../store/types';
import { bearerMatches, mintMissionToken, prefixOfBearer, type TokenMinter } from './token';
import { issueNamedToken } from './named-token';
import type { IssuedSecret } from './token-issuer';
import type { MissionLookups } from './mission-lookups';
import type {
  MissionServiceDeps,
  IssueOptions,
  RotateResult,
  VerifiedToken,
  TokenVerification,
} from './mission-views';

export class MissionTokens {
  private readonly mint: TokenMinter;

  constructor(
    private readonly deps: MissionServiceDeps,
    private readonly lookups: MissionLookups,
  ) {
    this.mint = deps.mint ?? mintMissionToken;
  }

  /**
   * "Rotate token": the user's own key of the mission, the token named `key of <email>`
   * (`personalKeyName`), is replaced under its name — same mission, same mission log, same
   * budget (spec §7.8) — or made when none of that name works. Every other token is
   * untouched. Anyone who reaches the mission may.
   *
   * Through the `vaubaan` plugin (`options.issuedBy`) only a mission that very
   * mission issued is rotated: the new token is handed to the caller, so
   * rotating a mission the human issued — wider, perhaps with a gate they
   * opened — would hand an agent an authority nobody issued to it
   * (docs/spec/vaubaan-gateway.md §6). The human rotates any of their missions
   * in the interface.
   */
  async rotate(
    user: Subject,
    missionId: string,
    options: IssueOptions = {},
  ): Promise<RotateResult> {
    const mission = await this.lookups.reachedMission(user, missionId);
    if (!mission) return { ok: false, reason: 'not-found' };
    if (options.issuedBy && mission.issuedByMissionId !== options.issuedBy.missionId) {
      return { ok: false, reason: 'not-issued-by-mission' };
    }
    const state = await this.lookups.stateOf(mission);
    if (state.kind !== 'active') return { ok: false, reason: 'inactive', state: state.kind };
    const person = await this.deps.store.users.getById(user.id);
    if (!person) return { ok: false, reason: 'not-found' };
    const name = personalKeyName(person.email);
    const current = (await this.deps.store.missions.listTokens(mission.id)).find(
      (t) => t.status === 'active' && t.name === name,
    );

    let token: IssuedSecret;
    try {
      token = await issueNamedToken(
        { store: this.deps.store, mint: this.mint, clock: this.deps.clock },
        {
          missionId: mission.id,
          name,
          actorUserId: user.id,
          ...(current ? { replacing: current.id } : {}),
          viaMissionId: options.issuedBy?.missionId ?? null,
        },
      );
    } catch (err) {
      // Revoked while the hash was computed: the store refused the insert.
      if (!(err instanceof TokenNotIssuableError)) throw err;
      return {
        ok: false,
        reason: 'inactive',
        state: await this.lookups.stateAfterRefusal(mission.id),
      };
    }
    this.deps.logger.info('mission token rotated', {
      mission_id: mission.id,
      token_prefix: token.prefix,
      issued_by_mission_id: options.issuedBy?.missionId ?? null,
    });
    return {
      ok: true,
      mission,
      token: { secret: token.secret, prefix: token.prefix },
      kit: await this.lookups.kitOf(mission, { secret: token.secret }),
    };
  }

  /**
   * Resolves a presented Bearer: prefix lookup, the comparison with the stored
   * SHA-256 digest, then what the token is worth at this instant
   * (`standingOf`). A malformed Bearer, an unknown prefix and a wrong secret
   * are the same answer (`unknown`).
   */
  async verifyToken(bearer: string): Promise<TokenVerification> {
    const prefix = prefixOfBearer(bearer);
    if (!prefix) return { outcome: 'unknown' };
    const found = await this.deps.store.missions.findTokenByPrefix(prefix);
    if (!found) return { outcome: 'unknown' };
    if (!bearerMatches(found.token, bearer)) return { outcome: 'unknown' };
    return this.standingOf(found);
  }

  /**
   * The one place that says whether a token whose secret matched authenticates
   * (spec §0 "Mission token"), read from the store on every call:
   *
   *   - the row must be `active` (a replacement and any revocation retire it);
   *   - the token's own expiry, when one was chosen, must not be reached
   *     (`isKeyExpired`: refused from the instant of `expires_at` on). `null`
   *     never expires. Nothing is written: the row stays `active`, the mission
   *     and every other token are untouched.
   *
   * Nothing about the user who made it is asked: a token keeps working when they lose
   * access or are deactivated (ADR a-mission-is-reached-through-its-accounts-and-a-token-
   * is-a-name). Whether the mission serves is the door's next question.
   *
   * The record (and its hash) stops here: the door gets the id, the prefix and the name.
   */
  private standingOf(found: {
    readonly token: MissionTokenRecord;
    readonly mission: MissionRecord;
  }): TokenVerification {
    const { mission } = found;
    const record = found.token;
    const token: VerifiedToken = { id: record.id, prefix: record.prefix, name: record.name };
    if (record.status !== 'active') {
      return { outcome: 'retired', reason: record.status, mission, token };
    }
    if (record.expiresAt !== null && isKeyExpired(record.expiresAt, this.deps.clock.now())) {
      return { outcome: 'retired', reason: 'expired', expiredAt: record.expiresAt, mission, token };
    }
    return { outcome: 'verified', mission, token };
  }
}

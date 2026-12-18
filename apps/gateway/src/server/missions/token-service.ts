/**
 * `MissionTokenService` — the named tokens of a mission (spec §0 "Mission token", §7.9 bis;
 * ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 * A token is a name, a mission and an optional expiry. Every call through the execution door
 * is attributed to the name of the token it presented. A name is unique among the mission's
 * working tokens; "Replace key" keeps it.
 *
 * Who may do what: anyone who reaches the mission (`reaches`: an active user of every account
 * it holds) reads its tokens, makes one under a new name, replaces one and revokes one. The
 * user who made a token is kept (`created_by`), as information: a token keeps working when
 * they lose access or are deactivated, until a user who reaches the mission revokes or
 * replaces it, its own expiry, or the end of the mission.
 *
 * The secret of a new token is in the result of the act that made it, once: no method of this
 * service (nor any row of the store, which keeps a hash) can give it back.
 *
 * Every token of a mission shares its resources, its policy and its ONE budget (spec §3.2):
 * nothing here touches a counter. "Does not exist" and "not reached" are one answer
 * (`not-found`).
 */
import type { MissionLogEventDetails } from '@vaubaan/shared';

import type { Subject } from '../authority';
import type { MissionState } from '../budget';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { TokenNotIssuableError } from '../store/errors';
import { toIso, type Clock } from '../store/clock';
import type { MissionRecord, MissionTokenRecord, UserRecord } from '../store/types';
import type { BootstrapKit } from './bootstrap-kit';
import type { MissionService, RevealedToken } from './mission-service';
import { mintMissionToken, type TokenMinter } from './token';
import { issueNamedToken } from './named-token';
import type { IssuedSecret } from './token-issuer';
import { parseTokenName } from '../../lib/missions/token-name';
import { parseKeyExpiry } from '../../lib/missions/token-expiry';

export interface MissionTokenServiceDeps {
  readonly store: Pick<Store, 'missions' | 'users' | 'missionLogs' | 'auditWriter'>;
  /** Who reaches a mission, its state now, its kit, the missions it prepared. */
  readonly missions: Pick<MissionService, TokenReads>;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Tests inject a deterministic minter; production stores the SHA-256 digest. */
  readonly mint?: TokenMinter;
}

export interface TokenView {
  readonly id: string;
  /** Public lookup prefix; the secret is never part of any view. */
  readonly prefix: string;
  /** What the token is called: unique among the mission's working tokens. */
  readonly name: string;
  readonly created_at: string;
  /** Who made it (an email, or an id when the user row is gone): information only. */
  readonly created_by: string;
  /** The last call the door authenticated with it, to the minute; `null`: never used. */
  readonly last_used_at: string | null;
  /** Its own expiry, chosen when it was made or replaced; `null`: never expires. */
  readonly expires_at: string | null;
}

export interface MissionTokens {
  readonly mission: { readonly id: string; readonly name: string };
  /** The tokens that work now, oldest first. */
  readonly tokens: readonly TokenView[];
  /** Tokens can be made now: the mission serves calls (revoking one: always). */
  readonly issuable: boolean;
  /** Missions it prepared not revoked yet, that "Stop this mission" offers. */
  readonly prepared_active: number;
}

type NotFound = { readonly ok: false; readonly reason: 'not-found' };
type TokenReads = 'access' | 'stateOf' | 'stateAfterRefusal' | 'kitOf' | 'preparedOpen';
/** The expiry given to a new key is not a date, or not after now (`parseKeyExpiry`). */
type InvalidExpiry = {
  readonly ok: false;
  readonly reason: 'invalid-expiry';
  readonly problem: string;
};

/**
 * What a person chooses for a key they make or replace: its own expiry, as sent
 * (`parseKeyExpiry` judges it). Absent or `null`: the key never expires.
 */
export interface KeyChoices {
  readonly expiresAt?: unknown;
}
type Inactive = {
  readonly ok: false;
  readonly reason: 'inactive';
  readonly state: MissionState['kind'];
};

export type IssuedTokenResult =
  | {
      readonly ok: true;
      readonly mission: { readonly id: string; readonly name: string };
      readonly token: RevealedToken;
      readonly kit: BootstrapKit;
      /** A token of that name was replaced (a rotation), not a new name. */
      readonly rotated: boolean;
    }
  | NotFound
  | Inactive
  | InvalidExpiry;

export type NamedTokenResult =
  | IssuedTokenResult
  | { readonly ok: false; readonly reason: 'invalid-name'; readonly problem: string }
  | { readonly ok: false; readonly reason: 'name-taken' };

export type ReplaceTokenResult =
  | IssuedTokenResult
  /** Not a working token of this mission (revoked or replaced already). */
  | { readonly ok: false; readonly reason: 'not-replaceable' };

export type RevokeTokenResult =
  { readonly ok: true; readonly token_id: string; readonly already: boolean } | NotFound;

export class MissionTokenService {
  private readonly mint: TokenMinter;

  constructor(private readonly deps: MissionTokenServiceDeps) {
    this.mint = deps.mint ?? mintMissionToken;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Read
  // ───────────────────────────────────────────────────────────────────────────

  /** The working tokens of a mission, for a user who reaches it. */
  async tokens(user: Subject, missionId: string): Promise<MissionTokens | null> {
    const access = await this.deps.missions.access(user, missionId);
    if (!access) return null;
    const { mission } = access;
    const users = new UserNames(this.deps.store.users);
    const active = (await this.deps.store.missions.listTokens(mission.id)).filter(
      (token) => token.status === 'active',
    );
    const tokens: TokenView[] = [];
    for (const token of active) tokens.push(await tokenView(token, users));
    const state = await this.deps.missions.stateOf(mission);
    return {
      mission: { id: mission.id, name: mission.name },
      tokens,
      issuable: state.kind === 'active',
      prepared_active: (await this.deps.missions.preparedOpen(user, mission.id)).length,
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Make, replace, revoke
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * A token under a new name (spec §0), on a mission that serves calls. The secret is in this
   * result only: whoever made it hands it to the agent or the machine.
   */
  async createToken(
    user: Subject,
    missionId: string,
    rawName: unknown,
    choices: KeyChoices = {},
  ): Promise<NamedTokenResult> {
    const access = await this.deps.missions.access(user, missionId);
    if (!access) return { ok: false, reason: 'not-found' };
    const { mission } = access;
    const name = parseTokenName(rawName);
    if (!name.ok) return { ok: false, reason: 'invalid-name', problem: name.problem };
    const state = await this.deps.missions.stateOf(mission);
    if (state.kind !== 'active') return { ok: false, reason: 'inactive', state: state.kind };
    const expiry = parseKeyExpiry(choices.expiresAt, this.deps.clock.now());
    if (!expiry.ok) return { ok: false, reason: 'invalid-expiry', problem: expiry.problem };
    if (await this.activeNamed(mission.id, name.value)) return { ok: false, reason: 'name-taken' };

    let issued: IssuedSecret;
    try {
      issued = await this.issue({
        missionId: mission.id,
        name: name.value,
        actorUserId: user.id,
        expiresAt: expiry.value,
      });
    } catch (err) {
      if (!(err instanceof TokenNotIssuableError)) throw err;
      // Two creations of one name at the same instant: the store kept one.
      if (err.reason === 'name-taken') return { ok: false, reason: 'name-taken' };
      return this.notIssued(mission.id, err);
    }
    this.deps.logger.info('mission token created', {
      mission_id: mission.id,
      token_name: name.value,
      token_prefix: issued.prefix,
      actor_id: user.id,
    });
    return this.revealed(mission, issued, false);
  }

  /**
   * "Replace key" (spec §7.8): the token is retired and a new one of the same name issued, in
   * ONE store transaction — the old key stops working at once, there is no instant at which
   * the name is free, and no grace period. One administrative entry (`mission-rotated`, the
   * old prefix before, the new one after) and one `rotation` event.
   */
  async replaceToken(
    user: Subject,
    missionId: string,
    tokenId: string,
    choices: KeyChoices = {},
  ): Promise<ReplaceTokenResult> {
    const access = await this.deps.missions.access(user, missionId);
    if (!access) return { ok: false, reason: 'not-found' };
    const { mission } = access;
    // A token of another mission reads as missing: the key carries the mission.
    const old = await this.deps.store.missions.getToken({ missionId: mission.id, tokenId });
    if (!old) return { ok: false, reason: 'not-found' };
    if (old.status !== 'active') return { ok: false, reason: 'not-replaceable' };
    const state = await this.deps.missions.stateOf(mission);
    if (state.kind !== 'active') return { ok: false, reason: 'inactive', state: state.kind };
    // The new key's own expiry: the old one's is not carried over.
    const expiry = parseKeyExpiry(choices.expiresAt, this.deps.clock.now());
    if (!expiry.ok) return { ok: false, reason: 'invalid-expiry', problem: expiry.problem };

    let issued: IssuedSecret;
    try {
      issued = await this.issue({
        missionId: mission.id,
        name: old.name,
        actorUserId: user.id,
        replacing: old.id,
        expiresAt: expiry.value,
      });
    } catch (err) {
      if (!(err instanceof TokenNotIssuableError)) throw err;
      // Revoked or replaced meanwhile by another tab: nothing was written.
      if (err.reason === 'token-not-replaceable') return { ok: false, reason: 'not-replaceable' };
      return this.notIssued(mission.id, err);
    }
    this.deps.logger.info('mission token replaced', {
      mission_id: mission.id,
      token_name: old.name,
      token_prefix: issued.prefix,
      replaced_prefix: old.prefix,
      actor_id: user.id,
    });
    return this.revealed(mission, issued, true);
  }

  /**
   * Revokes one token on its own: the others keep working, the mission and its budget are
   * untouched (spec §7.9 bis). Idempotent: a token already retired is `already`.
   */
  async revokeToken(user: Subject, missionId: string, tokenId: string): Promise<RevokeTokenResult> {
    const access = await this.deps.missions.access(user, missionId);
    if (!access) return { ok: false, reason: 'not-found' };
    const { mission } = access;
    // A token of another mission reads as missing: same answer as an unknown id.
    const token = await this.deps.store.missions.getToken({ missionId: mission.id, tokenId });
    if (!token) return { ok: false, reason: 'not-found' };
    const revoked = await this.deps.store.missions.revokeToken({
      missionId: mission.id,
      tokenId: token.id,
    });
    if (!revoked) return { ok: true, token_id: token.id, already: true };
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'mission-token-revoked',
      object: { type: 'mission', id: mission.id },
      before: { token_prefix: revoked.prefix, holder: revoked.name },
      after: { status: 'revoked' },
    });
    await this.recordEvent(mission.id, user.id, {
      kind: 'revocation',
      details: { tokens_revoked: 1, token_prefix: revoked.prefix, holder: revoked.name },
    });
    this.deps.logger.info('mission token revoked', {
      mission_id: mission.id,
      token_prefix: revoked.prefix,
      actor_id: user.id,
    });
    return { ok: true, token_id: revoked.id, already: false };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internals
  // ───────────────────────────────────────────────────────────────────────────

  private issue(input: {
    readonly missionId: string;
    readonly name: string;
    readonly actorUserId: string;
    readonly replacing?: string;
    readonly expiresAt: string | null;
  }): Promise<IssuedSecret> {
    return issueNamedToken(
      { store: this.deps.store, mint: this.mint, clock: this.deps.clock },
      { ...input, viaMissionId: null },
    );
  }

  /** What the caller is told when the store refused the insert (`TokenNotIssuableError`). */
  private async notIssued(
    missionId: string,
    refusal: TokenNotIssuableError,
  ): Promise<NotFound | Inactive> {
    if (refusal.reason !== 'mission-not-active') return { ok: false, reason: 'not-found' };
    return {
      ok: false,
      reason: 'inactive',
      state: await this.deps.missions.stateAfterRefusal(missionId),
    };
  }

  private async activeNamed(missionId: string, name: string): Promise<boolean> {
    const tokens = await this.deps.store.missions.listTokens(missionId);
    return tokens.some((t) => t.status === 'active' && t.name === name);
  }

  private async revealed(
    mission: MissionRecord,
    issued: { readonly secret: string; readonly prefix: string },
    rotated: boolean,
  ): Promise<IssuedTokenResult> {
    return {
      ok: true,
      mission: { id: mission.id, name: mission.name },
      token: { secret: issued.secret, prefix: issued.prefix },
      kit: await this.deps.missions.kitOf(mission, { secret: issued.secret }),
      rotated,
    };
  }

  /** Mission log events exist only once the mission log does (born on the first call). */
  private async recordEvent(
    missionId: string,
    actorUserId: string,
    event: Extract<MissionLogEventDetails, { kind: 'revocation' }>,
  ): Promise<void> {
    const missionLog = await this.deps.store.missionLogs.getByMission(missionId);
    if (!missionLog) return;
    await this.deps.store.missionLogs.recordEvent(missionLog.id, { ...event, actorUserId });
  }
}

/** Users behind the ids of one view, read once each. */
class UserNames {
  private readonly cache = new Map<string, UserRecord | null>();

  constructor(private readonly users: Pick<Store['users'], 'getById'>) {}

  async label(id: string): Promise<string> {
    if (!this.cache.has(id)) this.cache.set(id, await this.users.getById(id));
    return this.cache.get(id)?.email ?? id;
  }
}

async function tokenView(token: MissionTokenRecord, users: UserNames): Promise<TokenView> {
  return {
    id: token.id,
    prefix: token.prefix,
    name: token.name,
    created_at: token.createdAt,
    created_by: await users.label(token.createdBy),
    last_used_at: token.lastUsedAt,
    expires_at: token.expiresAt,
  };
}

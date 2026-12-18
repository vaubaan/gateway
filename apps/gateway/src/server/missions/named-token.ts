/**
 * A named token issued, or one replaced under its name, with its records — the one
 * implementation behind every way a mission gets a token after issuance (spec §7.8, §7.9 bis):
 *
 *   - "Rotate token" (`MissionService.rotate`): the person's own key, `key of <email>`
 *   - a new key under a name, "Replace key" (`MissionTokenService`)
 *
 * The token is minted and stored (a replaced one becomes `rotated` in the same transaction),
 * the administrative entry says `mission-token-issued` for a new name and `mission-rotated`
 * for a replacement, and the mission log records a `rotation` event. The callers keep what
 * differs: who may ask, and what is handed back.
 */
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { TokenMinter } from './token';
import { issueTokenTo, type IssuedSecret } from './token-issuer';

export interface NamedTokenDeps {
  readonly store: Pick<Store, 'missions' | 'missionLogs' | 'auditWriter'>;
  readonly mint: TokenMinter;
  readonly clock: Clock;
}

export interface NamedTokenInput {
  readonly missionId: string;
  readonly name: string;
  /** The user who makes it (information, never a right). */
  readonly actorUserId: string;
  /** The token of that name this one replaces, in the same transaction. */
  readonly replacing?: string;
  /** The mission whose key made the call, when the act comes through the `vaubaan` plugin. */
  readonly viaMissionId: string | null;
  /** The new token's own expiry (`parseKeyExpiry`); absent or `null`: never expires. */
  readonly expiresAt?: string | null;
}

/**
 * Throws `TokenNotIssuableError` when the store refuses the insert (the mission was revoked,
 * the name taken, or the replaced token retired, while the token was being minted): the
 * caller answers what its own read of the mission says then.
 */
export async function issueNamedToken(
  deps: NamedTokenDeps,
  input: NamedTokenInput,
): Promise<IssuedSecret> {
  const { missionId, name, actorUserId, viaMissionId } = input;
  const issued = await issueTokenTo(
    { missions: deps.store.missions, mint: deps.mint },
    {
      missionId,
      name,
      createdBy: actorUserId,
      ...(input.replacing === undefined ? {} : { replacing: input.replacing }),
      expiresAt: input.expiresAt ?? null,
    },
  );
  const previous = issued.replaced;
  await deps.store.auditWriter.write({
    kind: 'admin',
    ts: toIso(deps.clock.now()),
    user_id: actorUserId,
    // A new name is issued; a replacement is a rotation.
    act: previous ? 'mission-rotated' : 'mission-token-issued',
    object: { type: 'mission', id: missionId },
    before: previous ? { token_prefix: previous.prefix } : null,
    after: { token_prefix: issued.prefix, holder: name },
    via_mission_id: viaMissionId,
  });
  const missionLog = await deps.store.missionLogs.getByMission(missionId);
  if (missionLog) {
    await deps.store.missionLogs.recordEvent(missionLog.id, {
      kind: 'rotation',
      details: {
        token_prefix: issued.prefix,
        holder: name,
        replaced_prefix: previous?.prefix ?? null,
      },
      actorUserId,
    });
  }
  return issued;
}

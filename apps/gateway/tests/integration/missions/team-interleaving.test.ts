/**
 * A token is never inserted when the state it was judged against moved while its hash was
 * computed (spec §0 "Mission token"; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name, D5).
 *
 * Making a token is: check who asks, compute a hash, insert. The hash takes time and yields
 * to the event loop, so a revocation of the mission, another token of the same name, or a
 * replacement of the same token can commit between the check and the insert. The insert
 * therefore checks again, in its own transaction.
 *
 * Each test puts the competing act inside the minter: it runs exactly in the window.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GatewayRoot } from '../../../src/server/compose/root';
import { silentLogger } from '../../../src/server/logging';
import {
  MissionTokenService,
  mintMissionToken,
  type MissionDraft,
} from '../../../src/server/missions';
import { systemClock } from '../../../src/server/store';
import type { MissionRecord, UserRecord } from '../../../src/server/store/types';
import { buildTestRoot, seedInstance, type SeededInstance } from './support';
import { labelled } from './labelled';

describe('missions: a token insert that lost the race is refused', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;
  let ada: UserRecord;
  let mission: MissionRecord;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root);
    ({ ada } = seeded);
    const draft: MissionDraft = {
      name: 'Ship the billing page',
      accounts: [
        labelled(root, seeded.github.account, {
          trustLevels: {
            'github.read-code': 'trusting',
            'github.branch-write': 'trusting',
            'github.git-push': 'trusting',
            'github.bulk-file-write': 'trusting',
            'github.create-pr': 'trusting',
            'github.branch-delete': 'trusting',
            'github.force-push': 'trusting',
          },
        }),
      ],
    };
    const issued = await root.missions.service.issue(ada, draft);
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = issued.mission;
  });
  afterEach(async () => {
    await root.close();
  });

  /** A token service whose minter runs `meanwhile` while "the hash is computed". */
  function tokensWhere(meanwhile: () => Promise<unknown>): MissionTokenService {
    return new MissionTokenService({
      store: root.store,
      missions: root.missions.service,
      clock: systemClock,
      logger: silentLogger,
      mint: async () => {
        await meanwhile();
        return mintMissionToken();
      },
    });
  }

  const activeNamed = async (name: string) =>
    (await root.store.missions.listTokens(mission.id)).filter(
      (t) => t.status === 'active' && t.name === name,
    );

  it('the mission revoked while the hash was computed: `inactive`, and no token', async () => {
    const racing = tokensWhere(() => root.missions.service.revoke(ada, mission.id));

    expect(await racing.createToken(ada, mission.id, 'ci runner')).toEqual({
      ok: false,
      reason: 'inactive',
      state: 'revoked',
    });
    const tokens = await root.store.missions.listTokens(mission.id);
    expect(tokens.filter((t) => t.status === 'active')).toEqual([]);
  });

  it('two creations of one name at once: one token, the other is told the name is taken', async () => {
    let raced = false;
    const racing = tokensWhere(async () => {
      if (raced) return;
      raced = true;
      const other = await root.missions.tokens.createToken(ada, mission.id, 'ci runner');
      expect(other.ok).toBe(true);
    });

    expect(await racing.createToken(ada, mission.id, 'ci runner')).toEqual({
      ok: false,
      reason: 'name-taken',
    });
    expect(await activeNamed('ci runner')).toHaveLength(1);
  });

  it('two replacements of one token at once: one new token, the other is told it is not replaceable', async () => {
    const made = await root.missions.tokens.createToken(ada, mission.id, 'ci runner');
    if (!made.ok) throw new Error('expected a token');
    const [row] = await activeNamed('ci runner');
    let raced = false;
    const racing = tokensWhere(async () => {
      if (raced) return;
      raced = true;
      const other = await root.missions.tokens.replaceToken(ada, mission.id, row!.id);
      expect(other.ok).toBe(true);
    });

    expect(await racing.replaceToken(ada, mission.id, row!.id)).toEqual({
      ok: false,
      reason: 'not-replaceable',
    });
    expect(await activeNamed('ci runner')).toHaveLength(1);
  });

  it('nothing happened meanwhile: the token is issued, as before', async () => {
    const calm = tokensWhere(async () => undefined);
    const result = await calm.createToken(ada, mission.id, 'ci runner');
    expect(result.ok).toBe(true);
    expect(await activeNamed('ci runner')).toHaveLength(1);
  });
});

/**
 * Missions end to end inside the process (spec §10 "integration on an
 * ephemeral instance"): the composition root on the `:memory:` store, real
 * plugin catalogs and their macro-actions, accounts and resources seeded through the
 * repositories. Issue → the token verifies → rotate → the old token is
 * refused → revoke → `mission-revoked`. A mission picks labels of its accounts and holds
 * no right of its own (ADR each-label-carries-its-rights-a-mission-picks-labels).
 */
import { checkMissionActive } from '@vaubaan/gateway-core';
import { digestApiKey } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import type { GatewayRoot } from '../../../src/server/compose/root';
import { loadMissionContext } from '../../../src/server/execution/mission-context';
import { MissionService, type MissionDraft } from '../../../src/server/missions';
import { seedAccount } from '../../support/missions/testing';
import { ManualClock } from '../../../src/server/store/clock';
import { portedRights, rightsAtTrustLevels, rightsOfType } from '../../support/store/labels';
import { agePastStaleGrace } from '../../support/store/testing';
import { branchRef, syncGithubBranches } from '../../support/accounts/github';
import { labelled, rightsOn, sortInto } from './labelled';
import { ADA, buildTestRoot, seedInstance, type SeededInstance } from './support';

/**
 * Read and propose at Trusting: reads, pushes and pull requests run freely,
 * a force-push or a branch delete asks first.
 */
const DEVELOPER_TRUST_LEVELS = {
  'github.read-code': 'trusting',
  'github.branch-write': 'trusting',
  'github.git-push': 'trusting',
  'github.bulk-file-write': 'trusting',
  'github.create-pr': 'trusting',
  'github.branch-delete': 'trusting',
  'github.force-push': 'trusting',
} as const;
/** What the former Supabase `staging-developer` preset stood for: query, change data, schema and functions. */
const SUPABASE_STAGING_TRUST_LEVELS = {
  'supabase.read-data': 'trusting',
  'supabase.storage-object-read': 'trusting',
  'supabase.storage-signed-url-read': 'trusting',
  'supabase.functions-read': 'trusting',
  'supabase.auth-read-users': 'trusting',
  'supabase.read-managed-schemas': 'trusting',
  'supabase.bulk-row-write': 'trusting',
  'supabase.storage-object-write-one': 'trusting',
  'supabase.storage-bulk-object-write': 'trusting',
  'supabase.auth-user-write-one': 'trusting',
  'supabase.auth-user-credential-write': 'trusting',
  'supabase.auth-generate-link': 'trusting',
  'supabase.migration-write': 'trusting',
  'supabase.policy-write': 'trusting',
  'supabase.extension-write': 'trusting',
  'supabase.bucket-write': 'trusting',
  'supabase.functions-body-write': 'trusting',
  'supabase.functions-deploy': 'trusting',
  'supabase.function-secret-write': 'trusting',
} as const;
/** Watch and deploy on Vercel at Trusting. */
const VERCEL_DEVELOPER_TRUST_LEVELS = {
  'vercel.read-project': 'trusting',
  'vercel.read-deployment': 'trusting',
  'vercel.read-env-var': 'trusting',
  'vercel.firewall-read': 'trusting',
  'vercel.deploy': 'trusting',
  'vercel.fetch-deployment-url': 'trusting',
  'vercel.mint-bypass-token': 'trusting',
} as const;

/** The GitHub account's repository, and its branches: `main` the default one. */
const REPO = 'acme/app';
const BRANCHES = ['main', 'web', 'infra'];
const branch = (name: string): string => branchRef(REPO, name);

describe('missions: issue, rotate, revoke', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;
  let missions: MissionService;
  /** The GitHub account's label `work`: every branch, read and propose at Trusting. */
  let work: ReturnType<typeof labelled>;

  beforeEach(async () => {
    root = await buildTestRoot();
    // GitHub 6.0.0's shape: the repository is the root, its branches the resources labels hold.
    seeded = await seedInstance(root, ADA.issuer, {
      github: { repository: REPO, branches: BRANCHES },
    });
    missions = root.missions.service;
    work = labelled(root, seeded.github.account, { trustLevels: DEVELOPER_TRUST_LEVELS });
  });
  afterEach(async () => {
    await root.close();
  });

  function githubDraft(overrides: Partial<MissionDraft> = {}): MissionDraft {
    return {
      name: 'Ship the billing page',
      accounts: [work],
      ...overrides,
    };
  }

  /** The action ids of `work`'s rights, as the trust levels prefilled them, ported. */
  function workRights(): string[] {
    const github = root.registry.get('github');
    if (!github) throw new Error('github is not registered');
    return Object.keys(
      portedRights(rightsAtTrustLevels(catalogOfPlugin(github.plugin), DEVELOPER_TRUST_LEVELS)),
    );
  }
  const labelId = (accountId: string, name: string) =>
    root.store.accountSorting.sortingOf(accountId).labels.find((l) => l.name === name)?.id;
  const tokenOf = (prefix: string) => ({
    id: 'token',
    prefix,
    name: 'test',
  });

  async function issued(draft: MissionDraft = githubDraft(), user = seeded.ada) {
    const result = await missions.issue(user, draft);
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return result;
  }

  it('issue → token verifies → rotate → old token refused → revoke → mission-revoked', async () => {
    const first = await issued();
    expect(first.token.secret).toMatch(/^vbn_live_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}$/);

    const verified = await missions.verifyToken(first.token.secret);
    if (verified.outcome !== 'verified') throw new Error('expected a verified token');
    expect(verified.mission.id).toBe(first.mission.id);
    // The door gets the token's id, prefix and name, never the stored hash.
    expect(Object.keys(verified.token).sort()).toEqual(['id', 'name', 'prefix']);
    // A mission is born with one key, named after its creator.
    expect(verified.token.name).toBe(`key of ${seeded.ada.email}`);
    expect(verified.token.prefix).toBe(first.token.prefix);
    const ctx = await loadMissionContext(
      root.store,
      verified.mission,
      verified.token,
      [],
      () => null,
    );
    expect(checkMissionActive(ctx)).toBeNull();

    const rotated = await missions.rotate(seeded.ada, first.mission.id);
    if (!rotated.ok) throw new Error('rotate refused');
    expect(rotated.token.secret).not.toBe(first.token.secret);
    expect(rotated.mission.id).toBe(first.mission.id);

    const old = await missions.verifyToken(first.token.secret);
    expect(old).toMatchObject({ outcome: 'retired', reason: 'rotated' });
    const fresh = await missions.verifyToken(rotated.token.secret);
    expect(fresh.outcome).toBe('verified');

    const revoked = await missions.revoke(seeded.ada, first.mission.id);
    expect(revoked).toMatchObject({ ok: true, tokensRevoked: 1 });

    const after = await missions.verifyToken(rotated.token.secret);
    expect(after).toMatchObject({ outcome: 'retired', reason: 'revoked' });
    if (after.outcome !== 'retired') throw new Error('expected a retired token');
    const refusal = checkMissionActive(
      await loadMissionContext(root.store, after.mission, after.token, [], () => null),
    );
    expect(refusal).toMatchObject({ code: 'mission-revoked' });
    // The token replaced by rotation stays what it was: replaced, not revoked.
    expect(await missions.verifyToken(first.token.secret)).toMatchObject({ reason: 'rotated' });
  });

  it('answers the same for a malformed bearer, an unknown prefix and a wrong secret', async () => {
    const { token } = await issued();
    const wrongSecret = `vbn_live_${token.prefix}_${'x'.repeat(32)}`;
    for (const bearer of ['', 'Bearer x', `vbn_live_ZZZZZZZZ_${'y'.repeat(32)}`, wrongSecret]) {
      expect(await missions.verifyToken(bearer)).toEqual({ outcome: 'unknown' });
    }
  });

  it('persists the labels picked and the rights they carry now: no right of its own, no preset', async () => {
    const { mission, preview } = await issued();
    expect(mission.creatorUserId).toBe(seeded.ada.id);
    expect(mission.accounts).toEqual([
      {
        accountId: seeded.github.account.id,
        labelIds: [labelId(seeded.github.account.id, 'work')],
      },
    ]);
    // Every right of the label, read from it: at Trusting, none of the two macro-actions is left out.
    expect(mission.lines.map((e) => e.riskId).sort()).toEqual(workRights().sort());
    expect(mission.lines.map((e) => e.riskId).sort()).toEqual(
      (preview.accounts[0]?.labels[0]?.rights ?? []).map((e) => e.risk_id).sort(),
    );
    expect(mission.lines.every((e) => e.quota >= 1)).toBe(true);
    expect(JSON.stringify(mission)).not.toContain('preset');
  });

  it('a branch the rules put in a picked label later is reached at the next call, nothing written into the mission; a stale one keeps its label', async () => {
    const accountId = seeded.github.account.id;
    const { mission, token, kit } = await issued();
    expect(kit.agent_instructions).toContain(
      "a resource the account's rules put in it later is reached too",
    );
    // The audit of the issuance records the labels picked, so the width is on record.
    const issuedEntries = await root.store.audit.list({ kind: 'admin', act: 'mission-issued' });
    expect(
      issuedEntries.map((e) => e.kind === 'admin' && (e.after as { accounts: unknown }).accounts),
    ).toContainEqual([{ account_id: accountId, label_ids: [labelId(accountId, 'work')] }]);

    // Discovery finds a new branch, another vanishes.
    agePastStaleGrace(root.store, accountId); // past the grace of a fresh row
    await syncGithubBranches(root.store, accountId, REPO, ['main', 'infra', 'new']);

    // The door reads the label at every request: the new one is reached, and the stale one
    // keeps its label (risk model §8: the service says it is gone).
    const reloaded = await root.store.missions.getById(mission.id);
    expect(reloaded?.accounts).toEqual(mission.accounts);
    const ctx = await loadMissionContext(
      root.store,
      reloaded!,
      tokenOf(token.prefix),
      [],
      () => null,
    );
    expect(ctx.resources.map((r) => r.ref).sort()).toEqual([
      branch('infra'),
      branch('main'),
      branch('new'),
      branch('web'),
    ]);
    const detail = await missions.get(seeded.ada, mission.id);
    expect(detail?.accounts[0]?.labels.map((l) => l.name)).toEqual(['work']);
    expect(detail?.accounts[0]?.resources.map((r) => r.ref).sort()).toEqual([
      branch('infra'),
      branch('main'),
      branch('new'),
      branch('web'),
    ]);
    expect(detail?.kit?.agent_instructions).toContain(branch('new'));

    // A user's page of the account says it; a copy picks the same label.
    const onAccount = await missions.onAccount(seeded.ada, accountId);
    expect(onAccount.find((m) => m.id === mission.id)?.labels).toEqual(['work']);
    const copy = await missions.duplicate(seeded.ada, mission.id);
    if (!copy.ok) throw new Error('duplicate refused');
    expect(copy.mission.accounts).toEqual(mission.accounts);
  });

  it('keeps a resource that turned stale in the detail and the kit, like the door does', async () => {
    const { mission, token } = await issued();
    agePastStaleGrace(root.store, seeded.github.account.id); // past the grace of a fresh row
    await syncGithubBranches(root.store, seeded.github.account.id, REPO, ['main', 'infra']);
    const ctx = await loadMissionContext(
      root.store,
      mission,
      tokenOf(token.prefix),
      [],
      () => null,
    );
    const reachable = ctx.resources.map((r) => r.ref).sort();
    expect(reachable).toEqual([branch('infra'), branch('main'), branch('web')]);
    const detail = await missions.get(seeded.ada, mission.id);
    expect(detail?.accounts[0]?.resources.map((r) => r.ref).sort()).toEqual(reachable);
    expect(detail?.kit?.agent_instructions).toContain(`\`${branch('web')}\``);
  });

  it('a label reaches a hidden resource and a stale one; the issuance context flags both', async () => {
    const accountId = seeded.github.account.id;
    const listed = await root.store.accounts.listResources(accountId);
    const idOf = (ref: string) => listed.find((r) => r.ref === ref)?.id ?? '';
    await root.store.accounts.setResourceHidden(idOf(branch('infra')), true);
    // Discovery no longer returns the branch web: it turns stale, it is not deleted.
    agePastStaleGrace(root.store, accountId); // past the grace of a fresh row
    await syncGithubBranches(root.store, accountId, REPO, ['main', 'infra']);

    const context = await missions.issuanceContext(seeded.ada);
    const github = context.find((c) => c.id === accountId);
    expect(github?.resources.map((r) => [r.ref, r.hidden, r.stale]).sort()).toEqual([
      [branch('infra'), true, false],
      [branch('main'), false, false],
      [branch('web'), false, true],
    ]);

    // Hiding is a user's listing preference: the label still reaches the branch infra; a stale
    // resource keeps its label (risk model §8).
    const { mission } = await issued();
    const detail = await missions.get(seeded.ada, mission.id);
    expect(detail?.accounts[0]?.resources.map((r) => r.ref).sort()).toEqual([
      branch('infra'),
      branch('main'),
      branch('web'),
    ]);
  });

  describe('a token row of another algorithm', () => {
    it('an argon2id row of an earlier build matches nothing (migration 0027 revoked them)', async () => {
      const { token } = await issued();
      root.store.db
        .prepare("UPDATE mission_tokens SET hash = ?, hash_alg = 'argon2id' WHERE prefix = ?")
        .run('$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA', token.prefix);
      expect(await missions.verifyToken(token.secret)).toEqual({ outcome: 'unknown' });
    });

    it('a row naming an algorithm nobody knows matches nothing', async () => {
      const { token } = await issued();
      root.store.db
        .prepare("UPDATE mission_tokens SET hash_alg = 'plain', hash = ? WHERE prefix = ?")
        .run(token.secret, token.prefix);
      expect(await missions.verifyToken(token.secret)).toEqual({ outcome: 'unknown' });
    });
  });

  it('stores the hash and the prefix, never the secret; audits the issuance without it', async () => {
    const { mission, token } = await issued();
    const [row] = await root.store.missions.listTokens(mission.id);
    expect(row).toMatchObject({ prefix: token.prefix, hashAlg: 'sha256', status: 'active' });
    expect(row?.hash).toBe(digestApiKey(token.secret));
    expect(row?.hash).not.toContain(token.secret.slice(-32));

    const audit = await root.store.audit.list({ kind: 'admin' });
    const entry = audit.find((e) => e.kind === 'admin' && e.act === 'mission-issued');
    expect(entry).toMatchObject({
      user_id: seeded.ada.id,
      object: { type: 'mission', id: mission.id },
    });
    // The audit is immutable: its payload is pinned, snake_case domain shapes
    // only, never the store's camelCase record.
    expect(entry?.kind === 'admin' && entry.after).toEqual({
      name: 'Ship the billing page',
      accounts: [
        {
          account_id: seeded.github.account.id,
          label_ids: [labelId(seeded.github.account.id, 'work')],
        },
      ],
      // The rights the labels carried at issuance, so the width is on record.
      policy: mission.lines.map((e) => ({
        holding_id: e.holdingId,
        risk_id: e.riskId,
        quota: e.quota,
        gate: e.gate,
        period_seconds: e.periodSeconds,
      })),
      token_prefix: token.prefix,
    });
    expect(mission.lines).toHaveLength(workRights().length);
    expect(JSON.stringify(entry)).not.toMatch(/accountId|resourceScope|resourceIds|riskId/);
    const secretPart = token.secret.slice(-32);
    expect(JSON.stringify(audit)).not.toContain(secretPart);
    const dump = root.store.db
      .prepare<[], { hash: string; prefix: string }>('SELECT hash, prefix FROM mission_tokens')
      .all();
    expect(JSON.stringify(dump)).not.toContain(secretPart);
  });

  it('writes nothing when the draft is refused, and names every reason', async () => {
    const result = await missions.issue(
      seeded.ada,
      githubDraft({
        name: ' ',
        accounts: [{ account_id: seeded.github.account.id, labels: ['work', 'no-such-label'] }],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'refused') throw new Error('expected a refusal');
    expect(result.preview.issues.map((i) => i.code).sort()).toEqual([
      'name-missing',
      'unknown-label',
    ]);
    expect(await root.store.missions.listForCreator(seeded.ada.id)).toEqual([]);
  });

  it('refuses a mission on an account the creator holds no authority on', async () => {
    const result = await missions.issue(seeded.bob, githubDraft());
    if (result.ok || result.reason !== 'refused') throw new Error('expected a refusal');
    expect(result.preview.issues.map((i) => i.code)).toEqual(['account-unknown']);
    expect(await missions.issuanceContext(seeded.bob)).toEqual([]);
  });

  it('lets a user added to the account issue, and stops once removed from it', async () => {
    await root.store.accountUsers.add(seeded.github.account.id, seeded.bob.id);
    expect((await missions.issue(seeded.bob, githubDraft())).ok).toBe(true);
    await root.store.accountUsers.remove(seeded.github.account.id, seeded.bob.id);
    expect((await missions.issue(seeded.bob, githubDraft())).ok).toBe(false);
  });

  it('issues a three-account mission, each account with its own labels and rights', async () => {
    sortInto(root, seeded.github.account, {
      app: { when: ['name main'], with: { trustLevels: { 'github.read-code': 'careful' } } },
    });
    const result = await issued({
      name: 'Three services',
      accounts: [
        { account_id: seeded.github.account.id, labels: ['app'] },
        labelled(
          root,
          seeded.supabase.account,
          { trustLevels: SUPABASE_STAGING_TRUST_LEVELS },
          { name: 'staging', when: ['env staging'] },
        ),
        // A label of projects offers the project's actions only (risk model §4.7): Deploy's
        // `vercel.deploy` acts on an environment, never effective on it, and is not given.
        labelled(root, seeded.vercel.account, {
          rights: rightsOfType(
            rightsOn(root, seeded.vercel.account, { trustLevels: VERCEL_DEVELOPER_TRUST_LEVELS }),
            root.registry.get('vercel')!.plugin,
            'project',
          ),
        }),
      ],
    });
    const services = result.mission.lines.map((e) => e.riskId.split(/[.[]/)[0]);
    expect(new Set(services)).toEqual(new Set(['github', 'supabase', 'vercel']));
    // Each account's labels carry its own service's rights, all of them in the mission.
    expect(
      result.preview.accounts.map((c) => c.labels.reduce((n, l) => n + l.rights.length, 0)),
    ).toEqual(['github', 'supabase', 'vercel'].map((p) => services.filter((q) => q === p).length));
    for (const [index, service] of ['github', 'supabase', 'vercel'].entries()) {
      const rights = result.preview.accounts[index]?.labels.flatMap((l) => l.rights) ?? [];
      expect(rights.length, service).toBeGreaterThan(0);
      expect(
        rights.every((e) => e.risk_id.startsWith(service)),
        service,
      ).toBe(true);
    }
    // Careful on Read: the label's branches only. A label decides its level's permissions:
    // the repository's reads (`read-meta`) and the global search sit at root, not in it.
    expect(
      result.preview.accounts[0]?.labels[0]?.rights.map((e) => [e.risk_id, e.gate]).sort(),
    ).toEqual([['github.read-code', 'auto']]);
    // vercel is SDK 6: a label offers the actions of its type only (risk model §4.7), so the
    // preview and the mission's lines are the same rights, and none is qualified by an
    // environment any more (the environment is a resource under the project).
    const vercelLines = result.mission.lines
      .map((e) => e.riskId)
      .filter((id) => id.startsWith('vercel'));
    expect(
      (result.preview.accounts[2]?.labels.flatMap((l) => l.rights) ?? [])
        .map((e) => e.risk_id)
        .sort(),
    ).toEqual([...vercelLines].sort());
    expect(vercelLines.some((id) => id.startsWith('vercel['))).toBe(false);
    expect(result.kit.agent_instructions).toContain(`\`${branch('main')}\``);
    expect(result.kit.agent_instructions).not.toContain(`\`${branch('web')}\``);
  });

  it('duplicates a mission: same labels, its own token and counters, source untouched', async () => {
    const source = await issued(githubDraft({}));
    const copy = await missions.duplicate(seeded.ada, source.mission.id);
    if (!copy.ok) throw new Error('duplicate refused');
    expect(copy.mission.id).not.toBe(source.mission.id);
    expect(copy.mission.name).toBe('Ship the billing page (copy)');
    // Same labels, hence the same rights; the copy counts on its own.
    expect(copy.mission.accounts).toEqual(source.mission.accounts);
    expect(copy.mission.lines.map((l) => [l.holdingId, l.riskId])).toEqual(
      source.mission.lines.map((l) => [l.holdingId, l.riskId]),
    );
    expect(copy.token.prefix).not.toBe(source.token.prefix);
    expect((await missions.verifyToken(source.token.secret)).outcome).toBe('verified');
    expect((await missions.verifyToken(copy.token.secret)).outcome).toBe('verified');

    const renamed = await missions.duplicate(seeded.ada, source.mission.id, { name: 'Round two' });
    expect(renamed.ok && renamed.mission.name).toBe('Round two');
  });

  it('re-checks the reach when duplicating: only a user of every account of the mission copies it', async () => {
    const source = await issued();
    expect(await missions.duplicate(seeded.bob, source.mission.id)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    // Bob becomes the account's only user: Ada no longer reaches the mission, Bob does.
    await root.store.accountUsers.add(seeded.github.account.id, seeded.bob.id);
    await root.store.accountUsers.remove(seeded.github.account.id, seeded.ada.id);
    expect(await missions.duplicate(seeded.ada, source.mission.id)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    const copy = await missions.duplicate(seeded.bob, source.mission.id);
    expect(copy.ok && copy.mission.creatorUserId).toBe(seeded.bob.id);
  });

  it('rotates and revokes only for the creator; revoke is idempotent; a revoked mission cannot rotate', async () => {
    const { mission } = await issued();
    expect(await missions.rotate(seeded.bob, mission.id)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await missions.revoke(seeded.bob, mission.id)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await missions.get(seeded.bob, mission.id)).toBeNull();

    expect(await missions.revoke(seeded.ada, mission.id)).toMatchObject({ tokensRevoked: 1 });
    expect(await missions.revoke(seeded.ada, mission.id)).toMatchObject({
      ok: true,
      tokensRevoked: 0,
    });
    expect(await missions.rotate(seeded.ada, mission.id)).toEqual({
      ok: false,
      reason: 'inactive',
      state: 'revoked',
    });
    const acts = (await root.store.audit.list({ kind: 'admin' })).map((e) =>
      e.kind === 'admin' ? e.act : null,
    );
    expect(acts.filter((a) => a === 'mission-revoked')).toHaveLength(1);
  });

  it('records rotation and revocation in the mission log once it exists', async () => {
    const { mission } = await issued();
    await missions.rotate(seeded.ada, mission.id); // no mission log yet: nothing to record
    const missionLog = await root.store.missionLogs.getOrCreate(mission.id);
    await missions.rotate(seeded.ada, mission.id);
    await missions.revoke(seeded.ada, mission.id);
    const events = await root.store.missionLogs.listEvents(missionLog.id);
    expect(events.map((e) => e.kind)).toEqual(['rotation', 'revocation']);
    expect(events.every((e) => e.actorUserId === seeded.ada.id)).toBe(true);
    const acts = (await root.store.audit.list({ kind: 'admin' })).map((e) =>
      e.kind === 'admin' ? e.act : null,
    );
    expect(acts.filter((a) => a === 'mission-rotated')).toHaveLength(2);
  });

  it('lists the creator’s missions newest first with their state and token prefix', async () => {
    const a = await issued(githubDraft({ name: 'First' }));
    // Issuance no longer takes the tens of milliseconds of a slow hash: let the clock tick.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const b = await issued(githubDraft({ name: 'Second' }));
    await missions.revoke(seeded.ada, a.mission.id);
    const list = await missions.list(seeded.ada);
    expect(list.map((m) => [m.mission.name, m.state.kind, m.token?.prefix ?? null])).toEqual([
      ['Second', 'active', b.token.prefix],
      ['First', 'revoked', null],
    ]);
    expect(await missions.list(seeded.bob)).toEqual([]);
  });

  it('shows the detail with labels, remaining budget and a kit that masks the secret', async () => {
    const { mission, token } = await issued();
    const detail = await missions.get(seeded.ada, mission.id);
    if (!detail) throw new Error('detail missing');
    expect(detail.state.kind).toBe('active');
    expect(detail.policy.every((r) => r.label !== r.risk_id && r.remaining === r.quota)).toBe(true);
    expect(detail.accounts[0]).toMatchObject({ service: 'github', display_name: 'acme-org' });
    expect(detail.kit?.reveals_secret).toBe(false);
    expect(detail.kit?.env).toContain(`vbn_live_${token.prefix}_…`);
    expect(JSON.stringify(detail)).not.toContain(token.secret);
    expect(detail.kit?.endpoint).toBe('https://gateway.example.com/mcp');
  });

  it('re-draws a token prefix that is already taken', async () => {
    const first = await issued();
    const { mintMissionToken } = await import('../../../src/server/missions');
    let calls = 0;
    const colliding = new MissionService({
      store: root.store,
      registry: root.registry,
      authority: root.missions.authority,
      grounds: root.authority.grounds,
      publicUrl: root.config.publicUrl,
      selfResources: root.config.selfResources,
      clock: new ManualClock(new Date()),
      logger: root.logger,
      mint: async () => {
        calls += 1;
        const minted = await mintMissionToken();
        return calls === 1 ? { ...minted, prefix: first.token.prefix } : minted;
      },
    });
    const second = await colliding.issue(seeded.ada, githubDraft({ name: 'Other' }));
    expect(second.ok && second.token.prefix).not.toBe(first.token.prefix);
    expect(calls).toBe(2);
    expect((await missions.verifyToken(first.token.secret)).outcome).toBe('verified');
  });
});

describe('missions: issuance context', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root);
  });
  afterEach(async () => {
    await root.close();
  });

  it('carries resources, labels and catalog; no account carries a service label read on the call', async () => {
    const context = await root.missions.service.issuanceContext(seeded.ada);
    const byService = new Map(context.map((c) => [c.service, c]));
    expect([...byService.keys()].sort()).toEqual(['github', 'gmail', 'supabase', 'vercel']);
    expect(byService.get('gmail')).not.toHaveProperty('experimental');
    expect(byService.get('vercel')).not.toHaveProperty('label_on_call');
    expect(byService.get('supabase')).not.toHaveProperty('label_on_call');
    for (const account of context) {
      expect(account.risks.length).toBeGreaterThan(0);
      expect(account).not.toHaveProperty('presets');
      expect(account.risks.every((r) => !/[*?]/.test(r.risk_id))).toBe(true);
    }
    // Gmail is SDK 6: issuance offers its action ids, none qualified by a correspondent label.
    const gmailRisks = byService.get('gmail')?.risks.map((r) => r.risk_id) ?? [];
    expect(gmailRisks).toContain('gmail.send-to');
    expect(gmailRisks.some((id) => id.includes('['))).toBe(false);
    expect(
      byService
        .get('supabase')
        ?.resources.map((r) => r.env)
        .sort(),
    ).toEqual(['prod', 'staging']);
  });

  it('leaves out revoked accounts and keeps expired ones visible but unusable', async () => {
    const { service } = root.missions;
    await root.store.accounts.revoke(seeded.vercel.account.id);
    expect(await root.store.accounts.markExpired(seeded.github.account.id)).toBe(true);
    const context = await service.issuanceContext(seeded.ada);
    expect(context.some((c) => c.service === 'vercel')).toBe(false);
    expect(context.find((c) => c.service === 'github')?.status).toBe('expired');
    const preview = await service.preview(seeded.ada, {
      name: 'On an expired account',
      accounts: [
        labelled(root, seeded.github.account, { trustLevels: { 'github.read-code': 'careful' } }),
      ],
    });
    expect(preview.issues.map((i) => i.code)).toEqual(['account-unavailable']);
  });

  it('an item with no service label can be held: only a service label qualifies a risk, and Supabase names none', async () => {
    const { service } = root.missions;
    const { account } = await seedAccount(root.store, {
      service: 'supabase',
      firstUserId: seeded.bob.id,
      displayName: 'supabase (bob)',
      level: 'project',
      resources: [{ ref: 'unlabelled' }, { ref: 'stg' }],
    });
    const preview = await service.preview(seeded.bob, {
      name: 'Two projects, one without a label',
      accounts: [labelled(root, account, { trustLevels: SUPABASE_STAGING_TRUST_LEVELS })],
    });
    expect(preview.issues).toEqual([]);
    expect(preview.accounts[0]?.reached.map((r) => r.ref).sort()).toEqual(['stg', 'unlabelled']);
    expect(
      preview.accounts[0]?.labels.flatMap((l) => l.rights).every((r) => !r.risk_id.includes('[')),
    ).toBe(true);
  });
});

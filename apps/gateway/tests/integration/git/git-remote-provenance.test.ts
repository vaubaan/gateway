/**
 * Where the commits of a pushed ref come from (risk model §2.1, "the source of a copy is read";
 * ADR gateway-as-git-remote, amendment 2026-12-23). Before the pack is stored, each written ref
 * is walked through the pack; what the pack does not carry must be the written branch's own
 * history (read from its head at GitHub) or reachable from another branch of the mission, which
 * the push then reads (`read-code`). Otherwise the push is refused, and nothing reaches GitHub
 * but reads.
 *
 * Through the real git door, the GitHub plugin and the fake GitHub host. A person made, outside
 * any mission: `feature/held` (main + H), `secret` (main + S) and `secret-next` (H + X, so it
 * descends from feature/held). The account sorts `feature/*` into `work` (git-push,
 * branch-write, force-push; no read-code), `main` into `base` and `secret*` into `secret`; the
 * mission picks `work`, `base` and root.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  concatBytes,
  emptyPack,
  encodeCommandList,
  type RefCommand,
} from '@vaubaan/plugin-sdk/git';
import { githubPlugin } from '@vaubaan/plugin-github';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AuditCallRecord } from '../../../src/server/store';
import { createGithubAccount, syncGithubBranches } from '../../support/accounts/github';
import type { IssuedMission } from '../../support/execution/testing';
import { sortAccount, type RightSpec } from '../../support/store/labels';
import {
  ACCOUNT_TOKEN,
  ofBranch,
  ofRepository,
  openGitRig,
  REPOSITORY,
  type GitResult,
  type GitRig,
} from './support';

const PUSH = 'github__git_push';
const UNTRACED = 'builds on a commit no branch this mission reaches holds';
const BRANCHES = ['main', 'feature/held', 'secret', 'secret-next'];

let rig: GitRig;
/** Reads main (`base` with read-code). */
let reader: IssuedMission;
/** The same labels, but `base` holds main without read-code. */
let blind: IssuedMission;
let upstreamWork: string;
const sha: Record<'main' | 'h' | 's' | 'x', string> = { main: '', h: '', s: '', x: '' };

function ok(result: GitResult): GitResult {
  if (result.code !== 0) throw new Error(`git failed:\n${result.stdout}\n${result.stderr}`);
  return result;
}

async function commit(repo: string, path: string, content: string): Promise<string> {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), content);
  ok(await rig.git(repo, ['add', '-A'], null));
  ok(await rig.git(repo, ['commit', '-q', '-m', path], null));
  return (await rig.git(repo, ['rev-parse', 'HEAD'], null)).stdout.trim();
}

/** A mission on a fresh account of the repository, its label `base` holding `onMain`. */
async function missionWith(onMain: Readonly<Record<string, RightSpec>>): Promise<IssuedMission> {
  const { store } = rig.root;
  const account = await createGithubAccount(store, {
    firstUserId: rig.ada.id,
    displayName: `${REPOSITORY} (provenance)`,
    token: ACCOUNT_TOKEN,
    repository: REPOSITORY,
    branches: [],
  });
  // What a discovery lists once the person's branches exist.
  await syncGithubBranches(store, account.id, REPOSITORY, BRANCHES);
  sortAccount(store, account.id, {
    labels: {
      work: {
        when: ['name feature/*'],
        rights: ofBranch({
          'github.git-push': 'auto',
          'github.branch-write': 'auto',
          // A branch the push creates counts as protected until discovery lists it.
          'github.protected-branch-write': 'auto',
          'github.force-push': 'auto',
        }),
      },
      base: { when: ['name main'], rights: ofBranch(onMain) },
      secret: { when: ['name secret*'], rights: ofBranch({ 'github.read-code': 'auto' }) },
    },
    account: ofRepository({
      'github.read-repository': 'auto',
      'github.read-meta': 'auto',
      'github.branch-create': 'auto',
      // A tag push: its parts are root actions (parts.ts).
      'github.git-push-tag': 'auto',
      'github.tag-write': 'auto',
      'github.create-release': 'auto',
    }),
  });
  const issued = await rig.root.missions.service.issue(rig.ada, {
    name: 'Works on feature branches',
    accounts: [{ account_id: account.id, labels: ['work', 'base', '*root'] }],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
}

async function lastPush(mission: IssuedMission): Promise<AuditCallRecord | undefined> {
  return (await rig.root.store.audit.list({ missionId: mission.mission.id }))
    .filter((e): e is AuditCallRecord => e.kind === 'call' && e.tool === PUSH)
    .at(-1);
}

/** A push of `commands` with an empty pack; what it asked of GitHub besides reads. */
async function rawPush(mission: IssuedMission, commands: readonly RefCommand[]) {
  const before = rig.host.requests.length;
  const answer = await rig.rawPush(
    mission.token,
    concatBytes([encodeCommandList(commands, ['report-status']), emptyPack()]),
  );
  const writes = rig.host.requests.slice(before).filter((r) => r.method !== 'GET');
  return { answer, writes };
}

const refOf = (name: string) => rig.host.refOf(REPOSITORY, `refs/heads/${name}`);

beforeAll(async () => {
  rig = await openGitRig();
  const dir = rig.workdir();
  ok(await rig.git(dir, ['clone', '-q', rig.host.bare(REPOSITORY), 'up'], null));
  upstreamWork = join(dir, 'up');
  const up = (args: readonly string[]) => rig.git(upstreamWork, args, null);
  sha.main = (await up(['rev-parse', 'HEAD'])).stdout.trim();
  ok(await up(['checkout', '-q', '-b', 'feature/held']));
  sha.h = await commit(upstreamWork, 'held.txt', 'held\n');
  ok(await up(['checkout', '-q', '-b', 'secret-next']));
  sha.x = await commit(upstreamWork, 'next.txt', 'next\n');
  ok(await up(['checkout', '-q', '-b', 'secret', sha.main]));
  sha.s = await commit(upstreamWork, 'secret.txt', 'secret\n');
  ok(await up(['push', '-q', 'origin', 'feature/held', 'secret', 'secret-next']));
  reader = await missionWith({ 'github.read-code': 'auto' });
  blind = await missionWith({ 'github.branch-write': 'auto' });
}, 120_000);

afterAll(async () => {
  await rig.close();
});

describe('the written branch’s own history copies nothing', () => {
  it('a fast-forward of feature/held, its commits in the pack, passes without read-code on it', async () => {
    const dir = rig.workdir();
    ok(await rig.git(dir, ['clone', '-q', rig.remote(), 'app'], reader.token));
    const repo = join(dir, 'app');
    ok(await rig.git(repo, ['checkout', '-q', 'feature/held'], null));
    const next = await commit(repo, 'more.txt', 'more\n');
    ok(await rig.git(repo, ['push', '-q', 'origin', 'feature/held'], reader.token));
    expect(await refOf('feature/held')).toBe(next);
    const push = await lastPush(reader);
    expect(push?.decision).toBe('allowed');
    expect([...(push?.risks_touched ?? [])].sort()).toEqual([
      'github.branch-write',
      'github.git-push',
    ]);
  });

  it('a force of feature/held to a commit of its own history passes', async () => {
    const { answer, writes } = await rawPush(reader, [
      { old: (await refOf('feature/held'))!, new: sha.h, ref: 'refs/heads/feature/held' },
    ]);
    expect(answer.refs.get('refs/heads/feature/held')).toEqual({ ok: true });
    expect(await refOf('feature/held')).toBe(sha.h);
    expect(writes.length).toBeGreaterThan(0);
  });
});

describe('a commit of a branch outside the mission is never copied', () => {
  const refusedWithNothingWritten = async (
    commands: readonly RefCommand[],
    ref: string,
  ): Promise<void> => {
    const { answer, writes } = await rawPush(reader, commands);
    const status = answer.refs.get(ref);
    expect(status).toMatchObject({ ok: false });
    const error = (status as { error: string }).error;
    expect(error).toContain(UNTRACED);
    // It names neither the branch outside the mission nor its commits.
    for (const hidden of ['secret', sha.s, sha.x, sha.s.slice(0, 12), sha.x.slice(0, 12)]) {
      expect(error).not.toContain(hidden);
    }
    // Nothing reached GitHub but reads: no ref, no object.
    expect(writes).toEqual([]);
    expect((await lastPush(reader))?.decision).toBe('refused');
  };

  it('a fast-forward of feature/held to the head of secret-next, which descends from it, with an empty pack, is refused', async () => {
    await refusedWithNothingWritten(
      [{ old: sha.h, new: sha.x, ref: 'refs/heads/feature/held' }],
      'refs/heads/feature/held',
    );
    expect(await refOf('feature/held')).toBe(sha.h);
  });

  it('a create of feature/copy on the head of secret, with an empty pack, is refused', async () => {
    await refusedWithNothingWritten(
      [{ old: null, new: sha.s, ref: 'refs/heads/feature/copy' }],
      'refs/heads/feature/copy',
    );
    expect(await refOf('feature/copy')).toBeNull();
  });

  it('a tag on the head of secret, with an empty pack, is refused', async () => {
    await refusedWithNothingWritten(
      [{ old: null, new: sha.s, ref: 'refs/tags/v-hidden' }],
      'refs/tags/v-hidden',
    );
    expect(await rig.host.refOf(REPOSITORY, 'refs/tags/v-hidden')).toBeNull();
  });

  it('a force of feature/held to the head of secret is refused', async () => {
    await refusedWithNothingWritten(
      [{ old: sha.h, new: sha.s, ref: 'refs/heads/feature/held' }],
      'refs/heads/feature/held',
    );
    expect(await refOf('feature/held')).toBe(sha.h);
  });
});

describe('a branch of the mission is a source the push reads', () => {
  it('a create on the head of main, which the mission reads, passes and reads main', async () => {
    const { answer } = await rawPush(reader, [
      { old: null, new: sha.main, ref: 'refs/heads/feature/from-main' },
    ]);
    expect(answer.refs.get('refs/heads/feature/from-main')).toEqual({ ok: true });
    expect([...((await lastPush(reader))?.risks_touched ?? [])].sort()).toEqual([
      'github.branch-create',
      'github.git-push',
      'github.protected-branch-write',
      'github.read-code',
    ]);
    // The audit keeps the branch judged as the source: main, read in its label.
    expect((await lastPush(reader))?.parts).toContainEqual({
      resource: `${REPOSITORY}:main`,
      type: 'branch',
      action: 'github.read-code',
      label: 'base',
      // Its name when the push was decided, as the account lists it (AuditPart.name).
      name: 'main',
    });
  });

  it('a tag on the head of main passes and reads main', async () => {
    const { answer } = await rawPush(reader, [
      { old: null, new: sha.main, ref: 'refs/tags/v-main' },
    ]);
    expect(answer.refs.get('refs/tags/v-main')).toEqual({ ok: true });
    expect((await lastPush(reader))?.parts).toContainEqual({
      resource: `${REPOSITORY}:main`,
      type: 'branch',
      action: 'github.read-code',
      label: 'base',
      // Its name when the push was decided, as the account lists it (AuditPart.name).
      name: 'main',
    });
  });

  it('the same from a mission holding main without read-code is refused by the decision, nothing written', async () => {
    const { answer, writes } = await rawPush(blind, [
      { old: null, new: sha.main, ref: 'refs/heads/feature/from-main-blind' },
    ]);
    expect(answer.refs.get('refs/heads/feature/from-main-blind')).toMatchObject({ ok: false });
    const push = await lastPush(blind);
    expect(push?.decision).toBe('refused');
    expect(push?.refusal_code).toBe('action-not-granted');
    expect(writes).toEqual([]);
    expect(await refOf('feature/from-main-blind')).toBeNull();
  });
});

describe('the host holds the plugin to its word', () => {
  it('a provenance that leaves a written ref out stops the push, nothing written', async () => {
    const spy = vi
      .spyOn(githubPlugin.gitRemote, 'provenance')
      .mockResolvedValueOnce({ ok: true, updates: [] });
    try {
      const { answer, writes } = await rawPush(reader, [
        { old: null, new: sha.main, ref: 'refs/heads/feature/left-out' },
      ]);
      expect(spy).toHaveBeenCalledTimes(1);
      const status = answer.refs.get('refs/heads/feature/left-out');
      expect(status).toMatchObject({ ok: false });
      expect((status as { error: string }).error).toContain(
        'could not tell where the commits of this push come from',
      );
      expect(writes).toEqual([]);
      expect(await refOf('feature/left-out')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

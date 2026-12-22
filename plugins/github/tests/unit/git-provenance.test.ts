/**
 * `provenance` (ADR gateway-as-git-remote, amendment 2026-12-23; risk model §2.1): what a
 * written ref's walk reaches outside the pack must be the written branch's own history, read
 * from its head at GitHub, or a branch of the mission, which the push then reads. Bounds:
 * `PROVENANCE_COMMITS_MAX` commits walked per ref, `PROVENANCE_COMPARES_MAX` compares per push.
 */
import { describe, expect, test } from 'vitest';

import { encodeAdvertisement, type GitObject, type GitPackObjects } from '@vaubaan/plugin-sdk/git';
import { mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import {
  provenance,
  PROVENANCE_COMMITS_MAX,
  PROVENANCE_COMPARES_MAX,
} from '../../src/git-provenance.ts';
import { branchesOf, executeCtx } from './fixtures.ts';

const API = 'https://api.github.com/repos/acme/app';
const TREE = '1'.repeat(40);
const oid = (n: number) => n.toString(16).padStart(40, 'c');
const MAIN = 'a'.repeat(40);
const HELD = 'b'.repeat(40);
const SECRET = 'e'.repeat(40);

/** Commits by id, each with its parents: what a pack carries. */
function pack(
  commits: Readonly<Record<string, readonly string[]>>,
  extra: Record<string, GitObject> = {},
): GitPackObjects {
  const byOid = new Map<string, GitObject>(Object.entries(extra));
  for (const [id, parents] of Object.entries(commits)) {
    const body = [
      `tree ${TREE}`,
      ...parents.map((p) => `parent ${p}`),
      'author a <a@a> 0 +0000',
      '',
      'm',
    ].join('\n');
    byOid.set(id, { type: 'commit', body: new TextEncoder().encode(body) });
  }
  return { get: (id) => byOid.get(id), size: byOid.size, complete: true };
}

const heads = (refs: Readonly<Record<string, string>>): MockRoute => ({
  method: 'GET',
  url: 'https://github.com/acme/app.git/info/refs?service=git-upload-pack',
  respond: () =>
    Buffer.from(
      encodeAdvertisement({
        service: 'git-upload-pack',
        refs: Object.entries(refs).map(([name, id]) => ({ oid: id, name: `refs/heads/${name}` })),
        capabilities: [],
      }),
    ).toString('latin1'),
});

const compare = (base: string, head: string, status: string): MockRoute => ({
  method: 'GET',
  url: `${API}/compare/${base}...${head}`,
  body: { status, ahead_by: 1, total_commits: 1, commits: [], files: [] },
});

const AT_GITHUB = { main: MAIN, 'feature/held': HELD, secret: SECRET };
/** The mission reaches main and feature/held, never secret. */
const MISSION = branchesOf(['main', 'feature/held']);

describe('provenance', () => {
  test('a create whose parent is the head of main reads main, at no compare', async () => {
    const fetch = mockFetch([heads(AT_GITHUB)]);
    const NEW = oid(1);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/heads/feature/y', old: null, new: NEW }],
      pack({ [NEW]: [MAIN] }),
    );
    expect(result).toEqual({
      ok: true,
      updates: [{ ref: 'refs/heads/feature/y', reads: ['main'] }],
    });
    expect(fetch.calls.filter((c) => c.url.includes('/compare/'))).toEqual([]);
  });

  test('a commit of the written branch’s history is exempt, even when the mission reads no other branch', async () => {
    const OLDER = oid(2);
    const NEW = oid(3);
    const fetch = mockFetch([heads(AT_GITHUB), compare(OLDER, HELD, 'ahead')]);
    const result = await provenance(
      executeCtx(fetch, branchesOf(['feature/held'])),
      'acme/app',
      [{ ref: 'refs/heads/feature/held', old: HELD, new: NEW }],
      pack({ [NEW]: [OLDER] }),
    );
    expect(result).toEqual({ ok: true, updates: [{ ref: 'refs/heads/feature/held', reads: [] }] });
  });

  test('the exemption is judged from the head at GitHub, never from the old the client claims', async () => {
    const NEW = oid(4);
    // The client claims old = SECRET: the walk reaches SECRET, the branch's real head is HELD.
    const fetch = mockFetch([
      heads(AT_GITHUB),
      compare(SECRET, HELD, 'diverged'),
      compare(SECRET, MAIN, 'diverged'),
    ]);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/heads/feature/held', old: SECRET, new: NEW }],
      pack({ [NEW]: [SECRET] }),
    );
    expect(result).toMatchObject({ ok: false });
    expect((result as { reason: string }).reason).toContain(
      'builds on a commit no branch this mission reaches holds',
    );
  });

  test('a commit only a branch outside the mission holds is refused, naming neither', async () => {
    const NEW = oid(5);
    const fetch = mockFetch([
      heads(AT_GITHUB),
      compare(SECRET, HELD, 'diverged'),
      compare(SECRET, MAIN, 'diverged'),
    ]);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/heads/feature/held', old: HELD, new: NEW }],
      pack({ [NEW]: [SECRET] }),
    );
    expect(result).toMatchObject({ ok: false });
    const reason = (result as { reason: string }).reason;
    expect(reason).toContain("ask the account's owner to refresh the account");
    expect(reason).not.toContain('secret');
    expect(reason).not.toContain(SECRET.slice(0, 7));
    // secret's head is never compared with: it is no candidate.
    expect(fetch.calls.some((c) => c.url.includes(`...${SECRET}`))).toBe(false);
  });

  test('a tag gets no exemption: its target must come from a branch of the mission', async () => {
    const fetch = mockFetch([
      heads(AT_GITHUB),
      compare(SECRET, MAIN, 'diverged'),
      compare(SECRET, HELD, 'diverged'),
    ]);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/tags/v1', old: null, new: SECRET }],
      pack({}),
    );
    expect(result).toMatchObject({ ok: false });
    const fromMain = await provenance(
      executeCtx(mockFetch([heads(AT_GITHUB)]), MISSION),
      'acme/app',
      [{ ref: 'refs/tags/v1', old: null, new: MAIN }],
      pack({}),
    );
    expect(fromMain).toEqual({ ok: true, updates: [{ ref: 'refs/tags/v1', reads: ['main'] }] });
  });

  test('a tag shares no exemption with a branch of its name outside the mission', async () => {
    // A branch v1 outside the mission points at SECRET: tag v1 on SECRET copies it.
    const fetch = mockFetch([
      heads({ ...AT_GITHUB, v1: SECRET }),
      compare(SECRET, MAIN, 'diverged'),
      compare(SECRET, HELD, 'diverged'),
    ]);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/tags/v1', old: null, new: SECRET }],
      pack({}),
    );
    expect(result).toMatchObject({ ok: false });
  });

  test('a delete reads nothing and asks GitHub nothing', async () => {
    const fetch = mockFetch([]);
    const result = await provenance(
      executeCtx(fetch, MISSION),
      'acme/app',
      [{ ref: 'refs/heads/feature/held', old: HELD, new: null }],
      pack({}),
    );
    expect(result).toEqual({ ok: true, updates: [{ ref: 'refs/heads/feature/held', reads: [] }] });
    expect(fetch.calls).toEqual([]);
  });

  test(`a walk of more than ${PROVENANCE_COMMITS_MAX} commits of the pack is refused; exactly that many passes`, async () => {
    const chain = (n: number): Record<string, string[]> => {
      const commits: Record<string, string[]> = {};
      for (let i = 1; i <= n; i++) commits[oid(100 + i)] = [i === 1 ? MAIN : oid(100 + i - 1)];
      return commits;
    };
    const at = (n: number) =>
      provenance(
        executeCtx(mockFetch([heads(AT_GITHUB)]), MISSION),
        'acme/app',
        [{ ref: 'refs/heads/feature/y', old: null, new: oid(100 + n) }],
        pack(chain(n)),
      );
    expect(await at(PROVENANCE_COMMITS_MAX)).toMatchObject({ ok: true });
    const over = await at(PROVENANCE_COMMITS_MAX + 1);
    expect(over).toMatchObject({ ok: false });
    expect((over as { reason: string }).reason).toContain(
      `more than ${PROVENANCE_COMMITS_MAX} commits`,
    );
    expect((over as { reason: string }).reason).toContain(
      "ask the account's owner to refresh the account",
    );
  });

  test(`more than ${PROVENANCE_COMPARES_MAX} compares for the whole push are refused; exactly that many pass`, async () => {
    // Each written ref brings one commit whose parent is an older commit of main: one compare each.
    const run = async (refs: number) => {
      const routes: MockRoute[] = [heads(AT_GITHUB)];
      const updates = [];
      const commits: Record<string, string[]> = {};
      for (let i = 0; i < refs; i++) {
        const older = oid(500 + i);
        const tip = oid(700 + i);
        commits[tip] = [older];
        routes.push(compare(older, MAIN, 'ahead'));
        updates.push({ ref: `refs/tags/t${i}`, old: null, new: tip });
      }
      return provenance(
        executeCtx(mockFetch(routes), branchesOf(['main'])),
        'acme/app',
        updates,
        pack(commits),
      );
    };
    expect(await run(PROVENANCE_COMPARES_MAX)).toMatchObject({ ok: true });
    const over = await run(PROVENANCE_COMPARES_MAX + 1);
    expect(over).toMatchObject({ ok: false });
    expect((over as { reason: string }).reason).toContain(
      `more than ${PROVENANCE_COMPARES_MAX} comparisons`,
    );
    expect((over as { reason: string }).reason).toContain(
      "ask the account's owner to refresh the account",
    );
  });
});

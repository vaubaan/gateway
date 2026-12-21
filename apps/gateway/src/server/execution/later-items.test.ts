/**
 * `qualifiedReading`: a GitHub call read against the branches a mission reaches (risk model
 * §7.4). One branch held by name, one later branch reached by a label's pattern.
 */
import type { MissionHolding, MissionResource } from '@vaubaan/gateway-core';
import { githubPaths } from '@vaubaan/plugin-github';
import { parseSlice } from '@vaubaan/policy-engine';
import { describe, expect, it } from 'vitest';

import { qualifiedReading, reachesLater } from './later-items';

const branch = (name: string): MissionResource => ({
  id: `r-${name}`,
  account_id: 'acc',
  service: 'github',
  ref: `acme/web:${name}`,
  displayName: name,
  discovered_at: '2026-12-08T00:00:00.000Z',
});
const main = branch('main');
const known = [main, branch('release-1')];
const holding = (pattern?: { glob: string; on: 'name' | 'identifier' }): MissionHolding => ({
  id: 'h1',
  account_id: 'acc',
  position: 1,
  resource_ids: [main.id],
  label: pattern ? { name: 'dev', on_path: false, pattern } : null,
});

function read(
  texts: readonly string[],
  options: { pattern?: { glob: string; on: 'name' | 'identifier' }; hostsInstance?: boolean } = {},
) {
  return qualifiedReading({
    paths: githubPaths,
    slices: texts.map((text) => parseSlice(text)),
    account: { id: 'acc', hosts_instance: options.hostsInstance },
    ctx: { holdings: [holding(options.pattern)] },
    allowed: [main],
    known,
  });
}

describe('qualifiedReading — a call against the branches held', () => {
  it('a held branch is named by its qualified ref', () => {
    expect(read(['github.repo[acme/web].branch[main].W'])).toEqual({
      kind: 'named',
      resource: main,
    });
  });

  it('a known branch the mission does not hold is foreign, named', () => {
    expect(read(['github.repo[acme/web].branch[release-1].W'])).toEqual({
      kind: 'foreign',
      type: 'branch',
      ref: 'acme/web:release-1',
    });
  });

  it("a branch made since the last discovery is reached by a held label's pattern only", () => {
    const later = ['github.repo[acme/web].branch[feat/x].W'];
    expect(read(later)).toEqual({ kind: 'foreign', type: 'branch', ref: 'acme/web:feat/x' });
    expect(read(later, { pattern: { glob: 'feat/*', on: 'name' } })).toEqual({
      kind: 'named',
      resource: null,
    });
    expect(read(later, { pattern: { glob: 'fix/*', on: 'name' } })).toMatchObject({
      kind: 'foreign',
    });
    // Never on the account of the repository that hosts the gateway.
    expect(read(later, { pattern: { glob: '*', on: 'name' }, hostsInstance: true })).toMatchObject({
      kind: 'foreign',
    });
  });

  it('a branch named by a wildcard cannot be checked', () => {
    expect(read(['github.repo[acme/web].branch[*].W'])).toMatchObject({ kind: 'unchecked' });
  });

  it('a call on the whole repository passes when a branch of it is held, and names no item', () => {
    expect(read(['github.repo[acme/web].issue[1].W'])).toEqual({ kind: 'named', resource: null });
    expect(
      qualifiedReading({
        paths: githubPaths,
        slices: [parseSlice('github.repo[acme/web].issue[1].W')],
        account: { id: 'acc' },
        ctx: { holdings: [holding()] },
        allowed: [],
        known,
      }),
    ).toEqual({ kind: 'foreign', type: 'repo', ref: 'acme/web' });
  });
});

describe('reachesLater', () => {
  it('matches the branch name, or the qualified ref', () => {
    const item = { ref: 'acme/web:feat/x', ident: 'feat/x' };
    expect(reachesLater({ glob: 'feat/*', on: 'name' })(item)).toBe(true);
    expect(reachesLater({ glob: 'acme/web:*', on: 'identifier' })(item)).toBe(true);
    expect(reachesLater({ glob: 'main', on: 'name' })(item)).toBe(false);
  });

  it('leaves out a branch a "!" glob names', () => {
    const notMain = reachesLater({ glob: '*, !main', on: 'name' });
    expect(notMain({ ref: 'acme/web:feat/x', ident: 'feat/x' })).toBe(true);
    expect(notMain({ ref: 'acme/web:main', ident: 'main' })).toBe(false);
  });
});

describe('qualifiedReading — a holding of the unlabelled items, later', () => {
  const unlabelled = (except: { glob: string; on: 'name' | 'identifier' }[]): MissionHolding => ({
    id: 'h1',
    account_id: 'acc',
    position: 1,
    resource_ids: [],
    label: { name: '*unlabelled', on_path: false, unlabelled_except: except },
  });
  const readWith = (text: string, except: { glob: string; on: 'name' | 'identifier' }[]) =>
    qualifiedReading({
      paths: githubPaths,
      slices: [parseSlice(text)],
      account: { id: 'acc' },
      ctx: { holdings: [unlabelled(except)] },
      allowed: [],
      known,
    });

  it('reaches a branch made since when no pattern label of the owner matches it', () => {
    expect(readWith('github.repo[acme/web].branch[feat/x].W', [])).toEqual({
      kind: 'named',
      resource: null,
    });
    expect(
      readWith('github.repo[acme/web].branch[feat/x].W', [{ glob: 'release-*', on: 'name' }]),
    ).toEqual({ kind: 'named', resource: null });
  });

  it('reaches a branch made since that a pattern label leaves out with "!": it is unlabelled', () => {
    expect(
      readWith('github.repo[acme/web].branch[hotfix].W', [{ glob: '*, !hotfix', on: 'name' }]),
    ).toEqual({ kind: 'named', resource: null });
    expect(
      readWith('github.repo[acme/web].branch[feat/x].W', [{ glob: '*, !hotfix', on: 'name' }]),
    ).toMatchObject({ kind: 'foreign' });
  });

  it('refuses one a pattern label of the owner matches: it is labelled', () => {
    expect(
      readWith('github.repo[acme/web].branch[release-2].W', [{ glob: 'release-*', on: 'name' }]),
    ).toMatchObject({ kind: 'foreign' });
  });
});

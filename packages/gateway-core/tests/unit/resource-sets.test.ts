/**
 * The candidate holdings of a call and their label (risk model §4.7): the holdings of
 * every ref each slice cites; a slice naming none brings every holding in; a holding of a
 * label read on the path covers the slices whose path names it.
 */
import { parseSlice } from '@vaubaan/policy-engine';
import { describe, expect, it } from 'vitest';

import { candidateHoldings, holdingsLabel } from '../../src/risk-gateway.ts';

const SETS = [
  { id: 's1', position: 1, refs: ['alpha', 'gamma'], path_label: null },
  { id: 's2', position: 2, refs: ['beta'], path_label: null },
  { id: 's3', position: 3, refs: ['delta'], path_label: null },
];
const slices = (...texts: string[]) => texts.map((t) => parseSlice(t));
const ids = (
  candidates:
    | { kind: 'placed'; holdings: { id: string }[] }
    | { kind: 'uncovered' }
    | { kind: 'account-not-picked' }
    | { kind: 'open-not-held' }
    | { kind: 'single-not-held' },
): string[] | 'uncovered' | 'account-not-picked' | 'open-not-held' | 'single-not-held' =>
  candidates.kind === 'placed' ? candidates.holdings.map((s) => s.id) : candidates.kind;

describe('candidateHoldings on an account sorted by labels', () => {
  const LABELS = [
    { id: 'prod', position: 1, refs: ['alpha'], path_label: null },
    { id: 'dev', position: 2, refs: ['beta'], path_label: null },
  ];
  const ACCOUNT = { id: '*account', position: 3, refs: [], path_label: null, account_wide: true };

  it('sends a slice naming no resource to the label "account" alone', () => {
    const call = slices('twin.account.profile.R', 'twin.space[beta].item[*].R');
    expect(ids(candidateHoldings(call, [...LABELS, ACCOUNT], undefined, undefined, true))).toEqual([
      'dev',
      '*account',
    ]);
  });

  it('refuses a slice naming no resource when the mission does not pick "account"', () => {
    expect(
      ids(candidateHoldings(slices('twin.account.profile.R'), LABELS, undefined, undefined, true)),
    ).toBe('account-not-picked');
  });

  const OPEN = { id: '*open', position: 4, refs: [], path_label: null, open: true };

  it('edge 1: an unmarked tool naming nothing goes to "account", never to "open"', () => {
    const call = slices('twin.account.profile.R');
    expect(
      ids(candidateHoldings(call, [...LABELS, ACCOUNT, OPEN], undefined, undefined, true)),
    ).toEqual(['*account']);
    expect(ids(candidateHoldings(call, [...LABELS, OPEN], undefined, undefined, true))).toBe(
      'account-not-picked',
    );
  });

  it('a marked tool naming nothing goes to "open" alone, never to "account"', () => {
    const call = slices('twin.account.profile.R');
    expect(
      ids(candidateHoldings(call, [...LABELS, ACCOUNT, OPEN], undefined, undefined, true, true)),
    ).toEqual(['*open']);
    expect(
      ids(candidateHoldings(call, [...LABELS, ACCOUNT], undefined, undefined, true, true)),
    ).toBe('open-not-held');
  });

  it('edge 2: a marked tool naming a resource is decided on its label, never on "open" alone', () => {
    const named = slices('twin.space[beta].item[*].R');
    expect(
      ids(candidateHoldings(named, [...LABELS, ACCOUNT, OPEN], undefined, undefined, true, true)),
    ).toEqual(['dev']);
    const both = slices('twin.account.profile.R', 'twin.space[beta].item[*].R');
    expect(
      ids(candidateHoldings(both, [...LABELS, ACCOUNT, OPEN], undefined, undefined, true, true)),
    ).toEqual(['dev', '*open']);
  });

  it('single resource, edge 1: a call naming nothing goes to that resource\'s label, not "account"', () => {
    const call = slices('twin.account.profile.R');
    const place = (holdings: typeof LABELS) =>
      ids(candidateHoldings(call, holdings, undefined, undefined, true, false, 'beta'));
    expect(place([...LABELS, ACCOUNT])).toEqual(['dev']);
    expect(place([LABELS[0]!, ACCOUNT])).toBe('single-not-held');
    // A marked tool still goes to "open"; with no single resource, the general rule holds.
    expect(
      ids(candidateHoldings(call, [...LABELS, OPEN], undefined, undefined, true, true, 'beta')),
    ).toEqual(['*open']);
    expect(ids(candidateHoldings(call, [...LABELS, ACCOUNT], undefined, undefined, true))).toEqual([
      '*account',
    ]);
  });
});

describe('candidateHoldings', () => {
  it('places a call naming one resource in its set', () => {
    expect(ids(candidateHoldings(slices('twin.space[beta].item[*].R'), SETS))).toEqual(['s2']);
  });

  it('places a call naming resources of two sets in both, in position order', () => {
    const named = slices('twin.space[delta].item[*].W', 'twin.space[alpha].item[*].R');
    expect(ids(candidateHoldings(named, SETS))).toEqual(['s1', 's3']);
  });

  it('judges a call naming no resource against every set', () => {
    expect(ids(candidateHoldings(slices('twin.account.profile.R'), SETS))).toEqual([
      's1',
      's2',
      's3',
    ]);
  });

  it('brings every set in as soon as one slice names no resource', () => {
    const mixed = slices('twin.space[beta].item[*].R', 'twin.account.profile.R');
    expect(ids(candidateHoldings(mixed, SETS))).toEqual(['s1', 's2', 's3']);
  });

  it('takes every identifier equal to a ref: a nested one of another set brings its set in', () => {
    expect(ids(candidateHoldings(slices('twin.space[gamma].item[beta].R'), SETS))).toEqual([
      's1',
      's2',
    ]);
  });

  it('is not fooled by an org slug equal to the ref of an app of another set (Fly)', () => {
    const fly = [
      { id: 's1', position: 1, refs: ['acme'], path_label: null },
      { id: 's2', position: 2, refs: ['acme-db'], path_label: null },
    ];
    expect(ids(candidateHoldings(slices('fly.org[acme].app[acme-db].deploy.W'), fly))).toEqual([
      's1',
      's2',
    ]);
  });

  it('judges a list naming resources of two sets against both', () => {
    const boards = [
      { id: 's1', position: 1, refs: ['b1'], path_label: null },
      { id: 's2', position: 2, refs: ['b2'], path_label: null },
    ];
    expect(ids(candidateHoldings(slices('miro.board[b1,b2].item[*].W'), boards))).toEqual([
      's1',
      's2',
    ]);
  });
});

describe("candidateHoldings — a label read on the call's path", () => {
  const ENVS = [
    { id: 'p', position: 1, refs: ['web', 'api'], path_label: 'prod' },
    { id: 'v', position: 2, refs: ['web', 'api'], path_label: 'preview' },
  ];
  const onPath = (slice: unknown) => {
    const text = JSON.stringify(slice);
    return text.includes('"prod"') ? 'prod' : text.includes('"preview"') ? 'preview' : null;
  };

  it('places a call in the holding of the label its path names, and only there', () => {
    expect(ids(candidateHoldings(slices('host.project[web].env[prod].W'), ENVS, onPath))).toEqual([
      'p',
    ]);
  });

  it('leaves a call uncovered when its path names a label the mission does not hold', () => {
    expect(
      ids(candidateHoldings(slices('host.project[web].env[dev].W'), ENVS, () => 'development')),
    ).toBe('uncovered');
  });
});

describe('holdingsLabel', () => {
  it('names one holding, two holdings and more', () => {
    expect(holdingsLabel([{ position: 2 }])).toBe('holding 2');
    expect(holdingsLabel([{ position: 1 }, { position: 2 }])).toBe('holdings 1 and 2');
    expect(holdingsLabel([{ position: 1 }, { position: 2 }, { position: 4 }])).toBe(
      'holdings 1, 2 and 4',
    );
  });
});

describe('candidateHoldings — branches qualified by their repository (SDK 3.2)', () => {
  const word = { one: 'x', other: 'xs' };
  const paths = {
    levels: [
      { entity: 'repo', word },
      { entity: 'branch', word, qualifiedBy: 'repo' },
    ],
  };
  const working = {
    id: 'w',
    position: 1,
    refs: ['acme/web:feat/a'],
    path_label: null,
    reaches_later: (item: { ident: string }) => item.ident.startsWith('feat/'),
  };
  const release = { id: 'r', position: 2, refs: ['acme/web:main'], path_label: null };

  it('places a branch by its qualified ref, never by its bare name', () => {
    const call = slices('github.repo[acme/web].branch[main].W');
    expect(ids(candidateHoldings(call, [working, release], undefined, paths))).toEqual(['r']);
  });

  it('places a branch made since the last discovery in the holding whose pattern matches it', () => {
    const call = slices('github.repo[acme/web].branch[feat/b].W');
    expect(ids(candidateHoldings(call, [working, release], undefined, paths))).toEqual(['w']);
  });

  it('a later branch no pattern matches is placed nowhere: every holding judges it', () => {
    const call = slices('github.repo[acme/web].branch[hotfix].W');
    expect(ids(candidateHoldings(call, [working, release], undefined, paths))).toEqual(['w', 'r']);
  });
});

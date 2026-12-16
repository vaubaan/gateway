import { describe, expect, test } from 'vitest';

import { envResolverFor, parseSlice } from '@vaubaan/policy-engine';

import {
  grantWord,
  labelledLevels,
  labelOnPath,
  NO_SINGLE_ENV,
  qualifierOnPath,
  qualifyingLevels,
  readsLabelsOnPath,
  serviceLabelOnPath,
  type PathsDeclaration,
} from '../../src/paths.ts';

/** Vercel's shape: projects ticked, the environment a level whose labels the path names. */
const hosting: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'env', word: { one: 'environment', other: 'environments' } },
  ],
  grant: ['project'],
  serviceLabels: [
    { name: 'prod', word: 'production', level: 'env', readFrom: 'path', effect: 'Serves.' },
    { name: 'preview', level: 'env', readFrom: 'path', effect: 'Per branch.' },
  ],
  userLabels: [{ level: 'project', byHand: true }],
  ruleCanName: ['project', 'env'],
};

/** Supabase's shape: one level, a service label given by the discovery. */
const database: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [{ entity: 'project', word: { one: 'project', other: 'projects' } }],
  grant: ['project'],
  serviceLabels: [
    { name: 'preview', level: 'project', readFrom: 'discovery', effect: 'Lives with a PR.' },
  ],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'staging-*' }, byHand: true }],
  ruleCanName: ['project'],
};

describe('grantWord', () => {
  test("is the word of the level a mission ticks, in the service's own word", () => {
    expect(grantWord(hosting)).toEqual({ one: 'project', other: 'projects' });
  });

  test('joins the words of several granted levels', () => {
    const two: PathsDeclaration = {
      ...hosting,
      levels: [
        { entity: 'domain', word: { one: 'domain', other: 'domains' } },
        { entity: 'list', word: { one: 'list', other: 'lists' } },
      ],
      grant: ['domain', 'list'],
    };
    expect(grantWord(two)).toEqual({ one: 'domain or list', other: 'domains and lists' });
  });
});

describe('labelledLevels', () => {
  test('the levels a service or a person labels, top down, each once', () => {
    expect(labelledLevels(hosting)).toEqual(['project', 'env']);
    expect(labelledLevels(database)).toEqual(['project']);
  });
});

describe('serviceLabelOnPath', () => {
  const labelOf = serviceLabelOnPath(hosting)!;

  test('reads the service label the path names at its level', () => {
    expect(labelOf(parseSlice('vercel.project[prj_1].env[prod].env-var[API_KEY].W'), [])).toBe(
      'prod',
    );
    expect(labelOf(parseSlice('vercel.project[prj_1].env[preview].deployment[*].R'), [])).toBe(
      'preview',
    );
  });

  test('undefined when the level is absent, terminal, or followed by another entity', () => {
    expect(labelOf(parseSlice('vercel.project[prj_1].domain[x].W'), [])).toBeUndefined();
    expect(labelOf(parseSlice('vercel.project[prj_1].env.R'), [])).toBeUndefined();
    expect(labelOf(parseSlice('vercel.project[prj_1].env.settings.R'), [])).toBeUndefined();
  });

  test.each([
    ['a wildcard', 'vercel.project[prj_1].env[*].env-var[*].R'],
    ['a recursive wildcard', 'vercel.project[prj_1].env[**].R'],
    ['a glob', 'vercel.project[prj_1].env[prod*].env-var[*].R'],
    ['a list', 'vercel.project[prj_1].env[prod,preview].env-var[*].R'],
    ['a label the service does not have', 'vercel.project[prj_1].env[staging].env-var[*].R'],
  ])('NO_SINGLE_ENV when the level holds %s: no resource label stands in', (_what, slice) => {
    expect(labelOf(parseSlice(slice), [])).toBe(NO_SINGLE_ENV);
  });

  test('composed by the host, a slice spanning several labels resolves to none', () => {
    // The resource is labelled `staging`; the slice reaches every environment of it.
    const labelled = [{ service: 'vercel', ref: 'prj_1', env: 'staging', displayName: 'app' }];
    const resolver = envResolverFor(labelled, labelOf);
    expect(resolver.resolveEnv(parseSlice('vercel.project[prj_1].env[*].env-var[K].W'))).toBeNull();
    expect(
      resolver.resolveEnv(parseSlice('vercel.project[prj_1].env[prod,preview].env-var[K].W')),
    ).toBeNull();
    // A slice that does not name the level still takes the resource's label.
    expect(resolver.resolveEnv(parseSlice('vercel.project[prj_1].domain[x].W'))).toBe('staging');
  });

  test('does not confuse an identifier equal to the level name', () => {
    // `[env]` is an identifier, not the `env` level.
    expect(labelOf(parseSlice('acme.space[env].thing[prod].W'), [])).toBeUndefined();
  });

  test('absent when no label is read from the path: the resource label alone applies', () => {
    expect(serviceLabelOnPath(database)).toBeUndefined();
    expect(readsLabelsOnPath(database)).toBe(false);
    expect(readsLabelsOnPath(hosting)).toBe(true);
  });
});

/** Gmail's shape: the mailbox granted whole, the correspondents labelled by the owner. */
const mail: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
    { entity: 'correspondent', word: { one: 'correspondent', other: 'correspondents' } },
  ],
  grant: ['mailbox'],
  userLabels: [
    {
      level: 'correspondent',
      pattern: { on: 'identifier', example: '*@acme.com' },
      byHand: true,
      qualifies: true,
    },
  ],
  ruleCanName: [],
};

describe("qualifierOnPath — the owner's label at a level that qualifies permissions", () => {
  const derive = qualifierOnPath(mail, ['internal', 'partners'])!;
  const read = (text: string) => derive(parseSlice(text), []);

  test('lists the levels that qualify, and none for a plugin without one', () => {
    expect(qualifyingLevels(mail)).toEqual(['correspondent']);
    expect(qualifierOnPath(hosting, ['x'])).toBeUndefined();
  });

  test('reads a label of the account, or "not labelled"', () => {
    expect(read('gmail.mailbox.me.correspondent[partners].draft-to.W')).toBe('partners');
    expect(read('gmail.mailbox.me.correspondent[unlabelled].send-to.W')).toBe('unlabelled');
  });

  test('a word the account does not have, a wildcard or a list resolve to no single label', () => {
    expect(read('gmail.mailbox.me.correspondent[customers].draft-to.W')).toBe(NO_SINGLE_ENV);
    expect(read('gmail.mailbox.me.correspondent[*].draft-to.W')).toBe(NO_SINGLE_ENV);
    expect(read('gmail.mailbox.me.correspondent[internal,partners].draft-to.W')).toBe(
      NO_SINGLE_ENV,
    );
  });

  test('a slice that does not name the level reads nothing', () => {
    expect(read('gmail.mailbox.me.to-zone[self].W')).toBeUndefined();
  });

  test('labelOnPath composes it with the service labels read on the path', () => {
    const resolve = envResolverFor([], labelOnPath(mail, ['partners']));
    expect(
      resolve.resolveEnv(parseSlice('gmail.mailbox.me.correspondent[partners].draft-to.W')),
    ).toBe('partners');
    expect(labelOnPath(hosting, ['partners'])).toBeDefined();
  });
});

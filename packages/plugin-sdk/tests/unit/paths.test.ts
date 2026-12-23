import { describe, expect, test } from 'vitest';

import { grantWord, type PathsDeclaration } from '../../src/paths.ts';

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

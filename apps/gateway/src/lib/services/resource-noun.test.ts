import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { RESOURCE_NOUN_FALLBACK, resourceNounOf } from './resource-noun';

const level = (entity: string, one: string, other: string) => ({
  entity,
  word: { one, other },
});

describe('resourceNounOf', () => {
  it('is the word of the level a mission ticks', () => {
    const paths = {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [level('repo', 'repository', 'repositories'), level('branch', 'branch', 'branches')],
      grant: ['repo'],
      userLabels: [{ level: 'repo', byHand: true }],
      ruleCanName: [],
    };
    expect(resourceNounOf({ paths })).toEqual({ one: 'repository', other: 'repositories' });
  });

  it('joins the words of several granted levels', () => {
    const paths = {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [level('domain', 'domain', 'domains'), level('list', 'list', 'lists')],
      grant: ['domain', 'list'],
      userLabels: [{ level: 'domain', byHand: true }],
      ruleCanName: [],
    };
    expect(resourceNounOf({ paths })).toEqual({
      one: 'domain or list',
      other: 'domains and lists',
    });
  });

  it('falls back to resource / resources for a plugin that is gone', () => {
    expect(resourceNounOf(null)).toBe(RESOURCE_NOUN_FALLBACK);
  });

  it('every shipped plugin names what a mission ticks', () => {
    for (const plugin of REPOSITORY_PLUGINS) {
      expect(resourceNounOf(plugin).one, plugin.id).not.toBe('');
    }
  });
});

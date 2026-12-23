/**
 * `ruleFieldNames`: the fields a condition may read on a plugin's accounts, from the SDK 5
 * paths shape the gateway still builds for its label view. The retired `noAccountDataTools`
 * stays refused by `definePlugin`.
 */
import { describe, expect, test } from 'vitest';

import { pluginIssues, RETIRED_NO_ACCOUNT_DATA_TOOLS } from '../../src/define-plugin.ts';
import { ruleFieldNames, type RuleField } from '../../src/rule-declaration.ts';
import { acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const stage: RuleField = {
  name: 'stage',
  word: 'stage',
  values: ['staging', 'prod', 'other'],
  from: { serviceLabelLevel: 'space', otherwise: 'other' },
};

describe('ruleFieldNames', () => {
  test('built-in fields first, the level field only where the grant holds several levels', () => {
    expect(ruleFieldNames({ grant: ['space', 'thing'], ruleFields: [stage] })).toEqual([
      'name',
      'identifier',
      'level',
      'stage',
    ]);
    expect(ruleFieldNames({ grant: ['space'] })).toEqual(['name', 'identifier']);
  });
});

describe('noAccountDataTools (retired in SDK 5.0)', () => {
  test('a plugin still declaring it is refused: its tools act at root', () => {
    expect(
      pluginIssues({ ...acmePlugin, noAccountDataTools: ['acme__list_things'] } as never),
    ).toEqual([RETIRED_NO_ACCOUNT_DATA_TOOLS]);
  });
});

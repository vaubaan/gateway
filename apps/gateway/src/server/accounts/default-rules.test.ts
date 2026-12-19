/**
 * The plugin's default rules as written at connection (risk model §2.3): every label they
 * name with no rights, the account's own values read from the parent's discovered metadata,
 * a rule the account has no value for left out.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import type { ResourceType } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { defaultSortingOf } from './default-rules';

const MAILBOX: ResourceType = { id: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } };
const correspondents = (rules: NonNullable<ResourceType['defaultRules']>): ResourceType => ({
  id: 'correspondent',
  word: { one: 'correspondent', other: 'correspondents' },
  parent: 'mailbox',
  defaultRules: rules,
});
const mailbox = (metadata: Record<string, unknown>) => [{ type: 'mailbox', metadata }];

describe('defaultSortingOf', () => {
  it("writes GitHub's Protected and Work, in order, with no rights", () => {
    const sorting = defaultSortingOf(githubPlugin, []);
    expect(sorting?.labels).toEqual([
      { name: 'protected', level: 'branch' },
      { name: 'work', level: 'branch' },
    ]);
    expect(sorting?.rules.map((r) => [r.label, r.operator, r.conditions.length])).toEqual([
      ['protected', 'or', 3],
      ['work', 'or', 3],
    ]);
    expect(sorting?.rights).toEqual([]);
  });

  it("reads the account's own value from the parent's metadata, exactly", () => {
    const types = [
      MAILBOX,
      correspondents([
        { label: 'self', operator: 'and', when: [{ field: 'name', from: { metadata: 'email' } }] },
      ]),
    ];
    expect(defaultSortingOf({ resourceTypes: types }, mailbox({ email: 'me@x.example' }))).toEqual({
      labels: [{ name: 'self', level: 'correspondent' }],
      rules: [
        {
          label: 'self',
          operator: 'and',
          conditions: [{ field: 'name', glob: 'me@x.example', negated: false }],
        },
      ],
      rights: [],
    });
  });

  it('leaves the rule out with no value, or a value a glob would read as any run', () => {
    const types = [
      MAILBOX,
      correspondents([
        { label: 'self', operator: 'and', when: [{ field: 'name', from: { metadata: 'email' } }] },
      ]),
    ];
    for (const metadata of [{}, { email: '' }, { email: [] }, { email: '*@x.example' }]) {
      expect(defaultSortingOf({ resourceTypes: types }, mailbox(metadata))).toEqual({
        labels: [],
        rules: [],
        rights: [],
      });
    }
  });

  it('a list matches any of its values; negated, none of them', () => {
    const rules = (operator: 'and' | 'or', not = false) => [
      MAILBOX,
      correspondents([
        { label: 'mine', operator, when: [{ field: 'name', from: { metadata: 'all' }, not }] },
      ]),
    ];
    const read = { all: ['a@x.example', 'b@x.example'] };
    const shape = (types: ResourceType[]) =>
      defaultSortingOf({ resourceTypes: types }, mailbox(read))?.rules.map((r) =>
        r.conditions.map((c) => `${c.negated ? '!' : ''}${c.glob}`),
      );
    expect(shape(rules('or'))).toEqual([['a@x.example', 'b@x.example']]);
    expect(shape(rules('and'))).toEqual([['a@x.example'], ['b@x.example']]);
    expect(shape(rules('and', true))).toEqual([['!a@x.example', '!b@x.example']]);
    // Refused by the SDK at build and load; a declaration that slips past it is a failure.
    expect(() => shape(rules('or', true))).toThrow("a negated from in an 'or' rule");
  });

  it('nothing for a plugin without resource types', () => {
    expect(defaultSortingOf({}, [])).toBeNull();
  });
});

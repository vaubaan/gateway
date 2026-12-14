import { describe, expect, it } from 'vitest';

import type { SortingView } from '@/server/accounts/sorting-service';

import { bodyOf, draftOf, isChanged, moved, problemOf, ruleSentence } from './sorting-model';

const FIELDS: SortingView['fields'] = [
  { name: 'name', word: 'branch', values: null },
  { name: 'identifier', word: 'identifier', values: null },
  { name: 'type', word: 'branch type', values: ['main', 'preview'] },
];

const RIGHT = {
  gate: 'auto',
  quota: 10,
  periodSeconds: 86_400,
  rateLimit: 60,
  rateWindowSeconds: 60,
} as const;

const VIEW = {
  labels: [
    { id: 'L-account', name: '*account', builtin: 'account', resources: 0, missions: [] },
    { id: 'L-prod', name: 'prod', builtin: null, resources: 1, missions: [] },
    { id: 'L-dev', name: 'dev', builtin: null, resources: 2, missions: [] },
  ],
  rules: [
    {
      label: 'prod',
      operator: 'or',
      future: 'auto',
      conditions: [{ field: 'name', glob: 'main', negated: false }],
      catches: 1,
      shadowed: false,
    },
    {
      label: 'dev',
      operator: 'and',
      future: 'never',
      conditions: [
        { field: 'name', glob: 'feat/*', negated: false },
        { field: 'name', glob: 'feat/legacy', negated: true },
      ],
      catches: 2,
      shadowed: false,
    },
  ],
  rights: [
    { label: '*account', ...RIGHT, riskId: 'acme.read' },
    { label: 'prod', ...RIGHT, riskId: 'acme.write', gate: 'approval' },
    { label: 'dev', ...RIGHT, riskId: 'acme.write' },
  ],
} as unknown as SortingView;

describe('the sorting editor model', () => {
  it("carries each label's rights through a rename, and drops a deleted label's", () => {
    const draft = draftOf(VIEW);
    expect(draft.rights.map((r) => [r.label, r.riskId])).toEqual([
      ['*account', 'acme.read'],
      ['L-prod', 'acme.write'],
      ['L-dev', 'acme.write'],
    ]);
    const edited = {
      ...draft,
      labels: draft.labels
        .filter((l) => l.key !== 'L-dev')
        .map((l) => (l.key === 'L-prod' ? { ...l, name: 'live' } : l)),
      rules: draft.rules.filter((r) => r.label !== 'L-dev'),
    };
    expect(bodyOf(edited, 'r1').rights.map((r) => [r.label, r.riskId, r.gate])).toEqual([
      ['*account', 'acme.read', 'auto'],
      ['live', 'acme.write', 'approval'],
    ]);
    expect(isChanged({ ...draft, rights: draft.rights.slice(1) }, draft)).toBe(true);
    expect(problemOf({ ...draft, rights: [{ ...draft.rights[0]!, quota: 0 }] })).toBe(
      'Every allowed action needs a quota of at least 1.',
    );
  });

  it('drafts the user labels by id and the rules by label key, the built-in labels left out', () => {
    const draft = draftOf(VIEW);
    expect(draft.labels.map((l) => [l.key, l.id, l.name])).toEqual([
      ['L-prod', 'L-prod', 'prod'],
      ['L-dev', 'L-dev', 'dev'],
    ]);
    expect(draft.rules.map((r) => r.label)).toEqual(['L-prod', 'L-dev']);
    expect(isChanged(draft, draftOf(VIEW))).toBe(false);
  });

  it('sends a rename with the label id, so the label (and its missions) is kept', () => {
    const draft = draftOf(VIEW);
    const renamed = {
      ...draft,
      labels: draft.labels.map((l) => (l.id === 'L-prod' ? { ...l, name: 'production' } : l)),
    };
    expect(isChanged(renamed, draft)).toBe(true);
    const body = bodyOf(renamed, 'rev-1');
    expect(body.revision).toBe('rev-1');
    expect(body.labels).toContainEqual({ id: 'L-prod', name: 'production' });
    expect(body.rules[0]?.label).toBe('production');
    expect(body).not.toHaveProperty('confirm');
    expect(bodyOf(renamed, 'rev-1', true)).toMatchObject({ confirm: true });
  });

  it('sends a new label by name alone', () => {
    const draft = draftOf(VIEW);
    const added = {
      ...draft,
      labels: [...draft.labels, { key: 'n1', id: null, name: ' staging ' }],
    };
    expect(bodyOf(added, 'r').labels.at(-1)).toEqual({ name: 'staging' });
  });

  it('reads a rule back as a sentence in the service words', () => {
    const [prod, dev] = draftOf(VIEW).rules;
    expect(ruleSentence(prod!, 'prod', FIELDS, 'branches')).toBe(
      'branches matching main → prod, new ones: auto',
    );
    expect(ruleSentence(dev!, 'dev', FIELDS, 'branches')).toBe(
      'branches matching feat/* and not feat/legacy → dev, new ones: never',
    );
    const typed = {
      operator: 'or' as const,
      future: 'approval' as const,
      conditions: [{ field: 'type', glob: 'preview', negated: false }],
    };
    expect(ruleSentence(typed, null, FIELDS, 'branches')).toBe(
      'branches matching branch type is preview → no label, new ones: ask a validator',
    );
  });

  it('says what keeps a draft from being saved', () => {
    const draft = draftOf(VIEW);
    expect(problemOf(draft)).toBeNull();
    const twice = { ...draft, labels: draft.labels.map((l) => ({ ...l, name: 'same' })) };
    expect(problemOf(twice)).toBe('Two labels are named same.');
    const empty = {
      ...draft,
      rules: [{ ...draft.rules[0]!, conditions: [{ field: 'name', glob: ' ', negated: false }] }],
    };
    expect(problemOf(empty)).toBe('Every condition needs a value.');
  });

  it('moves a rule to a new place', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b', 'c'], 0, 5)).toEqual(['a', 'b', 'c']);
  });
});

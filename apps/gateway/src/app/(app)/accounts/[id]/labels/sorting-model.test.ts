import { describe, expect, it } from 'vitest';

import { labelOfResource, resourceFields } from '@/lib/labels/sorting';
import type { SortingView } from '@/server/accounts/sorting-service';

import {
  bodyOf,
  draftOf,
  isChanged,
  moved,
  problemOf,
  ruleSentence,
  withPreset,
  withResourcePlaced,
} from './sorting-model';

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
  it('fills the draft from a preset: its rules, its new labels closed, a label it names kept', () => {
    const draft = draftOf(VIEW);
    let n = 0;
    const filled = withPreset(
      draft,
      {
        id: 'main-and-releases',
        title: 'Production: main and release branches',
        why: 'What ships is judged apart.',
        rules: [
          {
            label: 'prod',
            operator: 'or',
            future: 'auto',
            conditions: [
              { field: 'name', glob: 'main', negated: false },
              { field: 'name', glob: 'release/*', negated: false },
            ],
          },
          {
            label: 'work',
            operator: 'or',
            future: 'auto',
            conditions: [{ field: 'name', glob: '*', negated: false }],
          },
        ],
      },
      () => `label:new:${(n += 1)}`,
    );
    // "prod" exists: kept by key, with its rights; "work" is new; "dev" stays, named by no rule.
    expect(filled.labels.map((l) => [l.key, l.name])).toEqual([
      ['L-prod', 'prod'],
      ['L-dev', 'dev'],
      ['label:new:1', 'work'],
    ]);
    expect(filled.rules.map((r) => r.label)).toEqual(['L-prod', 'label:new:1']);
    expect(filled.rights).toEqual(draft.rights);
    const body = bodyOf(filled, 'r1');
    expect(body.labels).toContainEqual({ name: 'work' });
    expect(body.rights.some((r) => r.label === 'work')).toBe(false);
  });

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
    // A stored "never" reads as what applies today, and the draft writes `auto` back.
    expect(ruleSentence(VIEW.rules[1]!, 'dev', FIELDS, 'branches')).toBe(
      'branches matching feat/* and not feat/legacy → dev, new ones: auto (“never” is not applied yet)',
    );
    expect(dev!.future).toBe('auto');
    expect(ruleSentence(dev!, 'dev', FIELDS, 'branches')).toBe(
      'branches matching feat/* and not feat/legacy → dev, new ones: auto',
    );
    const typed = {
      operator: 'or' as const,
      future: 'approval' as const,
      conditions: [{ field: 'type', glob: 'preview', negated: false }],
    };
    expect(ruleSentence(typed, null, FIELDS, 'branches')).toBe(
      'branches matching branch type is preview → no label, new ones: auto (“ask a validator” is not applied yet)',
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

  it('puts one resource in a label by hand: an exact rule on top, catching it alone', () => {
    const saved = draftOf(VIEW);
    const placed = withResourcePlaced(
      saved,
      { ref: 'acme/app:feat/x', name: 'feat/x' },
      'L-prod',
      'k',
    );
    expect(placed.rules[0]).toEqual({
      key: 'k',
      label: 'L-prod',
      operator: 'or',
      future: 'auto',
      conditions: [{ field: 'name', glob: 'feat/x', negated: false }],
    });
    expect(placed.rules.slice(1)).toEqual(saved.rules);
    // Sorted as the server sorts: feat/x moves to prod, feat/y stays in dev, main in prod.
    const rules = placed.rules.map((r) => ({ labelId: r.label, ...r }));
    const labelOf = (ref: string, name: string) =>
      labelOfResource(rules, resourceFields({ ref, displayName: name }));
    expect(labelOf('acme/app:feat/x', 'feat/x')).toBe('L-prod');
    expect(labelOf('acme/app:feat/y', 'feat/y')).toBe('L-dev');
    expect(labelOf('acme/app:main', 'main')).toBe('L-prod');
    expect(isChanged(placed, saved)).toBe(true);
  });

  it('places a resource whose name holds * by its identifier, and can put it in no label', () => {
    const placed = withResourcePlaced(
      draftOf(VIEW),
      { ref: 'acme/app:feat/*star', name: 'feat/*star' },
      null,
      'k',
    );
    expect(placed.rules[0]?.conditions).toEqual([
      { field: 'identifier', glob: 'acme/app:feat/*star', negated: false },
    ]);
    expect(placed.rules[0]?.label).toBeNull();
  });

  it('moves a rule to a new place', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b', 'c'], 0, 5)).toEqual(['a', 'b', 'c']);
  });
});

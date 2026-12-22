/**
 * A mission's holdings read from the account's labels: the rules place each resource, the
 * picked labels become holdings with their rights as lines, root takes what names no
 * resource.
 */
import { describe, expect, it } from 'vitest';

import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';
import { fieldsOfResource, type FieldSources } from '../accounts/label-placement';
import { labelHoldingsOf } from './label-holdings';

function resource(
  id: string,
  ref: string,
  extra: Partial<AccountResourceRecord> = {},
): AccountResourceRecord {
  return {
    id,
    accountId: 'gh',
    ref,
    labels: [],
    serviceLabel: null,
    level: null,
    parentRef: null,
    fields: null,
    displayName: ref.split(':').pop() ?? ref,
    discoveredAt: '2026-12-13T00:00:00.000Z',
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
    ...extra,
  };
}

const SORTING: AccountSorting = {
  unsorted: [],
  labels: [
    { id: 'L-account', accountId: 'gh', name: '*root', builtin: 'root', level: 'root' },
    { id: 'L-prod', accountId: 'gh', name: 'prod', builtin: null, level: 'branch' },
    { id: 'L-dev', accountId: 'gh', name: 'dev', builtin: null, level: 'branch' },
  ],
  rules: [
    {
      id: 'r1',
      position: 1,
      labelId: 'L-prod',
      level: null,
      operator: 'or',
      conditions: [
        { field: 'name', glob: 'main', negated: false },
        { field: 'name', glob: 'release/*', negated: false },
      ],
    },
    {
      id: 'r2',
      position: 2,
      labelId: 'L-dev',
      level: null,
      operator: 'and',
      conditions: [{ field: 'name', glob: '*', negated: false }],
    },
  ],
  rights: [
    {
      labelId: 'L-prod',
      riskId: 'github.contents.W',
      gate: 'approval',
      quota: 5,
      periodSeconds: 86400,
    },
    {
      labelId: 'L-dev',
      riskId: 'github.contents.W',
      gate: 'auto',
      quota: 100,
      periodSeconds: 86400,
    },
    {
      labelId: 'L-account',
      riskId: 'github.issues.W',
      gate: 'auto',
      quota: 20,
      periodSeconds: 86400,
    },
  ],
};

const DISCOVERED = [
  resource('main', 'acme/web:main'),
  resource('rel', 'acme/web:release/1.0'),
  resource('feat', 'acme/web:feat/x'),
  resource('gone', 'acme/web:old', { staleSince: '2026-12-01T00:00:00.000Z' }),
];

const read = (picks: string[], isSelf: (r: AccountResourceRecord) => boolean = () => false) =>
  labelHoldingsOf({
    accountId: 'gh',
    sources: null,
    sorting: SORTING,
    picks,
    discovered: DISCOVERED,
    isSelf,
    rootType: undefined,
  });

describe('labelHoldingsOf', () => {
  it('reaches the resources the rules put in the labels the mission picks, a stale one too', () => {
    const held = read(['L-dev']);
    expect(held.reached.map((r) => r.id)).toEqual(['feat', 'gone']);
    expect(held.holdings).toHaveLength(1);
    expect(held.holdings[0]).toMatchObject({
      id: 'L-dev',
      position: 1,
      resource_ids: ['feat', 'gone'],
    });
  });

  it('places a resource in the first label whose rule matches, never two', () => {
    const held = read(['L-prod', 'L-dev']);
    expect(held.holdings.map((h) => [h.id, h.resource_ids])).toEqual([
      ['L-prod', ['main', 'rel']],
      ['L-dev', ['feat', 'gone']],
    ]);
  });

  it("gives each picked label its rights as the holding's lines", () => {
    const held = read(['L-prod']);
    expect(held.policy).toEqual([
      {
        holding_id: 'L-prod',
        risk_id: 'github.contents.W',
        gate: 'approval',
        quota: 5,
        period_seconds: 86_400,
      },
    ]);
  });

  it('marks root as the holding of what names no resource', () => {
    const held = read(['L-account', 'L-dev']);
    expect(held.holdings.map((h) => h.id)).toEqual(['L-account', 'L-dev']);
    expect(held.holdings[0]).toMatchObject({ root: true, resource_ids: [] });
    expect(held.holdings[1]?.root).toBeUndefined();
    expect(held.policy.map((l) => l.holding_id)).toEqual(['L-account', 'L-dev']);
  });

  it('places a branch made since the last discovery by the rules', () => {
    // SDK 6: a part on a branch not listed yet, its `name` field as `splitCall` gives it.
    const branch = (ref: string, name: string) => ({
      type: 'branch',
      resource: ref,
      action: 'github.branch-read',
      fields: { name },
    });
    const [prod, dev] = read(['L-prod', 'L-dev']).holdings;
    expect(prod?.places_part?.(branch('acme/web:release/2.0', 'release/2.0'))).toBe(true);
    expect(dev?.places_part?.(branch('acme/web:release/2.0', 'release/2.0'))).toBe(false);
    expect(dev?.places_part?.(branch('acme/web:fix/y', 'fix/y'))).toBe(true);
  });

  it('places an item not known yet only in a label of its type, on an account with two', () => {
    const typed: AccountSorting = {
      ...SORTING,
      labels: SORTING.labels.map((l) =>
        l.id === 'L-prod'
          ? { ...l, level: 'secret' }
          : l.id === 'L-dev'
            ? { ...l, level: 'variable' }
            : l,
      ),
      rules: SORTING.rules.map((r) => ({
        ...r,
        conditions: [{ field: 'name', glob: '*', negated: false }],
      })),
    };
    const holdings = labelHoldingsOf({
      accountId: 'gh',
      sources: { ruleFields: [], grant: ['secret', 'variable'] },
      sorting: typed,
      picks: ['L-prod', 'L-dev'],
      discovered: [],
      isSelf: () => false,
      rootType: undefined,
    }).holdings;
    const [secrets, variables] = ['L-prod', 'L-dev'].map((id) => holdings.find((h) => h.id === id));
    // SDK 6: the part's type is the level a rule of a typed label reads.
    const part = (type: string, resource: string, name: string) => ({
      type,
      resource,
      action: 'github-org.secret-read',
      fields: { name },
    });
    expect(secrets?.places_part?.(part('secret', 'secrets:DEPLOY_KEY', 'DEPLOY_KEY'))).toBe(true);
    expect(variables?.places_part?.(part('secret', 'secrets:DEPLOY_KEY', 'DEPLOY_KEY'))).toBe(
      false,
    );
    expect(variables?.places_part?.(part('variable', 'variables:REGION', 'REGION'))).toBe(true);
  });

  it("leaves out a resource of the instance's own hosting", () => {
    const held = read(['L-prod'], (r) => r.ref === 'acme/web:main');
    expect(held.reached.map((r) => r.id)).toEqual(['rel']);
  });
});

describe('fieldsOfResource', () => {
  // As Supabase and Stripe declare them, plus a metadata source.
  const SOURCES: FieldSources = {
    serviceLabels: [
      {
        name: 'preview',
        word: 'preview branch',
        level: 'project',
        readFrom: 'discovery',
        effect: '',
      },
      { name: 'live', level: 'mode', readFrom: 'discovery', effect: '' },
    ],
    ruleFields: [
      {
        name: 'type',
        word: 'branch type',
        values: ['main', 'preview'],
        from: { serviceLabelLevel: 'project', otherwise: 'main' },
      },
      { name: 'region', word: 'region', values: ['eu', 'us'], from: { metadata: 'region' } },
    ],
  };
  const of = (extra: Partial<AccountResourceRecord>) =>
    fieldsOfResource(SOURCES, {
      ref: 'proj',
      displayName: 'prod',
      serviceLabel: null,
      level: null,
      metadata: null,
      ...extra,
    });

  it('reads a typed field from the service label discovery gave at its level, else its default', () => {
    expect(of({ serviceLabel: 'preview' })('type')).toBe('preview');
    expect(of({})('type')).toBe('main');
    // A service label of another level is not this field's value.
    expect(of({ serviceLabel: 'live' })('type')).toBe('main');
  });

  it('reads a typed field declared on metadata from that key, a string only', () => {
    expect(of({ metadata: { region: 'eu' } })('region')).toBe('eu');
    expect(of({ metadata: { region: 3 } })('region')).toBeNull();
    expect(of({ serviceLabel: 'preview' })('region')).toBeNull();
  });

  it('reads the level discovery listed the resource at, and an undeclared field as unknown (risk model §6)', () => {
    expect(of({ level: 'list' })('level')).toBe('list');
    expect(of({})('level')).toBeNull();
    expect(of({ serviceLabel: 'preview' })('mode')).toBeUndefined();
    expect(of({})('name')).toBe('prod');
    expect(of({})('identifier')).toBe('proj');
  });
});

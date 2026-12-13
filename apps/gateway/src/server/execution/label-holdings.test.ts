/**
 * A mission's holdings read from the account's labels: the rules place each resource, the
 * picked labels become holdings with their rights as lines, "account" takes what names no
 * resource, "open" waits for batch 7.
 */
import { describe, expect, it } from 'vitest';

import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';
import { fieldsOfResource } from '../accounts/label-placement';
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
  labels: [
    { id: 'L-account', accountId: 'gh', name: '*account', builtin: 'account' },
    { id: 'L-open', accountId: 'gh', name: '*open', builtin: 'open' },
    { id: 'L-prod', accountId: 'gh', name: 'prod', builtin: null },
    { id: 'L-dev', accountId: 'gh', name: 'dev', builtin: null },
  ],
  rules: [
    {
      id: 'r1',
      position: 1,
      labelId: 'L-prod',
      operator: 'or',
      future: 'auto',
      conditions: [
        { field: 'name', glob: 'main', negated: false },
        { field: 'name', glob: 'release/*', negated: false },
      ],
    },
    {
      id: 'r2',
      position: 2,
      labelId: 'L-dev',
      operator: 'and',
      future: 'auto',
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
      rateLimit: 10,
      rateWindowSeconds: 60,
    },
    {
      labelId: 'L-dev',
      riskId: 'github.contents.W',
      gate: 'auto',
      quota: 100,
      periodSeconds: 86400,
      rateLimit: 10,
      rateWindowSeconds: 60,
    },
    {
      labelId: 'L-account',
      riskId: 'github.issues.W',
      gate: 'auto',
      quota: 20,
      periodSeconds: 86400,
      rateLimit: 10,
      rateWindowSeconds: 60,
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
    service: 'github',
    sorting: SORTING,
    picks,
    discovered: DISCOVERED,
    isSelf,
  });

describe('labelHoldingsOf', () => {
  it('reaches the live resources the rules put in the labels the mission picks', () => {
    const held = read(['L-dev']);
    expect(held.reached.map((r) => r.id)).toEqual(['feat']);
    expect(held.holdings).toHaveLength(1);
    expect(held.holdings[0]).toMatchObject({ id: 'L-dev', position: 1, resource_ids: ['feat'] });
  });

  it('places a resource in the first label whose rule matches, never two', () => {
    const held = read(['L-prod', 'L-dev']);
    expect(held.holdings.map((h) => [h.id, h.resource_ids])).toEqual([
      ['L-prod', ['main', 'rel']],
      ['L-dev', ['feat']],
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
        rate_limit: { max: 10, window_seconds: 60 },
        period_seconds: 86_400,
      },
    ]);
  });

  it('marks "account" as the holding of what names no resource, and skips "open"', () => {
    const held = read(['L-account', 'L-open', 'L-dev']);
    expect(held.holdings.map((h) => h.id)).toEqual(['L-account', 'L-dev']);
    expect(held.holdings[0]).toMatchObject({ account_wide: true, resource_ids: [] });
    expect(held.policy.map((l) => l.holding_id)).toEqual(['L-account', 'L-dev']);
  });

  it('places a branch made since the last discovery by the rules', () => {
    const [prod, dev] = read(['L-prod', 'L-dev']).holdings;
    expect(prod?.places?.({ ref: 'acme/web:release/2.0', ident: 'release/2.0' })).toBe(true);
    expect(dev?.places?.({ ref: 'acme/web:release/2.0', ident: 'release/2.0' })).toBe(false);
    expect(dev?.places?.({ ref: 'acme/web:fix/y', ident: 'fix/y' })).toBe(true);
  });

  it("leaves out a resource of the instance's own hosting", () => {
    const held = read(['L-prod'], (r) => r.ref === 'acme/web:main');
    expect(held.reached.map((r) => r.id)).toEqual(['rel']);
  });
});

describe('fieldsOfResource', () => {
  it('reads a field beyond name and identifier from the label discovery gave', () => {
    const preview = fieldsOfResource('supabase', {
      ref: 'br_1',
      displayName: 'feature',
      serviceLabel: 'preview',
    });
    const main = fieldsOfResource('supabase', {
      ref: 'proj',
      displayName: 'prod',
      serviceLabel: null,
    });
    expect(preview('type')).toBe('preview');
    expect(main('type')).toBe('main');
    expect(main('name')).toBe('prod');
    expect(main('identifier')).toBe('proj');
  });
});

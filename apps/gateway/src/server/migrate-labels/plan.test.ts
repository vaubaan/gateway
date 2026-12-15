import { describe, expect, it } from 'vitest';

import { globsMayMeet, labelNameOf, planMigration, rulesOfPattern, type Snapshot } from './plan';

const AT = '2026-12-01T00:00:00.000Z';

describe('rulesOfPattern', () => {
  it('reads globs as one OR, and an exclusion as AND NOT beside each glob kept', () => {
    expect(rulesOfPattern('l', 'main, release/*', 'name')).toEqual([
      {
        labelId: 'l',
        operator: 'or',
        byHand: false,
        conditions: [
          { field: 'name', glob: 'main', negated: false },
          { field: 'name', glob: 'release/*', negated: false },
        ],
      },
    ]);
    expect(rulesOfPattern('l', 'feat/*, fix/*, !feat/legacy', 'name')).toEqual([
      {
        labelId: 'l',
        operator: 'and',
        byHand: false,
        conditions: [
          { field: 'name', glob: 'feat/*', negated: false },
          { field: 'name', glob: 'feat/legacy', negated: true },
        ],
      },
      {
        labelId: 'l',
        operator: 'and',
        byHand: false,
        conditions: [
          { field: 'name', glob: 'fix/*', negated: false },
          { field: 'name', glob: 'feat/legacy', negated: true },
        ],
      },
    ]);
  });

  it('reads exclusions alone as everything else', () => {
    expect(rulesOfPattern('l', '!main', 'name')).toEqual([
      {
        labelId: 'l',
        operator: 'and',
        byHand: false,
        conditions: [{ field: 'name', glob: 'main', negated: true }],
      },
    ]);
  });
});

describe('globsMayMeet', () => {
  it('is exact on literals and on prefixes and suffixes, and says yes when unsure', () => {
    expect(globsMayMeet('main', 'main')).toBe(true);
    expect(globsMayMeet('main', 'dev')).toBe(false);
    expect(globsMayMeet('release/*', 'release/2.0')).toBe(true);
    expect(globsMayMeet('release/*', 'main')).toBe(false);
    expect(globsMayMeet('release/*', 'feat/*')).toBe(false);
    expect(globsMayMeet('release/*', 'rel*')).toBe(true);
    expect(globsMayMeet('*-prod', '*-staging')).toBe(false);
    expect(globsMayMeet('*', 'anything*')).toBe(true);
  });
});

describe('planMigration', () => {
  const snapshot = (pattern: string): Snapshot => ({
    accounts: [{ id: 'a', service: 'fly', displayName: 'Fly', createdAt: AT }],
    labels: [
      {
        id: 'old-api',
        accountId: 'a',
        level: 'app',
        name: 'api',
        kind: 'user',
        readFrom: null,
        pattern,
        patternOn: 'name',
        itemIds: [],
        createdAt: AT,
      },
      {
        id: 'old-prod',
        accountId: 'a',
        level: 'app',
        name: 'prod',
        kind: 'user',
        readFrom: null,
        pattern: '*-prod',
        patternOn: 'name',
        itemIds: [],
        createdAt: '2026-12-02T00:00:00.000Z',
      },
    ],
    resources: [
      {
        id: 'r',
        accountId: 'a',
        ref: 'web-prod',
        displayName: 'web-prod',
        staleSince: null,
        metadata: null,
        level: null,
      },
    ],
    missions: [{ id: 'm', name: 'Prod', status: 'active', periodSeconds: 86_400 }],
    missionAccounts: [{ missionId: 'm', accountId: 'a' }],
    holdings: [
      {
        id: 'h',
        missionId: 'm',
        accountId: 'a',
        position: 1,
        labelId: 'old-prod',
        unlabelled: false,
        resourceIds: [],
      },
    ],
    lines: [
      {
        holdingId: 'h',
        riskId: 'fly.deploy',
        gate: 'auto',
        quota: 5,
        rateLimit: 1,
        rateWindowSeconds: 60,
      },
    ],
  });

  it('picks an earlier label that may take what a held label would get later, and says so', () => {
    const plan = planMigration(snapshot('api-*'));
    expect(plan.problems).toEqual([]);
    const picked = plan.picks.map((p) => p.labelId);
    // api-* may meet *-prod (api-prod): the mission picks api too.
    expect(picked).toContain('lbl:a:api');
    expect(plan.report.missions[0]?.widened.join(' ')).toContain('picks "api" too');
  });

  it('leaves an earlier label that cannot meet the held one alone', () => {
    const plan = planMigration(snapshot('*-staging'));
    expect(plan.picks.map((p) => p.labelId).sort()).toEqual(['lbl:a:*account', 'lbl:a:prod']);
  });

  it('gives the two built-in labels of an account, even with no mission', () => {
    const plan = planMigration({
      ...snapshot('x'),
      missions: [],
      holdings: [],
      lines: [],
      missionAccounts: [],
    });
    expect(plan.labels.filter((l) => l.builtin !== null).map((l) => l.name)).toEqual([
      '*account',
      '*open',
    ]);
    expect(plan.rights).toEqual([]);
  });
});

describe('a single-resource account', () => {
  const one = (service: string, displayName: string): Snapshot => ({
    accounts: [{ id: 'a', service, displayName: 'one', createdAt: AT }],
    labels: [],
    resources: [
      {
        id: 'r',
        accountId: 'a',
        ref: 'ref-1',
        displayName,
        staleSince: null,
        metadata: null,
        level: null,
      },
    ],
    missions: [{ id: 'm', name: 'M', status: 'active', periodSeconds: 86_400 }],
    missionAccounts: [{ missionId: 'm', accountId: 'a' }],
    holdings: [
      {
        id: 'h',
        missionId: 'm',
        accountId: 'a',
        position: 1,
        labelId: null,
        unlabelled: false,
        resourceIds: ['r'],
      },
    ],
    lines: [
      {
        holdingId: 'h',
        riskId: 'x.read',
        gate: 'auto',
        quota: 1,
        rateLimit: 1,
        rateWindowSeconds: 60,
      },
    ],
  });

  it('puts its one resource in a label named after it, on Gmail and vaubaan', () => {
    const gmail = planMigration(one('gmail', 'Ada@Acme.com'));
    expect(gmail.problems).toEqual([]);
    expect(gmail.labels.map((l) => l.name)).toContain('ada-acme-com');
    const vaubaan = planMigration(one('vaubaan', 'dogfood.vaubaan.app'));
    expect(vaubaan.labels.map((l) => l.name)).toContain('dogfood-vaubaan-app');
    expect(vaubaan.picks.map((p) => p.labelId)).toContain('lbl:a:dogfood-vaubaan-app');
  });

  it('keeps `unlabelled` on every other service', () => {
    expect(planMigration(one('fly', 'web')).labels.map((l) => l.name)).toContain('unlabelled');
  });

  it('reads a name as a label name', () => {
    expect(labelNameOf('Ada@Acme.com')).toBe('ada-acme-com');
    expect(labelNameOf('  --Mon compte__ ')).toBe('mon-compte');
    expect(labelNameOf('@@@')).toBeNull();
    expect(labelNameOf('x'.repeat(60))).toHaveLength(40);
  });
});

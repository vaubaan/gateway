import { describe, expect, it } from 'vitest';

import { ACME_LABELS, acmeAccount } from '../../../../../tests/support/missions/testing';
import { toneOf } from '@/lib/labels/rights-groups';

import { addAccount, initialFormState, removeAccount, tickLabel } from '../new/form-state';
import {
  changeSummary,
  gaugeOf,
  labelBadges,
  labelDetails,
  labelResourcesLine,
  labelUse,
  limitLine,
} from './card-model';

const acme = acmeAccount();
const noun = acme.resource_noun;
const [staging, prod, account] = ACME_LABELS;
if (!staging || !prod || !account) throw new Error('the Acme labels are three');

describe('a label’s line on a card', () => {
  it('reads the resources the rules put in it today, in the plugin’s noun', () => {
    expect(labelResourcesLine(noun, staging)).toBe('1 thing: App (staging)');
  });

  it('says a label holding nothing today, and leaves out what is gone or the instance’s own', () => {
    expect(labelResourcesLine(noun, { ...staging, resources: [] })).toBe('no thing today');
    const gone = staging.resources.map((r) => ({ ...r, stale: true }));
    expect(labelResourcesLine(noun, { ...staging, resources: gone })).toBe('no thing today');
  });

  it('counts a resource hidden from new missions, still reached, but never names it', () => {
    const app = staging.resources[0];
    if (!app) throw new Error('staging holds App (staging)');
    const shown = { ...app, id: 'res-shown', display_name: 'Shown' };
    const hidden = { ...app, id: 'res-hidden', display_name: 'Secret', hidden: true };
    const line = labelResourcesLine(noun, { ...staging, resources: [shown, hidden] });
    expect(line).toBe('2 things: Shown, and 1 hidden from new missions');
    expect(line).not.toContain('Secret');
    expect(labelResourcesLine(noun, { ...staging, resources: [hidden] })).toBe(
      '1 thing, all hidden from new missions',
    );
  });

  it("reads the built-in root label as the calls that name no resource, in the plugin's root word", () => {
    expect(labelResourcesLine(noun, { ...account, word: 'whole repository' })).toBe(
      'calls that name no thing: the whole repository',
    );
    expect(labelResourcesLine(noun, { ...account, word: 'gateway account' })).toBe(
      'calls that name no thing: the gateway account',
    );
    expect(labelResourcesLine(noun, account)).not.toContain('the account itself');
  });
});

describe('a label’s badges and its "Details"', () => {
  it('counts what runs freely, what asks first and every action; nothing for a label that grants nothing', () => {
    expect(labelBadges(prod)).toEqual({ free: 1, ask: 1, total: 2 });
    expect(labelBadges(staging)).toEqual({ free: 2, ask: 0, total: 2 });
    expect(labelBadges({ rights: [] })).toBeNull();
  });

  it('sums up a folded group: what runs freely, what asks first, and its tone', () => {
    const summary = (l: typeof staging) =>
      labelDetails(acme.risks, l).map((g) => [g.free, g.ask, toneOf(g)]);
    expect(summary(staging)).toEqual([
      [1, 0, 'free'],
      [1, 0, 'free'],
    ]);
    expect(summary(account)).toEqual([[0, 1, 'ask']]);
    const mixed = {
      rights: [
        {
          risk_id: 'acme[staging].write',
          gate: 'auto' as const,
          quota: 100,
          period_seconds: 86_400,
        },
        {
          risk_id: 'acme[staging].bulk-delete',
          gate: 'approval' as const,
          quota: 5,
          period_seconds: 86_400,
        },
      ],
      actions: [
        {
          id: 'change',
          label: 'Change',
          risk_ids: ['acme[staging].write', 'acme[staging].bulk-delete'],
        },
      ],
    };
    const [change] = labelDetails(acme.risks, mixed);
    expect(change).toMatchObject({ id: 'change', free: 1, ask: 1 });
    expect(change && toneOf(change)).toBe('mixed');
  });

  it('lists the groups in catalog order, and only the actions the label grants, named with their env', () => {
    const groups = labelDetails(acme.risks, prod);
    expect(groups.map((g) => g.label)).toEqual(['Read', 'Change']);
    expect(
      groups.map((g) => g.lines.map((a) => [a.name, a.gate, a.quota, a.periodSeconds])),
    ).toEqual([
      [['Read things', 'auto', 100, 86_400]],
      [['Write a thing · prod', 'approval', 5, 86_400]],
    ]);
  });

  it('puts a right no macro-action holds in "Anything else", after the ones that group has', () => {
    const groups = labelDetails(acme.risks, {
      rights: [
        { risk_id: 'acme.read', gate: 'auto', quota: 10, period_seconds: 86_400 },
        { risk_id: 'acme.retired', gate: 'approval', quota: 1, period_seconds: 86_400 },
      ],
      actions: [{ id: 'read', label: 'Read', risk_ids: ['acme.read'] }],
    });
    expect(groups.map((g) => [g.id, g.label, g.lines.map((a) => a.name)])).toEqual([
      ['read', 'Read', ['Read things']],
      ['anything-else', 'Anything else', ['acme.retired']],
    ]);
    const withOther = labelDetails(acme.risks, {
      rights: [
        { risk_id: 'acme.uncategorized-write', gate: 'auto', quota: 50, period_seconds: 86_400 },
        { risk_id: 'acme.retired', gate: 'approval', quota: 1, period_seconds: 86_400 },
      ],
      actions: [
        { id: 'anything-else', label: 'Anything else', risk_ids: ['acme.uncategorized-write'] },
      ],
    });
    expect(withOther.map((g) => g.lines.map((a) => a.riskId))).toEqual([
      ['acme.uncategorized-write', 'acme.retired'],
    ]);
  });

  it('words a limit over its period: day, hour, week, 30 days; the number alone without one', () => {
    expect(limitLine(5000, 86_400)).toBe('5,000 / day');
    expect(limitLine(20, 3600)).toBe('20 / hour');
    expect(limitLine(20, 604_800)).toBe('20 / week');
    expect(limitLine(20, 30 * 86_400)).toBe('20 / 30 days');
    expect(limitLine(20, undefined)).toBe('20');
  });
});

describe('the gauge of a label', () => {
  it('follows the right closest to its quota, never an average', () => {
    const top = gaugeOf([
      { riskId: 'acme.read', label: 'Read', used: 50, quota: 100, gate: 'auto' },
      { riskId: 'acme.admin', label: 'Admin', used: 1, quota: 1, gate: 'approval' },
    ]);
    expect(top?.riskId).toBe('acme.admin');
    expect(gaugeOf([])).toBeNull();
  });
});

describe('the use of each label on the mission page', () => {
  it('turns what the server says is left into what the mission used, right by right', () => {
    const use = labelUse([
      {
        name: 'prod',
        rights: [
          { risk_id: 'acme.read', label: 'Read things', gate: 'auto', quota: 100, remaining: 60 },
          {
            risk_id: 'acme[prod].write',
            label: 'Write a thing',
            gate: 'approval',
            quota: 5,
            remaining: 0,
          },
        ],
      },
      { name: '*root', rights: [] },
    ]);
    expect(use.prod?.map((u) => [u.riskId, u.used, u.quota, u.gate])).toEqual([
      ['acme.read', 40, 100, 'auto'],
      ['acme[prod].write', 5, 5, 'approval'],
    ]);
    expect(use['*root']).toEqual([]);
    expect(gaugeOf(use.prod ?? [])?.riskId).toBe('acme[prod].write');
  });

  it('reads nothing used while the mission is not active, and never below zero', () => {
    const use = labelUse([
      {
        name: 'staging',
        rights: [
          { risk_id: 'acme.read', label: 'Read things', gate: 'auto', quota: 10, remaining: null },
          // A count given back by a claim can leave more than the quota.
          { risk_id: 'acme.admin', label: 'Admin', gate: 'approval', quota: 1, remaining: 3 },
        ],
      },
    ]);
    expect(use.staging?.map((u) => u.used)).toEqual([0, 0]);
  });
});

describe('the summary bar of an edit', () => {
  it('says what changed: the name, an account added, a label ticked or unticked', () => {
    const second = acmeAccount({ id: 'conn-acme-2', display_name: 'Acme second' });
    const context = [acme, second];
    const before = { ...addAccount(initialFormState(), acme), name: 'Ship it' };
    let after = tickLabel(before, acme, 'prod', false);
    after = addAccount({ ...after, name: 'Ship it now' }, second);
    expect(changeSummary(context, before, after, { before: null, after: null })).toEqual([
      'Name changed',
      'Acme · Acme main: prod unticked',
      'Acme · Acme second added',
    ]);
    const both = addAccount(before, second);
    expect(
      changeSummary(context, both, removeAccount(both, acme.id), { before: null, after: null }),
    ).toEqual(['Acme · Acme main removed']);
    expect(
      changeSummary(context, before, before, { before: null, after: '2027-01-01T00:00:00.000Z' }),
    ).toEqual(['End date changed']);
  });
});

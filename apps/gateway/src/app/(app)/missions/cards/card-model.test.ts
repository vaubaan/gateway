import { describe, expect, it } from 'vitest';

import { ACME_LABELS, acmeAccount } from '../../../../../tests/support/missions/testing';

import { addAccount, initialFormState, removeAccount, tickLabel } from '../new/form-state';
import {
  changeSummary,
  gaugeOf,
  labelResourcesLine,
  labelRightsLines,
  labelUse,
  rightsDigest,
  RIGHTS_LINE_NAMED,
  rightsLineText,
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

  it('reads the built-in "account" label as the calls that name no resource', () => {
    expect(labelResourcesLine(noun, account)).toBe('calls that name no thing: the account itself');
  });

  it('reads its rights one line per macro-action: the trust level or "set by hand", what asks first', () => {
    // The fixture's read line is what Careful writes; its change lines are not any level's.
    const text = (l: Parameters<typeof labelRightsLines>[1]) =>
      labelRightsLines(acme.risks, l)?.map(rightsLineText);
    expect(text(staging)).toEqual(['Read: Careful', 'Change: set by hand']);
    expect(text(prod)).toEqual([
      'Read: Careful',
      'Change: set by hand · Asks first: Write a thing',
    ]);
    expect(text(account)).toEqual([
      'Administer: set by hand · Asks first: Change account settings',
    ]);
    // Each action that asks first carries its id, for its link to the Reference.
    expect(labelRightsLines(acme.risks, account)?.[0]?.asks).toEqual([
      { risk_id: 'acme.admin', label: 'Change account settings' },
    ]);
    expect(
      text({
        rights: [{ risk_id: 'acme.read', gate: 'auto' }],
        actions: [{ id: 'read', label: 'Read', trust_level: 'careful', asks_first: [] }],
      }),
    ).toEqual(['Read: Careful']);
    expect(labelRightsLines(acme.risks, { rights: [], actions: [] })).toBeNull();
  });

  it('names at most four actions that ask first on a line, and counts the others', () => {
    const ids = ['acme.x1', 'acme.x2', 'acme.x3', 'acme.x4', 'acme.x5', 'acme.x6'];
    const [line] =
      labelRightsLines(acme.risks, {
        rights: ids.map((risk_id) => ({ risk_id, gate: 'approval' as const })),
        actions: [{ id: 'change', label: 'Change', trust_level: null, asks_first: ids }],
      }) ?? [];
    expect(line?.asks).toHaveLength(RIGHTS_LINE_NAMED);
    expect(line?.more).toBe(ids.length - RIGHTS_LINE_NAMED);
    expect(rightsLineText(line!)).toBe(
      'Change: set by hand · Asks first: acme.x1, acme.x2, acme.x3, acme.x4 and 2 more',
    );
  });

  it('reads in counts the rights no macro-action holds', () => {
    expect(
      labelRightsLines(acme.risks, {
        rights: [{ risk_id: 'acme.retired', gate: 'approval' }],
        actions: [],
      })?.map(rightsLineText),
    ).toEqual(['Asks first: acme.retired']);
  });

  it('names a right the catalog no longer words by its id', () => {
    const digest = rightsDigest(acme.risks, {
      rights: [{ risk_id: 'acme.retired', gate: 'approval' }],
    });
    expect(digest).toEqual({
      free: 0,
      asks: [{ risk_id: 'acme.retired', label: 'acme.retired' }],
    });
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
      { name: '*account', rights: [] },
    ]);
    expect(use.prod?.map((u) => [u.riskId, u.used, u.quota, u.gate])).toEqual([
      ['acme.read', 40, 100, 'auto'],
      ['acme[prod].write', 5, 5, 'approval'],
    ]);
    expect(use['*account']).toEqual([]);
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

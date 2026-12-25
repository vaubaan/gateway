/**
 * The `gmail` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts; spec
 * gateway-risk-model §7.5): the mailbox as the root, the correspondents under it; the porting
 * table; the use cases replayed on the demo data under the default limits. A wrong split is a
 * security hole (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertPartsCoverage,
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import gmailDemo from '../../src/demo.ts';
import gmailPlugin, { ACTION, partsOfGmail } from '../../src/index.ts';
import { TOOL } from '../../src/identity.ts';

const resources = demoResources(gmailPlugin, gmailDemo);
const SENSITIVE = { fields: {}, settings: { sensitive_labels: 'Payroll' } };
const THREAD = '18d4c2a1b0e9f8a7';

const actionsOf = (outcome: ReturnType<typeof partsOfGmail>): string[] =>
  'parts' in outcome ? outcome.parts.map((p) => `${p.action} ${p.resource}`) : [outcome.declined];

describe('gmail in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(gmailPlugin, gmailDemo);
  });

  it("sends the account's own address to self by a default rule, no built-in correspondent", () => {
    for (const id of ['correspondent']) {
      expect(gmailPlugin.resourceTypes?.find((t) => t.id === id)?.defaultRules).toEqual([
        {
          label: 'self',
          operator: 'and',
          when: [{ field: 'name', from: { metadata: 'account_email' } }],
        },
      ]);
    }
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(gmailPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(gmailPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(gmailPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(gmailPlugin, gmailDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('reads from each sender a search names, with its domain as a rule field', () => {
    expect(partsOfGmail(TOOL.searchThreads, { q: 'from:Lea@North.example' }, resources)).toEqual({
      parts: [
        { type: 'mailbox', resource: 'hugo@tidemark.example', action: ACTION.readMailbox },
        {
          type: 'correspondent',
          resource: 'lea@north.example',
          action: ACTION.readFrom,
          fields: { domain: 'north.example' },
        },
      ],
    });
  });

  it('reads from anyone when the sender is unknown: a fetch, a union, a negated sender', () => {
    expect(actionsOf(partsOfGmail(TOOL.getThread, { id: THREAD }, resources))).toContain(
      `${ACTION.readAnySender} hugo@tidemark.example`,
    );
    const union = actionsOf(
      partsOfGmail(TOOL.searchThreads, { q: 'from:a@x.example OR b' }, resources),
    );
    expect(union).toContain(`${ACTION.readAnySender} hugo@tidemark.example`);
    expect(union).toContain(`${ACTION.bulkRead} hugo@tidemark.example`);
    const negated = actionsOf(
      partsOfGmail(TOOL.searchThreads, { q: 'from:a@x.example -from:b@x.example' }, resources),
    );
    expect(negated).toContain(`${ACTION.readAnySender} hugo@tidemark.example`);
  });

  it('never trusts a no-reply local part: the sender is the address it is', () => {
    expect(
      actionsOf(partsOfGmail(TOOL.searchThreads, { q: 'from:no-reply@evil.example' }, resources)),
    ).toEqual([
      `${ACTION.readMailbox} hugo@tidemark.example`,
      `${ACTION.readFrom} no-reply@evil.example`,
    ]);
  });

  it("has a part per recipient, the mailbox's own address one like any other", () => {
    const to = (recipients: string[]) =>
      actionsOf(
        partsOfGmail(TOOL.sendMessage, { to: recipients, subject: 's', body: 'b' }, resources),
      );
    expect(to(['hugo@tidemark.example'])).toEqual([`${ACTION.sendTo} hugo@tidemark.example`]);
    expect(to(['hugo@tidemark.example', 'x@evil.example', 'sam@tidemark.example'])).toEqual([
      `${ACTION.sendTo} hugo@tidemark.example`,
      `${ACTION.sendTo} x@evil.example`,
      `${ACTION.sendTo} sam@tidemark.example`,
    ]);
  });

  it('guards a sensitive label once the account names some, in reads and in writes', () => {
    expect(actionsOf(partsOfGmail(TOOL.getThread, { id: THREAD }, resources))).not.toContain(
      `${ACTION.readSensitiveLabel} hugo@tidemark.example`,
    );
    expect(actionsOf(partsOfGmail(TOOL.getThread, { id: THREAD }, resources, SENSITIVE))).toContain(
      `${ACTION.readSensitiveLabel} hugo@tidemark.example`,
    );
    const write = (label: string) =>
      actionsOf(partsOfGmail(TOOL.labelThread, { thread_id: THREAD, label }, resources, SENSITIVE));
    expect(write('Payroll/2026')).toContain(`${ACTION.sensitiveLabelWrite} hugo@tidemark.example`);
    expect(write('Clients')).toContain(`${ACTION.sensitiveLabelWrite} hugo@tidemark.example`);
    expect(write('STARRED')).toEqual([`${ACTION.labelWrite} hugo@tidemark.example`]);
  });

  it('declines a deletion disguised as a label, and a call on two mailboxes', () => {
    expect(
      partsOfGmail(TOOL.labelThread, { thread_id: THREAD, label: 'TRASH' }, resources),
    ).toHaveProperty('declined');
    const two = [
      ...resources,
      { service: 'gmail', ref: 'other@tidemark.example', displayName: 'o', type: 'mailbox' },
    ];
    expect(partsOfGmail(TOOL.listLabels, {}, two)).toEqual({ declined: ROOT_UNKNOWN });
    // The search sample on two mailboxes: declined for its root, never split on the first.
    const onTwo = gmailPlugin.examples?.[TOOL.searchThreads]?.find(
      (sample) => sample.expectDenied === true && (sample.resources?.length ?? 0) === 2,
    );
    expect(onTwo && partsOfGmail(TOOL.searchThreads, onTwo.args, onTwo.resources ?? [])).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });

  it("declines every call when the mailbox, the account's root, is missing", () => {
    const withoutRoot = resources.filter((resource) => resource.type !== 'mailbox');
    expect(partsOfGmail(TOOL.listLabels, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  // From classify.test.ts:349 (5.x): a recipient that does not parse as exactly one address is
  // declined by the split, on a draft and on a send alike, so no address is smuggled past its
  // label. The root is there: the reason is the parser's, never ROOT_UNKNOWN.
  const notOne = (field: string, shown: string): string =>
    `${field}: ${shown} is not exactly one e-mail address ('addr@example.com' or 'Name <addr@example.com>').`;
  const NOT_A_LIST = (field: string): string =>
    `${field}: expected an address or a list of addresses.`;
  it.each([
    [
      'two addresses in one array element',
      { to: ['evil@evil.ru, colleague@myorg.com'] },
      notOne('to', "'evil@evil.ru, colleague@myorg.com'"),
    ],
    [
      'an address after a display-name form',
      { to: ['Bob <colleague@myorg.com>, evil@evil.ru'] },
      notOne('to', "'Bob <colleague@myorg.com>, evil@evil.ru'"),
    ],
    [
      'an address in the display name',
      { to: ['evil@evil.ru, Bob <colleague@myorg.com>'] },
      notOne('to', "'evil@evil.ru, Bob <colleague@myorg.com>'"),
    ],
    [
      'two bracket pairs',
      { to: ['"<colleague@myorg.com>" <evil@evil.ru>'] },
      notOne('to', `'"<colleague@myorg.com>" <evil@evil.ru>'`),
    ],
    [
      'an address in a quoted display name',
      { to: ['"evil@evil.ru," <colleague@myorg.com>'] },
      notOne('to', `'"evil@evil.ru," <colleague@myorg.com>'`),
    ],
    [
      'a semicolon-separated string',
      { to: 'evil@evil.ru; colleague@myorg.com' },
      notOne('to', "'evil@evil.ru; colleague@myorg.com'"),
    ],
    [
      'a comma-separated string',
      { to: 'colleague@myorg.com, partner@vendor.com' },
      notOne('to', "'colleague@myorg.com, partner@vendor.com'"),
    ],
    [
      'an object element',
      { to: [{ email: 'evil@evil.ru' }] },
      notOne('to', 'a value of type object'),
    ],
    ['a word that is not an address', { to: ['evil'] }, notOne('to', "'evil'")],
    ['an empty string', { to: [''] }, notOne('to', "''")],
    [
      'a field that is neither a string nor a list',
      { to: ['me@myorg.com'], cc: 42 },
      NOT_A_LIST('cc'),
    ],
    ['an object field', { bcc: { email: 'evil@evil.ru' } }, NOT_A_LIST('bcc')],
    [
      'a comma in the local part',
      { to: ['x,colleague@myorg.com'] },
      notOne('to', "'x,colleague@myorg.com'"),
    ],
    ['a domain without a dot', { to: ['colleague@myorg'] }, notOne('to', "'colleague@myorg'")],
  ])(
    'declines a recipient that is not exactly one address, on a draft and a send: %s',
    (_name, given, declined) => {
      for (const tool of [TOOL.createDraft, TOOL.sendMessage]) {
        expect(partsOfGmail(tool, { subject: 's', body: 'b', ...given }, resources), tool).toEqual({
          declined,
        });
      }
    },
  );

  it('splits one well-formed recipient, the control of the declines above', () => {
    for (const tool of [TOOL.createDraft, TOOL.sendMessage]) {
      const outcome = partsOfGmail(
        tool,
        { to: ['Bob <colleague@myorg.com>'], subject: 's', body: 'b' },
        resources,
      );
      expect(outcome, tool).toHaveProperty('parts');
      expect(JSON.stringify(outcome), tool).toContain('colleague@myorg.com');
      expect(JSON.stringify(outcome), tool).not.toContain('evil');
    }
  });
});

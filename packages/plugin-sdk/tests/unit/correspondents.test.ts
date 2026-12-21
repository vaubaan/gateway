/**
 * Correspondents and the zone conversion (lot 7): the helper every mail, calendar and sending
 * plugin uses for the people its calls name, and the one format of `porting/zone-labels.yaml`.
 */
import { describe, expect, it } from 'vitest';

import {
  correspondentAddress,
  correspondentParts,
  correspondentType,
  pairedActionsOf,
  parsePortingTable,
  parseZoneLabels,
  portingTableIssues,
  resourceTypeIssues,
  zoneLabelsIssues,
  type PluginDemo,
  type ServicePlugin,
} from '../../src/index.ts';
import { pairingIssues } from '../../src/testing/index.ts';

describe('correspondents', () => {
  it('reads an address from a bare value, a display name or a mailto link, lowercase', () => {
    expect(correspondentAddress(' Ada@Acme.Example ')).toBe('ada@acme.example');
    expect(correspondentAddress('Ada Lovelace <ada@acme.example>')).toBe('ada@acme.example');
    expect(correspondentAddress('mailto:bob@x.example')).toBe('bob@x.example');
  });

  it('refuses what is no address', () => {
    for (const value of ['', 'ada', 'ada@', '@acme.example', 'ada@acme', 'a b@acme.example', 3]) {
      expect(correspondentAddress(value)).toBeNull();
    }
  });

  it('gives a named type under its parent, its name an address and its domain a rule field', () => {
    const type = correspondentType({ parent: 'mailbox' });
    expect(type).toMatchObject({ id: 'correspondent', parent: 'mailbox', finding: 'named' });
    expect(type.fields).toEqual([{ name: 'domain', word: 'domain' }]);
    expect(type.defaultRules).toBeUndefined();
    const root = { id: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } };
    expect(resourceTypeIssues([root, type])).toEqual([]);
    expect(correspondentType({ parent: 'calendar', id: 'attendee' }).id).toBe('attendee');
  });

  it('marks its type a correspondent one, at most one under a parent and never the root', () => {
    const root = { id: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } };
    const type = correspondentType({ parent: 'mailbox' });
    expect(type.correspondent).toBe(true);
    const attendee = correspondentType({ parent: 'mailbox', id: 'attendee' });
    expect(resourceTypeIssues([root, type, attendee])).toContain(
      "resourceTypes: at most one correspondent type under 'mailbox', found 2",
    );
    // Outlook's shape: the people of the mailbox, the attendees of each calendar.
    const calendar = {
      id: 'calendar',
      word: { one: 'calendar', other: 'calendars' },
      parent: 'mailbox',
    };
    const guests = correspondentType({ parent: 'calendar', id: 'attendee', underParent: true });
    expect(resourceTypeIssues([root, type, calendar, guests])).toEqual([]);
    expect(resourceTypeIssues([{ ...root, correspondent: true }, type]).join('\n')).toContain(
      'the root is the account itself, never a correspondent',
    );
    expect(resourceTypeIssues([root, { ...type, correspondent: 'yes' }]).join('\n')).toContain(
      '.correspondent: true, set by correspondentType',
    );
  });

  it('gives one part per distinct address, each with its domain', () => {
    const outcome = correspondentParts('recipient', 'brevo.send-to', [
      'Ada <ada@acme.example>',
      'ADA@acme.example',
      'bob@partner.example',
    ]);
    expect(outcome).toEqual({
      parts: [
        {
          type: 'recipient',
          resource: 'ada@acme.example',
          action: 'brevo.send-to',
          fields: { domain: 'acme.example' },
        },
        {
          type: 'recipient',
          resource: 'bob@partner.example',
          action: 'brevo.send-to',
          fields: { domain: 'partner.example' },
        },
      ],
    });
  });

  it('qualifies each address by its parent for a type made under its parent', () => {
    const type = correspondentType({
      parent: 'sending-domain',
      id: 'recipient',
      underParent: true,
    });
    expect(type.refUnderParent).toBe(true);
    expect(
      correspondentParts('recipient', 'brevo.send-to', ['ada@acme.example'], 'mail.shop.example'),
    ).toEqual({
      parts: [
        {
          type: 'recipient',
          resource: 'mail.shop.example:ada@acme.example',
          action: 'brevo.send-to',
          fields: { domain: 'acme.example' },
        },
      ],
    });
  });

  it('declines a call one of whose people is no address', () => {
    expect(correspondentParts('recipient', 'brevo.send-to', ['ada@acme.example', 'all'])).toEqual({
      declined: 'not an email address: all',
    });
  });
});

const ZONES = `service: mail
labels:
  - label: internal
    type: correspondent
    source: metadata
    key: internal_domains
    action: mail.send-to
    field: domain
    former_ids: [mail.send-to-zone-internal]
  - label: allowlist
    type: correspondent
    source: setting
    key: allowlist
    action: mail.send-to
    field: name
    former_ids: [mail.send-to-zone-allowlist]
`;

const DECLARATION = {
  service: 'mail',
  resourceTypes: [
    { id: 'mailbox' },
    { id: 'correspondent', parent: 'mailbox', finding: 'named', fields: [{ name: 'domain' }] },
  ],
  actions: [
    { id: 'mail.send-to', type: 'correspondent' },
    { id: 'mail.send-from', type: 'mailbox' },
  ],
  table: {
    service: 'mail',
    formerIds: {
      'mail.send-to-zone-internal': 'mail.send-from',
      'mail.send-to-zone-allowlist': 'tombe',
      'mail.send-to-zone-external': 'tombe',
    },
  },
  formerRiskIds: [
    'mail.send-to-zone-internal',
    'mail.send-to-zone-allowlist',
    'mail.send-to-zone-external',
  ],
};

describe('the zone conversion', () => {
  it('reads labels, their lists, their action and their former ids', () => {
    const zones = parseZoneLabels(ZONES);
    expect(zones.labels.map((z) => [z.label, z.source, z.key, z.action, z.field])).toEqual([
      ['internal', 'metadata', 'internal_domains', 'mail.send-to', 'domain'],
      ['allowlist', 'setting', 'allowlist', 'mail.send-to', 'name'],
    ]);
    expect(zoneLabelsIssues(zones, DECLARATION)).toEqual([]);
  });

  it('lets two lists fill one label: their rules add up', () => {
    const twice = parseZoneLabels(
      `${ZONES}  - label: allowlist
    type: correspondent
    source: metadata
    key: allowlist_domains
    action: mail.send-to
    field: domain
    former_ids: [mail.send-to-zone-allowlist]
`,
    );
    expect(twice.labels.filter((z) => z.label === 'allowlist')).toHaveLength(2);
    expect(zoneLabelsIssues(twice, DECLARATION)).toEqual([]);
  });

  it('names its labels in the grammar of a user label', () => {
    const issues = zoneLabelsIssues(
      parseZoneLabels(ZONES.replace('label: internal', 'label: Internal')),
      DECLARATION,
    );
    expect(issues).toEqual([
      "label 'Internal': a label's name (lowercase, at most 40 characters): 'internal'",
    ]);
  });

  it('refuses a shape it cannot read', () => {
    expect(() => parseZoneLabels('service: mail')).toThrow('{ service, labels }');
    expect(() => parseZoneLabels(ZONES.replace('source: setting', 'source: env'))).toThrow(
      'labels[1].source',
    );
    expect(() => parseZoneLabels(ZONES.replace('    action: mail.send-to\n', ''))).toThrow(
      'labels[0].action',
    );
  });

  it('finds an action of another type, a field rules cannot read, a former id unknown or kept on the wrong type', () => {
    const zones = parseZoneLabels(
      ZONES.replace('field: domain', 'field: country')
        .replace('action: mail.send-to\n    field: name', 'action: mail.send-from\n    field: name')
        .replace('[mail.send-to-zone-allowlist]', '[mail.unknown]'),
    );
    const issues = zoneLabelsIssues(zones, {
      ...DECLARATION,
      table: {
        ...DECLARATION.table,
        formerIds: { ...DECLARATION.table.formerIds, 'mail.send-to-zone-internal': 'mail.send-to' },
      },
    });
    expect(issues).toEqual([
      "label 'internal': 'country' is no rule field of 'correspondent'",
      "label 'internal': 'mail.send-to-zone-internal' → 'mail.send-to' in the porting table, an action of 'correspondent': on the label that held it, only tombe or an action of 'mailbox'",
      "label 'allowlist': 'mail.send-from' is an action of 'mailbox', not 'correspondent'",
      "label 'allowlist': 'mail.unknown' was no risk of the SDK 5 catalog",
      "label 'allowlist': 'mail.unknown' is not in the porting table: give what it becomes on the label that held it",
    ]);
    const listed = zoneLabelsIssues(parseZoneLabels(ZONES), {
      ...DECLARATION,
      resourceTypes: [
        { id: 'mailbox' },
        { id: 'correspondent', parent: 'mailbox', fields: [{ name: 'domain' }] },
      ],
    });
    expect(listed).toContain("label 'internal': 'correspondent' is not named by calls");
    const perParent = zoneLabelsIssues(parseZoneLabels(ZONES), {
      ...DECLARATION,
      resourceTypes: [
        { id: 'account' },
        { id: 'mailbox', parent: 'account' },
        { id: 'correspondent', parent: 'mailbox', finding: 'named', fields: [{ name: 'domain' }] },
      ],
    });
    expect(perParent).toContain(
      "label 'internal': the lists are on each 'mailbox', so 'correspondent' must be qualified under it (refUnderParent)",
    );
  });
});

describe('the paired actions of a porting table', () => {
  const ACTIONS = [
    { id: 'mail.send-to', type: 'correspondent' },
    { id: 'mail.send-from', type: 'mailbox' },
    { id: 'mail.campaign-from', type: 'mailbox' },
    { id: 'mail.campaign-send', type: 'list' },
  ];
  const TABLE = `service: mail
former_ids:
  mail.send-zone-internal: mail.send-from
  mail.send-zone-external: mail.send-from
most_permissive:
  mail.send-from: [mail.send-to]
grant_with:
  mail.campaign-from: [mail.campaign-send]
`;

  it('reads most_permissive and grant_with, and pairs their actions', () => {
    const table = parsePortingTable(TABLE);
    expect(table.mostPermissive).toEqual({ 'mail.send-from': ['mail.send-to'] });
    expect(pairedActionsOf(table)).toEqual({
      'mail.send-from': ['mail.send-to'],
      'mail.campaign-from': ['mail.campaign-send'],
    });
    expect(portingTableIssues(table, ACTIONS, 'mail')).toEqual([]);
  });

  it('keeps most_permissive for an action old ids reach, grant_with for one none reaches', () => {
    const table = parsePortingTable(
      TABLE.replace('mail.send-from: [mail.send-to]', 'mail.campaign-send: [mail.send-to]').replace(
        'mail.campaign-from: [mail.campaign-send]',
        'mail.send-from: [mail.nothing]',
      ),
    );
    expect(portingTableIssues(table, ACTIONS, 'mail')).toEqual([
      "most_permissive: no old id reaches 'mail.campaign-send': nothing merges on it",
      "grant_with.mail.send-from: 'mail.nothing' is no action",
      "grant_with: an old id reaches 'mail.send-from': grant_with is for new actions only",
    ]);
  });

  it('fails a call that reaches a paired action without its partner', () => {
    const table = parsePortingTable(TABLE);
    const plugin = {
      id: 'mail',
      examples: {
        mail__send: [{ args: { to: ['ada@acme.example'] } }],
        mail__campaign: [{ args: { list: 'news' } }],
      },
      parts(tool: string, args: Record<string, unknown>) {
        if (tool === 'mail__send') {
          const to = args.to as string[];
          return {
            parts: [
              { type: 'mailbox', resource: 'account', action: 'mail.send-from' },
              ...to.map((a) => ({ type: 'correspondent', resource: a, action: 'mail.send-to' })),
            ],
          };
        }
        return { parts: [{ type: 'mailbox', resource: 'account', action: 'mail.campaign-from' }] };
      },
    } as unknown as ServicePlugin;
    const demo = {
      resources: [],
      useCases: [
        {
          id: 'empty-send',
          title: 'Send to nobody',
          calls: [{ tool: 'mail__send', args: { to: [] } }],
        },
      ],
    } as unknown as PluginDemo;
    expect(pairingIssues(plugin, table, demo)).toEqual([
      'examples.mail__campaign[0]: reaches mail.campaign-from without a part of mail.campaign-send',
      'use case empty-send, call 0 (mail__send): reaches mail.send-from without a part of mail.send-to',
    ]);
    expect(pairingIssues(plugin, table)).toEqual([
      'the table pairs actions: pass the demo to check its use cases',
    ]);
  });
});

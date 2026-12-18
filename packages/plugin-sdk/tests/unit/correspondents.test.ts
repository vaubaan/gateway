/**
 * Correspondents and the zone conversion (lot 7): the helper every mail, calendar and sending
 * plugin uses for the people its calls name, and the one format of `porting/zone-labels.yaml`.
 */
import { describe, expect, it } from 'vitest';

import {
  correspondentAddress,
  correspondentParts,
  correspondentType,
  parseZoneLabels,
  resourceTypeIssues,
  zoneLabelsIssues,
} from '../../src/index.ts';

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

  it('declines a call one of whose people is no address', () => {
    expect(correspondentParts('recipient', 'brevo.send-to', ['ada@acme.example', 'all'])).toEqual({
      declined: 'not an email address: all',
    });
  });
});

const ZONES = `service: mail
labels:
  - label: Internal
    type: correspondent
    source: metadata
    key: internal_domains
    field: domain
    former_ids: [mail.send-to-zone-internal]
  - label: Allowlist
    type: correspondent
    source: setting
    key: allowlist
    field: name
    former_ids: [mail.send-to-zone-allowlist]
`;

const DECLARATION = {
  service: 'mail',
  resourceTypes: [
    { id: 'mailbox' },
    { id: 'correspondent', finding: 'named', fields: [{ name: 'domain' }] },
  ],
  actions: [
    { id: 'mail.send-to', type: 'correspondent' },
    { id: 'mail.send', type: 'mailbox' },
  ],
  table: {
    service: 'mail',
    formerIds: {
      'mail.send-to-zone-internal': 'mail.send-to',
      'mail.send-to-zone-allowlist': 'mail.send-to',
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
  it('reads labels, their lists and their former ids', () => {
    const zones = parseZoneLabels(ZONES);
    expect(zones.labels.map((z) => [z.label, z.source, z.key, z.field])).toEqual([
      ['Internal', 'metadata', 'internal_domains', 'domain'],
      ['Allowlist', 'setting', 'allowlist', 'name'],
    ]);
    expect(zoneLabelsIssues(zones, DECLARATION)).toEqual([]);
  });

  it('refuses a shape it cannot read', () => {
    expect(() => parseZoneLabels('service: mail')).toThrow('{ service, labels }');
    expect(() => parseZoneLabels(ZONES.replace('source: setting', 'source: env'))).toThrow(
      'labels[1].source',
    );
  });

  it('finds a type not named by calls, a field rules cannot read, a former id that tombe or lands elsewhere', () => {
    const zones = parseZoneLabels(
      ZONES.replace('field: domain', 'field: country').replace(
        '[mail.send-to-zone-allowlist]',
        '[mail.send-to-zone-external, mail.send, mail.unknown]',
      ),
    );
    const issues = zoneLabelsIssues(zones, {
      ...DECLARATION,
      table: { ...DECLARATION.table, formerIds: { ...DECLARATION.table.formerIds } },
    });
    expect(issues).toEqual([
      "label 'Internal': 'country' is no rule field of 'correspondent'",
      "label 'Allowlist': 'mail.send-to-zone-external' « tombe » in the porting table: its rights would have nowhere to go",
      "label 'Allowlist': 'mail.send' was no risk of the SDK 5 catalog",
      "label 'Allowlist': 'mail.send' lands on 'mail.send', an action of 'mailbox', not 'correspondent'",
      "label 'Allowlist': 'mail.unknown' was no risk of the SDK 5 catalog",
      "label 'Allowlist': 'mail.unknown' lands on no action ('mail.unknown')",
    ]);
    const listed = zoneLabelsIssues(parseZoneLabels(ZONES), {
      ...DECLARATION,
      resourceTypes: [{ id: 'mailbox' }, { id: 'correspondent', fields: [{ name: 'domain' }] }],
    });
    expect(listed).toContain("label 'Internal': 'correspondent' is not named by calls");
  });
});

/**
 * Correspondents (lot 7): the helper every mail, calendar and sending plugin uses for the people
 * its calls name.
 */
import { describe, expect, it } from 'vitest';

import {
  correspondentAddress,
  correspondentParts,
  correspondentType,
  resourceTypeIssues,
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

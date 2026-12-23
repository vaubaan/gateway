/**
 * The refusals of the `outlook` split, branch by branch: the mailbox of the mission, the
 * calendar an event call names, the closed search grammar, recipients, times and ranges, and
 * the argument surface. `parts` and `execute` read a call with the same `readOutlookCall`
 * (`src/call.ts`), so what is declined here is never sent. Who a mail is from or to, and who
 * an event invites, is priced by the user's rules on each person (`sdk6.test.ts`).
 */
import { describe, expect, test } from 'vitest';

import { ROOT_UNKNOWN, type Part, type Resource } from '@vaubaan/plugin-sdk';

import { CALENDAR_MISSING, MAILBOX_MISSING } from '../../src/mission-resources.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { SERVICE_ID, TOOL } from '../../src/identity.ts';
import { partsOfOutlook } from '../../src/index.ts';
import { ACCOUNT, CALENDAR, EVENT, FOLDER, MAILBOX, MESSAGE, mailbox } from './fixtures.ts';

const at = { start: '2026-11-05T10:00:00Z', end: '2026-11-05T11:00:00Z' };
const range = { start: '2026-11-05T08:00:00Z', end: '2026-11-05T18:00:00Z' };
/** A root discovered before it carried what a call resolves from it. */
const bareRoot: Resource = { ...EXAMPLE_ACCOUNT, metadata: {} };
// The root as discovery writes it: the account's address, its default calendar (option b).
const root: Resource = {
  ...EXAMPLE_ACCOUNT,
  metadata: { account_email: ACCOUNT, default_calendar: 'AAMkDefaultCal' },
};

function parts(
  tool: string,
  args: Record<string, unknown>,
  resources: Resource[] = [root, mailbox],
): readonly Part[] {
  const out = partsOfOutlook(tool, args, resources);
  if ('declined' in out) throw new Error(`declined: ${out.declined}`);
  return out.parts;
}

function denied(
  tool: string,
  args: Record<string, unknown>,
  resources: Resource[] = [root, mailbox],
): string {
  const out = partsOfOutlook(tool, args, resources);
  if (!('declined' in out)) throw new Error(`expected a refusal, got ${JSON.stringify(out)}`);
  return out.declined;
}

/** The resources the parts of a call act on, each once. */
const resourcesOf = (list: readonly Part[]) => [...new Set(list.map((p) => p.resource))];

describe('the mailbox', () => {
  test("omitted, the one the root's address names (from the root, never the list); named by ref or by address", () => {
    expect(resourcesOf(parts(TOOL.describeZones, {}))).toEqual([MAILBOX]);
    expect(resourcesOf(parts(TOOL.describeZones, { mailbox: MAILBOX }))).toEqual([MAILBOX]);
    expect(resourcesOf(parts(TOOL.describeZones, { mailbox: 'Alice@Contoso.example' }))).toEqual([
      MAILBOX,
    ]);
  });

  test('a root without its address, another mailbox or a malformed one is refused, never substituted', () => {
    // A root discovered before it carried the address: argument missing, never "the only one".
    expect(denied(TOOL.describeZones, {}, [bareRoot, mailbox])).toBe(MAILBOX_MISSING);
    // No root at all: the tree is not the plugin's.
    expect(denied(TOOL.describeZones, {}, [mailbox])).toBe(ROOT_UNKNOWN);
    const other: Resource = { ...mailbox, ref: 'bob~contoso.example' };
    expect(resourcesOf(parts(TOOL.listFolders, {}, [root, mailbox, other]))).toEqual([MAILBOX]);
    expect(
      resourcesOf(
        parts(TOOL.listFolders, { mailbox: 'bob@contoso.example' }, [root, mailbox, other]),
      ),
    ).toEqual(['bob~contoso.example']);
    expect(denied(TOOL.listFolders, { mailbox: 'bob@contoso.example' })).toMatch(
      /'bob@contoso.example' is not a known mailbox/,
    );
    expect(denied(TOOL.listFolders, { mailbox: 'a@b@c.example' })).toMatch(/exactly one address/);
    expect(denied(TOOL.listFolders, { mailbox: 7 })).toMatch(/expected a string/);
    const google: Resource = { ...mailbox, service: 'gmail' };
    expect(denied(TOOL.listFolders, { mailbox: MAILBOX }, [root, google])).toMatch(
      /is not a known mailbox/,
    );
  });
});

describe('drafts, sends and organisation', () => {
  test('a reply draft: at least one To, a Graph id', () => {
    expect(denied(TOOL.createReplyDraft, { message_id: MESSAGE, body: 'ok', to: [] })).toMatch(
      /at least one/,
    );
    expect(
      denied(TOOL.createReplyDraft, { message_id: '../x', body: 'ok', to: [ACCOUNT] }),
    ).toMatch(/Graph id/);
  });

  test('a send needs a recipient, at most 100, each exactly one address', () => {
    expect(denied(TOOL.sendMessage, { subject: 's', body: 'b' })).toMatch(/at least one recipient/);
    const many = Array.from({ length: 101 }, (_, i) => `p${i}@contoso.example`);
    expect(denied(TOOL.sendMessage, { to: many, subject: 's', body: 'b' })).toMatch(/at most 100/);
    for (const bad of [
      'bob',
      'Bob <bob@contoso.example>',
      'a@b.example,c@d.example',
      'a..b@c.example',
    ]) {
      expect(denied(TOOL.sendMessage, { to: [bad], subject: 's', body: 'b' }), bad).toMatch(
        /not exactly one e-mail address/,
      );
    }
    expect(
      denied(TOOL.sendMessage, { to: 'bob@contoso.example', subject: 's', body: 'b' }),
    ).toMatch(/to: expected array/);
  });

  test('moves, updates and folders', () => {
    for (const folder of [
      'deleteditems',
      'DeletedItems',
      'junkemail',
      'recoverableitemsdeletions',
      'outbox',
    ]) {
      expect(denied(TOOL.moveMessage, { message_id: MESSAGE, folder }), folder).toMatch(
        /not offered/,
      );
    }
    expect(denied(TOOL.updateMessage, { message_id: MESSAGE })).toMatch(
      /give is_read, flag or categories/,
    );
    expect(denied(TOOL.updateMessage, { message_id: MESSAGE, flag: 'urgent' })).toMatch(
      /expected one of/,
    );
    expect(denied(TOOL.updateMessage, { message_id: MESSAGE, categories: ['a\nb'] })).toMatch(
      /categories\[0\]/,
    );
    expect(resourcesOf(parts(TOOL.createFolder, { name: 'Clients', parent: FOLDER }))).toEqual([
      MAILBOX,
    ]);
    expect(denied(TOOL.createFolder, { name: '  ' })).toMatch(/name/);
    expect(denied(TOOL.createFolder, { name: 'x', parent: 'a/b' })).toMatch(
      /well-known folder name/,
    );
  });
});

describe('the search grammar is closed', () => {
  test.each([
    'from:a@x.example OR from:b@x.example',
    '-from:a@x.example',
    '"quoted phrase"',
    '(budget)',
    'label:legal',
    'is:read',
    'has:link',
    'budget*',
    'NOT budget',
    'subject:a"b',
    'after:2026-13-01',
    'from:bob',
  ])('%j is refused', (query) => {
    expect(denied(TOOL.searchMessages, { query })).toMatch(/query:/);
  });
});

describe('calendar', () => {
  // The default calendar as discovery lists it, with what it carries of the account: a call
  // naming `default` names its id.
  const account = { account_email: ACCOUNT, internal_domains: ['contoso.example'] };
  const defaultCalendar: Resource = {
    service: SERVICE_ID,
    ref: 'AAMkDefaultCal',
    displayName: 'Calendar',
    level: 'calendar',
    metadata: { ...account, default: true },
  };
  const team: Resource = {
    ...defaultCalendar,
    ref: CALENDAR,
    displayName: 'Team',
    metadata: { ...account, default: false },
  };
  const withCalendar = [root, mailbox, defaultCalendar, team];
  const deniedOnCal = (tool: string, args: Record<string, unknown>) =>
    denied(tool, args, withCalendar);

  test('edge 5: "default" names the default calendar; a calendar the mission does not hold is refused', () => {
    expect(
      resourcesOf(
        parts(TOOL.createEvent, { calendar: 'default', subject: 'x', ...at }, withCalendar),
      ),
    ).toEqual(['AAMkDefaultCal']);
    // The default not among the resources: refused, without saying which calendar it is.
    const other: Resource = { ...defaultCalendar, ref: 'AAMkOtherCal', metadata: {} };
    const refusal = denied(TOOL.createEvent, { calendar: 'default', subject: 'x', ...at }, [
      root,
      mailbox,
      other,
    ]);
    expect(refusal).toMatch(/'default' is not a known calendar/);
    expect(refusal).not.toMatch(/AAMk/);
    // A root discovered before it carried its default calendar: 'default' names nothing.
    expect(
      denied(TOOL.createEvent, { calendar: 'default', subject: 'x', ...at }, [
        bareRoot,
        defaultCalendar,
      ]),
    ).toMatch(/'default' is not a known calendar/);
    // A calendar named by id is that calendar, whatever the default.
    expect(
      resourcesOf(
        parts(TOOL.createEvent, { subject: 'x', ...at, calendar: 'AAMkOtherCal' }, [
          root,
          mailbox,
          other,
        ]),
      ),
    ).toEqual(['AAMkOtherCal']);
    // An id that is no calendar of the mission names nothing it holds: refused.
    expect(deniedOnCal(TOOL.getEvent, { event_id: EVENT, calendar: 'AAMkElsewhere' })).toMatch(
      /'AAMkElsewhere' is not a known calendar/,
    );
  });

  test('an event call names its calendar: never the default one by default', () => {
    for (const [tool, args] of [
      [TOOL.listEvents, range],
      [TOOL.searchEvents, { text: 'review' }],
      [TOOL.getEvent, { event_id: EVENT }],
      [TOOL.createEvent, { subject: 'x', ...at }],
      [TOOL.updateEvent, { event_id: EVENT, subject: 'Moved' }],
      [TOOL.deleteEvent, { event_id: EVENT }],
      [TOOL.respondToEvent, { event_id: EVENT, response: 'accept' }],
    ] as const) {
      expect(deniedOnCal(tool, args), tool).toBe(CALENDAR_MISSING);
    }
    // The root's own calendar tools need no calendar and no mailbox.
    expect(resourcesOf(parts(TOOL.listCalendars, {}, [root]))).toEqual([root.ref]);
    expect(
      resourcesOf(parts(TOOL.suggestTime, { attendees: ['zoe@else.example'], ...range }, [root])),
    ).toEqual([root.ref]);
  });

  test('a calendar-only mission reaches its calendars; a mail tool still needs the mailbox', () => {
    expect(
      resourcesOf(
        parts(
          TOOL.createEvent,
          { calendar: 'default', subject: 'x', ...at, attendees: [ACCOUNT, 'bob@contoso.example'] },
          [root, defaultCalendar],
        ),
      ),
    ).toEqual(['AAMkDefaultCal', 'AAMkDefaultCal:bob@contoso.example']);
    expect(denied(TOOL.listFolders, {}, [root, defaultCalendar])).toBe(MAILBOX_MISSING);
  });

  test('times: instants with an offset, or local date-times with time_zone', () => {
    expect(
      resourcesOf(
        parts(
          TOOL.createEvent,
          {
            calendar: 'default',
            subject: 'x',
            start: '2026-11-05T10:00',
            end: '2026-11-05T11:00',
            time_zone: 'Europe/Paris',
          },
          withCalendar,
        ),
      ),
    ).toEqual(['AAMkDefaultCal']);
    expect(
      deniedOnCal(TOOL.createEvent, {
        calendar: 'default',
        subject: 'x',
        start: '2026-11-05T10:00',
        end: '2026-11-05T11:00',
      }),
    ).toMatch(/RFC 3339/);
    expect(
      deniedOnCal(TOOL.createEvent, {
        calendar: 'default',
        subject: 'x',
        ...at,
        time_zone: 'Europe/Paris',
      }),
    ).toMatch(/local date-times/);
    expect(
      deniedOnCal(TOOL.createEvent, {
        calendar: 'default',
        subject: 'x',
        start: at.end,
        end: at.start,
      }),
    ).toMatch(/after start/);
    expect(
      deniedOnCal(TOOL.createEvent, { calendar: 'default', subject: 'x', start: at.start }),
    ).toMatch(/end: required/);
    expect(
      deniedOnCal(TOOL.updateEvent, { calendar: 'default', event_id: EVENT, start: at.start }),
    ).toMatch(/both or neither/);
    expect(
      deniedOnCal(TOOL.updateEvent, { calendar: 'default', event_id: EVENT, time_zone: 'UTC' }),
    ).toMatch(/time_zone/);
    expect(deniedOnCal(TOOL.updateEvent, { calendar: 'default', event_id: EVENT })).toMatch(
      /nothing to change/,
    );
    expect(
      deniedOnCal(TOOL.createEvent, {
        calendar: 'default',
        subject: 'x',
        start: '2026-11-05T25:00',
        end: '2026-11-05T26:00',
        time_zone: 'UTC',
      }),
    ).toMatch(/local date-times/);
    expect(
      deniedOnCal(TOOL.createEvent, {
        calendar: 'default',
        subject: 'x',
        ...at,
        time_zone: 'Paris; drop',
      }),
    ).toMatch(/time_zone/);
  });

  test('ranges and bounds', () => {
    expect(deniedOnCal(TOOL.listEvents, { calendar: 'default' })).toMatch(/start: required/);
    expect(
      deniedOnCal(TOOL.listEvents, { calendar: 'default', start: 'today', end: 'tomorrow' }),
    ).toMatch(/RFC 3339/);
    expect(
      deniedOnCal(TOOL.listEvents, { calendar: 'default', start: range.end, end: range.start }),
    ).toMatch(/after start/);
    expect(deniedOnCal(TOOL.listEvents, { calendar: 'default', ...range, top: 251 })).toMatch(
      /at most 250/,
    );
    expect(
      deniedOnCal(TOOL.searchEvents, { calendar: 'default', text: 'x', start: range.start }),
    ).toMatch(/give both/);
    expect(deniedOnCal(TOOL.searchEvents, { calendar: 'default', text: '' })).toMatch(/text:/);
    expect(deniedOnCal(TOOL.suggestTime, { attendees: [], ...range })).toMatch(/1 to 20/);
    expect(
      resourcesOf(parts(TOOL.suggestTime, { attendees: [ACCOUNT], ...range }, withCalendar)),
    ).toEqual([root.ref]);
    const many = Array.from({ length: 21 }, (_, i) => `p${i}@contoso.example`);
    expect(deniedOnCal(TOOL.suggestTime, { attendees: many, ...range })).toMatch(/1 to 20/);
    expect(
      deniedOnCal(TOOL.suggestTime, { attendees: ['a@b.example'], ...range, duration_minutes: 2 }),
    ).toMatch(/at least 5/);
    expect(
      deniedOnCal(TOOL.respondToEvent, { calendar: 'default', event_id: EVENT, response: 'maybe' }),
    ).toMatch(/expected one of accept/);
  });

  test('a calendar or an event outside its grammar', () => {
    expect(deniedOnCal(TOOL.listEvents, { ...range, calendar: 'a/b' })).toMatch(
      /calendar: expected "default"/,
    );
    expect(deniedOnCal(TOOL.getEvent, { calendar: 'default', event_id: 'x?y' })).toMatch(
      /event_id: expected a Graph id/,
    );
    expect(deniedOnCal(TOOL.getEvent, { calendar: 'default' })).toMatch(/event_id: required/);
  });
});

describe('refusals of the argument surface', () => {
  test('unknown tool, undeclared argument, ill-typed argument', () => {
    expect(denied('outlook__delete_message', {})).toMatch(/unknown tool/);
    expect(denied(TOOL.getMessage, { message_id: MESSAGE, select: 'body' })).toMatch(/select/);
    expect(denied(TOOL.getMessage, { message_id: MESSAGE, $select: 'body' })).toMatch(
      /malformed name/,
    );
    expect(
      denied(TOOL.sendMessage, { to: [ACCOUNT], subject: 's', body: 'b', saveToSentItems: false }),
    ).toMatch(/saveToSentItems/);
    expect(denied(TOOL.searchMessages, { query: 'x', top: 51 })).toMatch(/at most 50/);
    expect(denied(TOOL.searchMessages, { query: 'x', top: '5' })).toMatch(/top: expected integer/);
    expect(denied(TOOL.createDraft, { subject: 'a\nb', body: 'b' })).toMatch(/subject/);
    expect(denied(TOOL.createDraft, { subject: 's' })).toMatch(/body: required/);
  });
});

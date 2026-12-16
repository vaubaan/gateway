/**
 * Mandatory suite of the `outlook` plugin: the SDK kit (definition,
 * macro-actions, no wildcard, catalog coverage, data model, identifier
 * proof), the identity, the catalog path, the credential, the tool surface.
 * No network.
 */
import { describe, expect, test } from 'vitest';

import { catalogPathIssues, toolPrefixFor } from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { CALENDAR_TOOLS, SERVICE_ID, SCOPES, TOOL } from '../../src/identity.ts';
import { outlookCatalog, outlookPlugin } from '../../src/index.ts';
import { READ_FIRST, SAMPLES, context, mission } from './fixtures.ts';

describe('outlook plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none to the fallback', () => {
    const report = assertCatalogCoverage(outlookPlugin);
    const named = outlookCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect([...report.risksTouched].sort()).toEqual([...named].sort());
    expect(report.risksTouched).toHaveLength(27);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every slice and every pattern is a path of the data model', () => {
    assertSlicesOnDataModel(outlookPlugin, SAMPLES, { resources: mission });
    expect(catalogPathIssues(outlookPlugin)).toEqual([]);
  });

  test('every permission its examples touch sits at its group’s level: root, the mailbox or the calendar', () => {
    assertLevelsMatchExamples(outlookPlugin);
  });

  test('hostile identifiers are refused by classify and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(outlookPlugin, SAMPLES, {
      resources: mission,
      context: (fetch, resources) => context(fetch, resources),
      routes: [...READ_FIRST],
    });
    expect(report.toolsChecked).toBe(outlookPlugin.tools.length);
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'attachment_id',
      'calendar',
      'draft_id',
      'event_id',
      'folder',
      'message_id',
      'parent',
      // A closed enum mapped to Graph's action (accept → /accept, tentative → /tentativelyAccept).
      'response',
    ]);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedByClassify);
  });

  test('the tools are the TOOL table, in order', () => {
    expect(toolPrefixFor(SERVICE_ID)).toBe('outlook__');
    expect(outlookPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(outlookPlugin.tools).toHaveLength(23);
  });

  test('nine macro-actions, each at one level; the fallback in none; at Trusting, external sends and invitations ask first', () => {
    const actions = outlookCatalog.catalog.macro_actions ?? [];
    expect(actions.map((a) => [a.id, a.level])).toEqual([
      ['list-calendars', 'root'],
      ['free-busy', 'root'],
      ['read-mail', 'mailbox'],
      ['read-agenda', 'calendar'],
      ['draft', 'mailbox'],
      ['send', 'mailbox'],
      ['tidy', 'mailbox'],
      ['schedule', 'calendar'],
      ['invite', 'calendar'],
    ]);
    expect(actions.flatMap((a) => a.entries.map((e) => e.risk_id))).not.toContain(
      'outlook.uncategorized-write',
    );
    const policy = policyFromMacroActions(outlookPlugin, {
      'list-calendars': 'trusting',
      'free-busy': 'trusting',
      'read-mail': 'trusting',
      'read-agenda': 'trusting',
      draft: 'trusting',
      send: 'trusting',
      tidy: 'trusting',
      schedule: 'trusting',
      invite: 'trusting',
    });
    const gate = (id: string) => policy.find((l) => l.risk_id === id)?.gate;
    expect(gate('outlook.send-to-zone-external')).toBe('approval');
    expect(gate('outlook.invite-external')).toBe('approval');
    expect(gate('outlook.notify-guests')).toBe('approval');
    expect(gate('outlook.draft-write')).toBe('auto');
    expect(gate('outlook.event-create')).toBe('auto');
  });
});

describe('outlook credential — a client of the OAuth broker', () => {
  test('brokered at "microsoft", offline_access and the four delegated Graph permissions', () => {
    expect(outlookPlugin.credential).toMatchObject({
      kind: 'oauth2',
      broker: { provider: 'microsoft' },
      scopes: [
        'openid',
        'email',
        'profile',
        'offline_access',
        SCOPES.userRead,
        SCOPES.mailReadWrite,
        SCOPES.mailSend,
        SCOPES.calendarsReadWrite,
      ],
    });
  });
});

describe('outlook tools — declared in code', () => {
  const props = (name: string) =>
    Object.keys(outlookPlugin.tools.find((t) => t.name === name)?.inputSchema.properties ?? {});

  test('every mail tool takes mailbox, no calendar tool does; every calendar write takes calendar', () => {
    for (const tool of outlookPlugin.tools) {
      if (CALENDAR_TOOLS.has(tool.name))
        expect(props(tool.name), tool.name).not.toContain('mailbox');
      else expect(props(tool.name), tool.name).toContain('mailbox');
    }
    for (const tool of [
      TOOL.createEvent,
      TOOL.updateEvent,
      TOOL.deleteEvent,
      TOOL.respondToEvent,
    ]) {
      expect(props(tool)).toContain('calendar');
    }
  });

  test('every required argument is declared', () => {
    for (const tool of outlookPlugin.tools) {
      for (const name of tool.inputSchema.required ?? []) expect(props(tool.name)).toContain(name);
    }
  });

  test('no tool deletes mail or forwards it', () => {
    const names = outlookPlugin.tools.map((t) => t.name);
    for (const gone of ['delete_message', 'forward', 'reply', 'reply_all']) {
      expect(names).not.toContain(`outlook__${gone}`);
    }
  });
});

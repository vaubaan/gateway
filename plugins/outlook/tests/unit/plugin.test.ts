/**
 * Mandatory suite of the `outlook` plugin: the identifier proof of the SDK kit, the identity,
 * the credential, the tool surface. The split is pinned in `refusals.test.ts` and
 * `sdk6.test.ts`. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { CALENDAR_TOOLS, SERVICE_ID, SCOPES, TOOL } from '../../src/identity.ts';
import { outlookPlugin } from '../../src/index.ts';
import { EXAMPLE_ACCOUNT, EXAMPLE_MAILBOX } from '../../src/examples.ts';
import { READ_FIRST, SAMPLES, context, mission } from './fixtures.ts';

describe('outlook plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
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
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });

  test('the tools are the TOOL table, in order', () => {
    expect(toolPrefixFor(SERVICE_ID)).toBe('outlook__');
    expect(outlookPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(outlookPlugin.tools).toHaveLength(23);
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

describe('outlook excluded tools — refused by name', () => {
  test('each excluded tool is no MCP tool and its split is declined, naming the tool', () => {
    const excluded = Object.keys(outlookPlugin.excludedTools ?? {});
    expect(excluded).toHaveLength(4);
    const offered = new Set(outlookPlugin.tools.map((t) => t.name));
    for (const tool of excluded) {
      expect(offered.has(tool), tool).toBe(false);
      expect(outlookPlugin.parts(tool, {}, [EXAMPLE_ACCOUNT, EXAMPLE_MAILBOX]), tool).toEqual({
        declined: `unknown tool '${tool}'`,
      });
    }
  });
});

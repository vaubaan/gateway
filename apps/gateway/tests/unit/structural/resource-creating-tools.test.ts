/**
 * Structural test (ADR created-resources-join-the-mission): the tools of the
 * shipped plugins whose success creates a resource of the account — the
 * calls after which the execution door runs the account's discovery again,
 * and whose answer the plugin reads (`createdResources`) so the mission that
 * made the call reaches what it created (ADR created-resources-join-the-mission). SDK 6:
 * `creatingTools`, 5.x: `resourceCreatingTools` (`creatingToolsOf`).
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`). The
 * expected table is kept here on purpose: adding or dropping a creating tool
 * changes what the gateway does after a call (a discovery at the service),
 * so it is a reviewed change of this file, not a side effect. `definePlugin`
 * already refuses a name that is not a tool of the plugin; this pins which
 * plugins declare what.
 */
import { creatingToolsOf } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

/** Plugin id → the tools whose success creates something its discovery lists. */
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  fly: ['fly__create_app'],
  github: ['github__create_branch'],
  miro: ['miro__board_create'],
  railway: ['railway__create-project'],
  resend: ['resend__create_domain', 'resend__create_segment'],
  'upstash-redis': ['upstash_redis__create_database'],
};

describe('resource-creating tools of the shipped plugins', () => {
  it('every shipped plugin declares exactly its creating tools, each one of its MCP tools', () => {
    expect(REPOSITORY_PLUGINS.length, 'the image ships no plugin').toBeGreaterThan(0);
    const offenders = REPOSITORY_PLUGINS.flatMap((plugin) => {
      const { id, tools } = plugin;
      const declared = [...creatingToolsOf(plugin)].sort();
      const expected = [...(EXPECTED[id] ?? [])].sort();
      const names = new Set(tools.map((t) => t.name));
      return [
        ...(declared.join() === expected.join()
          ? []
          : [`${id}: declares [${declared.join(', ')}], the table [${expected.join(', ')}]`]),
        ...declared.filter((tool) => !names.has(tool)).map((tool) => `${id}: ${tool} is no tool`),
      ];
    });
    expect(offenders, 'creating tools that differ from the reviewed table').toEqual([]);
  });

  it('every declaring plugin reads what its creating tools created (createdResources)', () => {
    const declaring = REPOSITORY_PLUGINS.filter((plugin) => creatingToolsOf(plugin).length > 0);
    expect(declaring.length, 'no shipped plugin declares a creating tool').toBeGreaterThan(0);
    const offenders = declaring.flatMap((plugin) => {
      // ADR created-resources-join-the-mission: the mission that created it reaches it.
      const read = plugin.createdResources;
      if (typeof read !== 'function') return [`${plugin.id}: no createdResources`];
      // An answer it cannot read gives nothing, for every creating tool.
      const unreadable = [
        { content: [] },
        { content: [{ type: 'text' as const, text: 'created' }] },
      ];
      return creatingToolsOf(plugin).flatMap((tool) =>
        unreadable.flatMap((answer) => {
          const found = read(tool, {}, answer);
          return Array.isArray(found) && found.length === 0
            ? []
            : [
                `${plugin.id}: ${tool} reads ${JSON.stringify(found)} from ${JSON.stringify(answer)}`,
              ];
        }),
      );
    });
    expect(offenders, 'creating tools whose answer is not read, or read from nothing').toEqual([]);
  });

  it('every plugin named in the table is shipped', () => {
    const shipped = new Set(REPOSITORY_PLUGINS.map((plugin) => plugin.id));
    for (const id of Object.keys(EXPECTED)) expect(shipped.has(id), id).toBe(true);
  });
});

/**
 * Hostile identifiers through the `vaubaan` plugin (ADR
 * plugin-identifiers-one-grammar-for-classify-and-execute): what is executed is
 * what was split. The plugin builds no URL — its `execute` is the host's,
 * handed the arguments as they came — so an id names no part and never a
 * request path; the host reads every argument again with its own schemas.
 *
 * The plugin's declared `execute` refuses every call, so the proof runs the
 * plugin as the host composes it: `createVaubaanExecute` over ports that record
 * what they were handed.
 */
import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_ROOT_REF,
  type ExecuteContext,
  type PartsOutcome,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused, demoResources } from '@vaubaan/plugin-sdk/testing';

import vaubaanDemo from '../../src/demo.ts';
import {
  createVaubaanExecute,
  TOOL,
  vaubaanPlugin,
  type VaubaanExecuteContext,
  type VaubaanPorts,
} from '../../src/index.ts';

const CALLER = { missionId: 'mission-caller', userId: 'user-ada' };

/** The plugin's split, as the host calls it, on the demo account (its root the one resource). */
function partsOf(tool: string, args: Record<string, unknown>): PartsOutcome {
  return vaubaanPlugin.parts(tool, args, demoResources(vaubaanPlugin, vaubaanDemo));
}

/** Ports that answer yes and remember the arguments of every act. */
function recordingPorts(seen: unknown[]): VaubaanPorts {
  return Object.fromEntries(
    Object.keys(TOOL).map((act) => [
      act,
      async (_caller: unknown, args: unknown) => {
        seen.push(args);
        return { ok: true, data: {} } as const;
      },
    ]),
  ) as unknown as VaubaanPorts;
}

/** The plugin as the host runs it: the caller added to the SDK's context. */
function asComposedByTheHost(seen: unknown[]): ServicePlugin {
  const execute = createVaubaanExecute(recordingPorts(seen));
  return {
    ...vaubaanPlugin,
    execute: (ctx: ExecuteContext, tool: string, args: Readonly<Record<string, unknown>>) =>
      execute({ ...ctx, caller: CALLER }, tool, args),
  };
}

describe('vaubaan — hostile identifiers', () => {
  it('runs the SDK kit: nothing leaves the process, whatever the identifier', async () => {
    const seen: unknown[] = [];
    const report = await assertIdentifiersRefused(
      asComposedByTheHost(seen),
      vaubaanPlugin.examples,
      {
        context: (fetch, resources) =>
          ({
            fetch,
            resources,
            credential: { kind: 'host', metadata: {} },
          }) as unknown as ExecuteContext,
        pathIdentifiers: {
          none: 'no request at all: the host reads the arguments with its own schemas, in process',
        },
      },
    );
    expect(report.toolsChecked).toBe(vaubaanPlugin.tools.length);
  });

  it.each(['..', '%2e%2e', '../other', 'a/../b'])(
    'a mission id %s is one opaque value for the split, and reaches the host as sent',
    async (hostile) => {
      const outcome = partsOf(TOOL.revokeMission, { mission_id: hostile });
      if ('declined' in outcome) return;
      // One revoke part on the account, never a resource or an action the id would name.
      expect(outcome.parts).toEqual([
        { type: 'account', resource: ACCOUNT_ROOT_REF, action: 'vaubaan.mission-revoke' },
      ]);
      const seen: unknown[] = [];
      await createVaubaanExecute(recordingPorts(seen))(
        { caller: CALLER } as unknown as VaubaanExecuteContext,
        TOOL.revokeMission,
        { mission_id: hostile },
      );
      expect(seen).toEqual([{ mission_id: hostile }]);
    },
  );
});

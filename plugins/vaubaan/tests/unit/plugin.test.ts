/**
 * Mandatory test suite of the `vaubaan` plugin: the SDK kit, the host credential, the split
 * of each tool and of the account import, and the two `execute`s — the declared one, which refuses every call, and the
 * one the host binds to its ports. No IO.
 *
 * The identifier proof of the kit (`assertIdentifiersRefused`) is not run: its
 * `execute` is the host's, which never builds a URL, and the host reads every
 * argument again with its own schemas (`apps/gateway/src/server/vaubaan`).
 */
import { describe, expect, test } from 'vitest';

import { ACCOUNT_ROOT_REF, type Resource } from '@vaubaan/plugin-sdk';

import {
  ACCOUNT_CONNECT_ACTION,
  ACCOUNT_CONNECT_RISK,
  ACCOUNT_IMPORT_CALL,
  partsOfAccountImport,
  partsOfVaubaan,
  MALFORMED_SERVICE,
  createVaubaanExecute,
  EXAMPLE_MISSION_ID,
  discoverVaubaanResources,
  executeOutsideTheHost,
  HostOnlyPluginError,
  INTERNAL_ERROR_RESULT,
  MALFORMED_MISSION_ID,
  SERVICE_ID,
  TOOL,
  vaubaanPlugin,
  vaubaanToolActions,
  type VaubaanExecuteContext,
  type VaubaanPorts,
} from '../../src/index.ts';

const RISK = {
  readSetup: `${SERVICE_ID}.read-setup`,
  readMissions: `${SERVICE_ID}.read-missions`,
  issue: `${SERVICE_ID}.mission-issue`,
  rename: `${SERVICE_ID}.mission-rename`,
  edit: `${SERVICE_ID}.mission-edit`,
  rotate: `${SERVICE_ID}.mission-key-rotate`,
  revoke: `${SERVICE_ID}.mission-revoke`,
  pluginRead: `${SERVICE_ID}.plugin-read`,
  pluginUpload: `${SERVICE_ID}.plugin-upload`,
  accountConnect: `${SERVICE_ID}.account-connect`,
} as const;

/** The account, the one resource: the root discovery lists. */
const root: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_ROOT_REF,
  type: 'account',
  displayName: 'Vaubaan',
};

/** The actions of a call's parts, every part on the account. */
function actions(tool: string, args: Record<string, unknown>): string[] {
  const out = partsOfVaubaan(tool, args, [root]);
  if ('declined' in out) throw new Error(out.declined);
  for (const part of out.parts) expect(part).toMatchObject({ type: 'account', resource: root.ref });
  return out.parts.map((part) => part.action);
}

describe('vaubaan plugin — structural kit', () => {
  test('every action is reached by a tool but `account-connect`, which the host alone reaches', () => {
    const reached = new Set(Object.values(vaubaanToolActions).flat());
    expect([...reached].sort()).toEqual(
      Object.values(RISK)
        .filter((id) => id !== RISK.accountConnect)
        .sort(),
    );
    // No tool reaches the connect of an account: the host's import route does (spec §4.1 quater).
    expect(vaubaanPlugin.hostActions).toEqual([RISK.accountConnect]);
  });

  test('the credential is a host account: no field, nothing to verify', () => {
    expect(vaubaanPlugin.credential).toEqual({ kind: 'host' });
  });

  test('no environment anywhere: one type, the account, with no field', () => {
    expect('envOf' in vaubaanPlugin).toBe(false);
    expect(vaubaanPlugin.resourceTypes.map((type) => [type.id, type.fields ?? []])).toEqual([
      ['account', []],
    ]);
  });
});

describe('partsOfVaubaan', () => {
  test('each tool gives the action of its act, on the account', () => {
    expect(actions(TOOL.listMyAccounts, {})).toEqual([RISK.readSetup]);
    expect(actions(TOOL.previewMission, { name: 'x' })).toEqual([RISK.readSetup]);
    expect(actions(TOOL.getCatalog, { service: 'github' })).toEqual([RISK.readSetup]);
    expect(actions(TOOL.listMyMissions, {})).toEqual([RISK.readMissions]);
    expect(actions(TOOL.listMyMissions, { mission_id: EXAMPLE_MISSION_ID })).toEqual([
      RISK.readMissions,
    ]);
    expect(actions(TOOL.issueMission, { name: 'x' })).toEqual([RISK.issue]);
    expect(actions(TOOL.previewMission, { name: 'x', mission_id: EXAMPLE_MISSION_ID })).toEqual([
      RISK.readSetup,
      RISK.readMissions,
    ]);
    expect(actions(TOOL.renameMission, { mission_id: EXAMPLE_MISSION_ID, name: 'y' })).toEqual([
      RISK.rename,
    ]);
    expect(actions(TOOL.editMission, { mission_id: EXAMPLE_MISSION_ID, name: 'x' })).toEqual([
      RISK.edit,
    ]);
    expect(actions(TOOL.rotateMissionToken, { mission_id: EXAMPLE_MISSION_ID })).toEqual([
      RISK.rotate,
    ]);
    expect(actions(TOOL.revokeMission, { mission_id: EXAMPLE_MISSION_ID })).toEqual([RISK.revoke]);
  });

  test('the account import is one part on the account, `account-connect` alone; a malformed service is refused', () => {
    expect(ACCOUNT_CONNECT_RISK).toBe(RISK.accountConnect);
    expect(ACCOUNT_CONNECT_ACTION).toBe(RISK.accountConnect);
    expect(ACCOUNT_IMPORT_CALL).toBe(`${SERVICE_ID}.account-import`);
    expect(ACCOUNT_IMPORT_CALL).not.toContain('__');
    expect(partsOfAccountImport('depot', [root])).toEqual({
      parts: [{ type: 'account', resource: root.ref, action: RISK.accountConnect }],
    });
    expect(partsOfAccountImport('', [root])).toEqual({ declined: MALFORMED_SERVICE });
    expect(partsOfAccountImport(42, [root])).toEqual({ declined: MALFORMED_SERVICE });
  });

  test('refuses an unknown tool, an undeclared argument, a missing mission id', () => {
    expect(partsOfVaubaan(`${SERVICE_ID}__request_permission`, {}, [root])).toEqual({
      declined: `unknown tool '${SERVICE_ID}__request_permission'`,
    });
    expect(
      'declined' in partsOfVaubaan(TOOL.revokeMission, { mission_id: 'm', force: 1 }, [root]),
    ).toBe(true);
    expect(partsOfVaubaan(TOOL.rotateMissionToken, {}, [root])).toEqual({
      declined: MALFORMED_MISSION_ID,
    });
    expect(partsOfVaubaan(TOOL.editMission, { name: 'x' }, [root])).toEqual({
      declined: MALFORMED_MISSION_ID,
    });
  });
});

describe('the two executes', () => {
  const ctx = (missionId = 'mission-caller'): VaubaanExecuteContext =>
    ({
      caller: { missionId, userId: 'user-ada' },
    }) as unknown as VaubaanExecuteContext;

  test('the declared execute refuses every call: only the host runs one', async () => {
    await expect(executeOutsideTheHost()).rejects.toBeInstanceOf(HostOnlyPluginError);
    expect(vaubaanPlugin.execute).toBe(executeOutsideTheHost);
    // A Vaubaan account lists its root alone: the account itself is what a mission reaches.
    expect(await discoverVaubaanResources()).toEqual([
      { service: 'vaubaan', ref: 'account', displayName: 'Your gateway account', type: 'account' },
    ]);
    expect(vaubaanPlugin.discoverResources).toBe(discoverVaubaanResources);
  });

  test('the host-bound execute hands the caller and the arguments to the act of the tool', async () => {
    const seen: unknown[] = [];
    const ports = Object.fromEntries(
      Object.keys(TOOL).map((act) => [
        act,
        async (caller: unknown, args: unknown) => {
          seen.push([act, caller, args]);
          return { ok: true, data: { act } } as const;
        },
      ]),
    ) as unknown as VaubaanPorts;
    const execute = createVaubaanExecute(ports);
    const result = await execute(ctx(), TOOL.revokeMission, { mission_id: 'm1' });
    expect(result.structuredContent).toEqual({ act: 'revokeMission' });
    expect(seen).toEqual([
      ['revokeMission', { missionId: 'mission-caller', userId: 'user-ada' }, { mission_id: 'm1' }],
    ]);
    await expect(execute(ctx(), `${SERVICE_ID}__nope`, {})).rejects.toThrow(/unknown tool/);
  });

  test('a port that throws answers internal-error, with nothing of the cause', async () => {
    const ports = Object.fromEntries(
      Object.keys(TOOL).map((act) => [
        act,
        async () => {
          throw new Error('secret detail');
        },
      ]),
    ) as unknown as VaubaanPorts;
    const result = await createVaubaanExecute(ports)(ctx(), TOOL.listMyMissions, {});
    expect(result).toEqual(INTERNAL_ERROR_RESULT);
    expect(JSON.stringify(result)).not.toContain('secret detail');
  });
});

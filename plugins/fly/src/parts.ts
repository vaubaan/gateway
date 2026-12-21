/**
 * How the `fly` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/fly.md.
 *
 * Pure. A call is first read by `readFlyCall`, the reader `execute` sends from (the app, every
 * identifier, the image against the account's allowed prefixes): what it refuses is declined
 * here with the same sentence. Then the organization's tools (regions, apps, a new app) are
 * one part on the organization, the root, a new app naming itself; every other call is parts
 * on its app, one per thing it does: creating a machine writes a machine, its configuration
 * and its image; replacing a configuration may change the image and the size as well;
 * creating a volume from a snapshot restores it, and with snapshot settings changes them.
 */

import {
  declinedOf,
  type ClassifyAccount,
  type Part,
  type PartsOutcome,
  type Resource,
  ROOT_UNKNOWN,
  rootResourceOf,
} from '@vaubaan/plugin-sdk';

import { isDenial, readFlyCall } from './call.ts';
import { APP_TYPE, ORGANIZATION_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { flyResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readOrg: a('read-org'),
  readApp: a('read-app'),
  readRuntime: a('read-runtime'),
  readSecretNames: a('read-secret-names'),
  readLogs: a('read-logs'),
  appCreate: a('app-create'),
  appDestroy: a('app-destroy'),
  machineCreate: a('machine-create'),
  machineConfigWrite: a('machine-config-write'),
  deploy: a('deploy'),
  scale: a('scale'),
  machinePower: a('machine-power'),
  machineDestroy: a('machine-destroy'),
  machineExec: a('machine-exec'),
  volumeCreate: a('volume-create'),
  volumeRestore: a('volume-restore'),
  volumeExtend: a('volume-extend'),
  volumeBackupSettings: a('volume-backup-settings'),
  volumeSnapshot: a('volume-snapshot'),
  volumeDestroy: a('volume-destroy'),
  secretWrite: a('secret-write'),
  ipWrite: a('ip-write'),
  ipRelease: a('ip-release'),
  certificateWrite: a('certificate-write'),
  certificateRemove: a('certificate-remove'),
} as const;

/** The organization's tools and their action. */
const ORGANIZATION_ACTION: Readonly<Record<string, string>> = {
  [TOOL.listRegions]: ACTION.readOrg,
  [TOOL.listApps]: ACTION.readOrg,
  [TOOL.createApp]: ACTION.appCreate,
};

/** The actions of an app tool, each a part on the app (a volume creation adds its options). */
const APP_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  [TOOL.getApp]: [ACTION.readApp],
  [TOOL.listMachines]: [ACTION.readRuntime],
  [TOOL.getMachine]: [ACTION.readRuntime],
  [TOOL.waitMachine]: [ACTION.readRuntime],
  [TOOL.listMachineEvents]: [ACTION.readRuntime],
  [TOOL.listMachineProcesses]: [ACTION.readRuntime],
  [TOOL.listVolumes]: [ACTION.readRuntime],
  [TOOL.getVolume]: [ACTION.readRuntime],
  [TOOL.listSnapshots]: [ACTION.readRuntime],
  [TOOL.listIps]: [ACTION.readRuntime],
  [TOOL.listCertificates]: [ACTION.readRuntime],
  [TOOL.getCertificate]: [ACTION.readRuntime],
  [TOOL.listSecrets]: [ACTION.readSecretNames],
  [TOOL.getLogs]: [ACTION.readLogs],
  [TOOL.destroyApp]: [ACTION.appDestroy],
  [TOOL.createMachine]: [ACTION.machineCreate, ACTION.machineConfigWrite, ACTION.deploy],
  [TOOL.updateMachine]: [ACTION.machineConfigWrite, ACTION.deploy, ACTION.scale],
  [TOOL.deployImage]: [ACTION.deploy],
  [TOOL.scaleMachine]: [ACTION.scale],
  [TOOL.startMachine]: [ACTION.machinePower],
  [TOOL.stopMachine]: [ACTION.machinePower],
  [TOOL.restartMachine]: [ACTION.machinePower],
  [TOOL.suspendMachine]: [ACTION.machinePower],
  [TOOL.cordonMachine]: [ACTION.machinePower],
  [TOOL.uncordonMachine]: [ACTION.machinePower],
  [TOOL.destroyMachine]: [ACTION.machineDestroy],
  [TOOL.execMachine]: [ACTION.machineExec],
  [TOOL.createVolume]: [ACTION.volumeCreate],
  [TOOL.extendVolume]: [ACTION.volumeExtend],
  [TOOL.updateVolume]: [ACTION.volumeBackupSettings],
  [TOOL.createSnapshot]: [ACTION.volumeSnapshot],
  [TOOL.destroyVolume]: [ACTION.volumeDestroy],
  [TOOL.setSecrets]: [ACTION.secretWrite],
  [TOOL.unsetSecret]: [ACTION.secretWrite],
  [TOOL.allocateIp]: [ACTION.ipWrite],
  [TOOL.releaseIp]: [ACTION.ipRelease],
  [TOOL.requestCertificate]: [ACTION.certificateWrite],
  [TOOL.checkCertificate]: [ACTION.certificateWrite],
  [TOOL.removeCertificate]: [ACTION.certificateRemove],
};

/** `ServicePlugin.parts` of the `fly` plugin. */
export function partsOfFly(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: ClassifyAccount,
): PartsOutcome {
  const call = readFlyCall(tool, args, resources, account);
  if (isDenial(call)) return declinedOf(call);

  const organizationAction = ORGANIZATION_ACTION[tool];
  if (organizationAction !== undefined) {
    const root = rootResourceOf(resources, flyResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    const part: Part = { type: ORGANIZATION_TYPE, resource: root.ref, action: organizationAction };
    return tool === TOOL.createApp && typeof call.values.name === 'string'
      ? { parts: [part], creates: { type: APP_TYPE, parent: root.ref, name: call.values.name } }
      : { parts: [part] };
  }

  const actions = APP_ACTIONS[tool];
  if (actions === undefined || call.app === undefined) {
    return { declined: `unknown tool '${tool}'` };
  }
  const reached = [...actions];
  if (tool === TOOL.createVolume) {
    if (call.values.snapshot_id !== undefined || call.values.source_volume_id !== undefined) {
      reached.push(ACTION.volumeRestore);
    }
    if (
      call.values.auto_backup_enabled !== undefined ||
      call.values.snapshot_retention !== undefined
    ) {
      reached.push(ACTION.volumeBackupSettings);
    }
  }
  const app = call.app.ref;
  return { parts: reached.map((action) => ({ type: APP_TYPE, resource: app, action })) };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const flyToolActions: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(
    Object.entries(ORGANIZATION_ACTION).map(([tool, action]) => [tool, [action]]),
  ),
  ...APP_ACTIONS,
  [TOOL.createVolume]: [ACTION.volumeCreate, ACTION.volumeRestore, ACTION.volumeBackupSettings],
};

/**
 * The demo data and use cases of the `fly` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6). Invented: the Nordwind
 * organization, a small company running its Vaubaan gateway and its weather API on Fly; no
 * real organization or app. The gateway's image is under the default allowed prefix, so the
 * use cases need no account setting.
 *
 * A busy day, a heavy working day rather than an average one, is one agent operating the
 * gateway app: its health checked, its logs read, a new version deployed after a snapshot, a
 * stuck machine restarted, and now and then a secret rotated, a machine added or retired, a
 * volume grown or restored, a domain set up or retired, a preview app created and torn down.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { APP_TYPE, ORGANIZATION_REF, ORGANIZATION_TYPE, TOOL } from './identity.ts';

const IMAGE = `ghcr.io/vaubaan/gateway:2.0.0@sha256:${'b'.repeat(64)}`;
const config = {
  image: IMAGE,
  guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 },
  mounts: [],
};
const app = { app: 'nw-gateway' };
const machine = { ...app, machine_id: '3d8d9e1f2a4b68' };
const volume = { ...app, volume_id: 'vol_nw_data' };
const domain = { ...app, hostname: 'gateway.nordwind.example' };

export const flyDemo = definePluginDemo({
  resources: [
    { type: ORGANIZATION_TYPE, ref: ORGANIZATION_REF, name: 'nordwind' },
    { type: APP_TYPE, ref: 'nw-gateway', name: 'nw-gateway', parent: ORGANIZATION_REF },
    { type: APP_TYPE, ref: 'nw-api', name: 'nw-api', parent: ORGANIZATION_REF },
  ],
  useCases: [
    {
      id: 'check-health',
      title: 'Check the health of the gateway: the app, its machines, one machine',
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.getApp, args: app },
        { tool: TOOL.listMachines, args: app },
        { tool: TOOL.getMachine, args: machine },
      ],
    },
    {
      id: 'read-the-logs',
      title: 'Read the logs of the gateway to find an error',
      runsPerBusyDay: 6,
      calls: [{ tool: TOOL.getLogs, args: app }],
    },
    {
      id: 'deploy-a-new-version',
      title: 'Deploy a new version: snapshot the volume, change the image, wait for the machine',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.createSnapshot, args: volume },
        { tool: TOOL.deployImage, args: { ...machine, image: IMAGE } },
        { tool: TOOL.waitMachine, args: { ...machine, state: 'started', timeout: 60 } },
      ],
    },
    {
      id: 'restart-a-stuck-machine',
      title: 'Restart a stuck machine and read its events',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.restartMachine, args: machine },
        { tool: TOOL.listMachineEvents, args: { ...machine, limit: 20 } },
      ],
    },
    {
      id: 'rotate-a-secret',
      title: 'Rotate a secret of the gateway',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listSecrets, args: app },
        { tool: TOOL.setSecrets, args: { ...app, values: { OIDC_CLIENT_SECRET: 'new' } } },
      ],
    },
    {
      id: 'retire-a-secret',
      title: 'Remove a secret no version reads any more',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.unsetSecret, args: { ...app, name: 'OLD_TOKEN' } }],
    },
    {
      id: 'scale-up',
      title: 'Give a machine more memory',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.scaleMachine,
          args: { ...machine, cpu_kind: 'shared', cpus: 1, memory_mb: 1024 },
        },
      ],
    },
    {
      id: 'add-a-machine',
      title: 'Add a machine in a second region',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.createMachine, args: { ...app, config, region: 'ams' } }],
    },
    {
      id: 'change-the-configuration',
      title: 'Change the configuration of a machine',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.updateMachine, args: { ...machine, config } }],
    },
    {
      id: 'run-a-command',
      title: 'Run a command in a machine to check its data',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.execMachine, args: { ...machine, command: ['ls', '/data'] } }],
    },
    {
      id: 'grow-the-volume',
      title: 'Read the volume and grow it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getVolume, args: volume },
        { tool: TOOL.extendVolume, args: { ...volume, size_gb: 5 } },
      ],
    },
    {
      id: 'restore-a-volume',
      title: 'Restore a volume from a snapshot, with daily snapshots kept two weeks',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listSnapshots, args: volume },
        {
          tool: TOOL.createVolume,
          args: {
            ...app,
            name: 'data',
            region: 'cdg',
            size_gb: 1,
            snapshot_id: 'vs_nw_1',
            snapshot_retention: 14,
          },
        },
      ],
    },
    {
      id: 'keep-snapshots-longer',
      title: 'Keep the snapshots of a volume longer',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.updateVolume, args: { ...volume, snapshot_retention: 30 } }],
    },
    {
      id: 'set-up-a-domain',
      title: 'Give the gateway an address and a certificate for its domain',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.allocateIp, args: { ...app, type: 'shared_v4' } },
        { tool: TOOL.listIps, args: app },
        { tool: TOOL.requestCertificate, args: domain },
        { tool: TOOL.checkCertificate, args: domain },
        { tool: TOOL.getCertificate, args: domain },
      ],
    },
    {
      id: 'retire-a-machine',
      title: 'Stop a machine and destroy it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.stopMachine, args: machine },
        { tool: TOOL.destroyMachine, args: machine },
      ],
    },
    {
      id: 'retire-a-domain',
      title: 'Remove the certificate of an old domain and release its address',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.removeCertificate, args: domain },
        { tool: TOOL.releaseIp, args: { ...app, ip: '137.66.1.2' } },
      ],
    },
    {
      id: 'create-a-preview-app',
      title: 'Create a preview app: the regions, the new app, the list of apps',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listRegions, args: {} },
        { tool: TOOL.createApp, args: { name: 'nw-preview', network: 'nw-preview-net' } },
        { tool: TOOL.listApps, args: {} },
      ],
    },
    {
      id: 'tear-down-an-app',
      title: 'Tear down the API app: its volumes, then the app',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listVolumes, args: { app: 'nw-api' } },
        { tool: TOOL.destroyVolume, args: { app: 'nw-api', volume_id: 'vol_nw_api' } },
        { tool: TOOL.destroyApp, args: { app: 'nw-api' } },
      ],
    },
  ],
});

export default flyDemo;

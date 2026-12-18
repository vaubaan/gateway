/**
 * The demo data and use cases of the `ssh` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6). Invented hosts.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { EXAMPLE_HOST } from './examples.ts';
import { TOOL } from './identity.ts';
import { HOST_TYPE, LOGIN_TYPE } from './resource-types.ts';

const LOGIN = `deploy@${EXAMPLE_HOST}:22`;
const exec = (cmd: string) => ({ tool: TOOL.exec, args: { host: EXAMPLE_HOST, cmd } });

export const sshDemo = definePluginDemo({
  resources: [
    { type: LOGIN_TYPE, ref: LOGIN, name: LOGIN },
    { type: HOST_TYPE, ref: EXAMPLE_HOST, name: EXAMPLE_HOST, parent: LOGIN },
  ],
  useCases: [
    {
      id: 'look-into-an-incident',
      title: 'Look into an incident: logs, disks, processes',
      runsPerBusyDay: 20,
      calls: [
        exec('journalctl -u app --since "1 hour ago" | tail -n 200'),
        exec('df -h'),
        exec('ps aux | grep node'),
        exec('ss -tlnp'),
      ],
    },
    {
      id: 'ship-a-release',
      title: 'Ship a release by hand and restart the service',
      runsPerBusyDay: 3,
      calls: [
        exec('cd /srv/app && git pull'),
        exec('cd /srv/app && npm ci'),
        exec('systemctl restart app'),
        exec('systemctl status app'),
      ],
    },
    {
      id: 'free-disk-space',
      title: 'Free disk space by removing old releases',
      runsPerBusyDay: 1,
      calls: [exec('du -sh /srv/app/releases/*'), exec('rm -rf /srv/app/releases/old')],
    },
    {
      id: 'patch-the-host',
      title: 'Install a security update',
      runsPerBusyDay: 1,
      calls: [exec('sudo apt-get install -y openssl')],
    },
    {
      id: 'check-a-config',
      title: 'Check the environment file of the app',
      runsPerBusyDay: 2,
      calls: [exec('cat /srv/app/.env')],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default sshDemo;

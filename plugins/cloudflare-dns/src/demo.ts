/**
 * The demo data and use cases of the `cloudflare-dns` plugin (SDK 6, `definePluginDemo`): what
 * the test kit replays to size the default limits (risk model §4.6). Invented: the Nordwind
 * account, a small company with two domains on Cloudflare (`.example`, reserved for examples);
 * no real account or zone.
 *
 * A busy day, a heavy working day rather than an average one, is one agent looking after the
 * company's DNS: records looked up and checked, a subdomain pointed or changed, the cache purged
 * after a deploy, and now and then the apex or the mail moved, the zone file backed up, records
 * imported, a setting tightened, DNSSEC turned on or a parked domain deleted.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_REF, ACCOUNT_TYPE, TOOL, ZONE_TYPE } from './identity.ts';

const site = { zone_id: 'z-nordwind' };
const parked = { zone_id: 'z-nordwind-old' };

export const cloudflareDnsDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_REF, name: 'Nordwind' },
    { type: ZONE_TYPE, ref: 'z-nordwind', name: 'nordwind.example', parent: ACCOUNT_REF },
    { type: ZONE_TYPE, ref: 'z-nordwind-old', name: 'nordwind-old.example', parent: ACCOUNT_REF },
  ],
  useCases: [
    {
      id: 'look-up-records',
      title: 'Look up the records of a name',
      runsPerBusyDay: 8,
      calls: [{ tool: TOOL.listRecords, args: { ...site, name: 'api.nordwind.example' } }],
    },
    {
      id: 'check-a-record',
      title: 'Check one record after a change',
      runsPerBusyDay: 6,
      calls: [{ tool: TOOL.getRecord, args: { ...site, record_id: 'rec-api' } }],
    },
    {
      id: 'point-a-subdomain',
      title: 'Point a new subdomain at a service',
      runsPerBusyDay: 3,
      calls: [
        {
          tool: TOOL.createRecord,
          args: {
            ...site,
            type: 'CNAME',
            name: 'status.nordwind.example',
            content: 'status.host.example',
          },
        },
      ],
    },
    {
      id: 'change-a-record',
      title: 'Move a subdomain to a new address',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.updateRecord,
          args: {
            ...site,
            record_id: 'rec-api',
            type: 'A',
            name: 'api.nordwind.example',
            content: '192.0.2.10',
          },
        },
      ],
    },
    {
      id: 'remove-a-subdomain',
      title: 'Remove a subdomain no service answers any more',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.deleteRecord,
          args: { ...site, record_id: 'rec-beta', type: 'CNAME', name: 'beta.nordwind.example' },
        },
      ],
    },
    {
      id: 'move-the-mail',
      title: 'Move the mail of the domain to a new provider',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.updateRecord,
          args: {
            ...site,
            record_id: 'rec-mx',
            type: 'MX',
            name: 'nordwind.example',
            content: 'mx.mail.example',
          },
        },
      ],
    },
    {
      id: 'point-the-apex',
      title: 'Point the apex of the domain at the new site',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.updateRecord,
          args: {
            ...site,
            record_id: 'rec-apex',
            type: 'A',
            name: 'nordwind.example',
            content: '192.0.2.20',
          },
        },
      ],
    },
    {
      id: 'check-the-zone',
      title: 'Check a zone: its status, its settings and DNSSEC',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getZone, args: site },
        { tool: TOOL.getZoneSettings, args: site },
        { tool: TOOL.getDnssec, args: site },
      ],
    },
    {
      id: 'list-the-zones',
      title: 'List the zones to find the one to work on',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.listZones, args: {} }],
    },
    {
      id: 'back-up-the-zone-file',
      title: 'Back up the zone file before a large change',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.exportRecords, args: site }],
    },
    {
      id: 'import-records',
      title: 'Import the records of a domain moved from another provider',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.importRecords,
          args: { ...parked, file: 'www.nordwind-old.example. 300 IN A 192.0.2.30' },
        },
      ],
    },
    {
      id: 'tighten-ssl',
      title: 'Set the zone to strict SSL',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.editZoneSettings, args: { ...site, items: [{ id: 'ssl', value: 'strict' }] } },
      ],
    },
    {
      id: 'turn-on-dnssec',
      title: 'Turn DNSSEC on for a zone',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.editDnssec, args: { ...site, status: 'active' } }],
    },
    {
      id: 'purge-after-deploy',
      title: 'Purge the cache after a deploy',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.purgeCache, args: { ...site, purge_everything: true } }],
    },
    {
      id: 'delete-a-parked-domain',
      title: 'Delete the zone of a domain given up',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteZone, args: parked }],
    },
  ],
});

export default cloudflareDnsDemo;

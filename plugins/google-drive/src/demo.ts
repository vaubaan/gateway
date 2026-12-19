/**
 * The demo data and use cases of the `google-drive` plugin (SDK 6, `definePluginDemo`): what
 * the test kit replays to size the default limits (risk model §4.6). Invented: Alice, office
 * manager of a small design studio, whose owner named two folders in the account's Folders
 * setting; no real person or company.
 *
 * A busy day is one assistant agent on one Google account: questions answered from the
 * studio's documents, a client folder browsed before a call, a weekly report filed, a folder
 * set up for a new project now and then.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DRIVE_TYPE, TOOL } from './identity.ts';

const ACCOUNT = 'alice@studio-lumen.example';
const CLIENTS = 'alice~studio-lumen.example/1ClIeNtS_a-1';
const ADMIN = 'alice~studio-lumen.example/1AdMiN_b-2';

export const googleDriveDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT, name: ACCOUNT },
    {
      type: DRIVE_TYPE,
      ref: CLIENTS,
      name: `My Drive / Clients (${ACCOUNT})`,
      parent: ACCOUNT,
    },
    {
      type: DRIVE_TYPE,
      ref: ADMIN,
      name: `My Drive / Admin (${ACCOUNT})`,
      parent: ACCOUNT,
    },
  ],
  useCases: [
    {
      id: 'answer-from-a-document',
      title: 'Find the document that answers a question and read it',
      runsPerBusyDay: 20,
      calls: [
        { tool: TOOL.searchFiles, args: { drive: CLIENTS, query: 'Ferrand brief' } },
        { tool: TOOL.searchFiles, args: { drive: CLIENTS, query: 'Ferrand' } },
        { tool: TOOL.readFile, args: { drive: CLIENTS, fileId: '1BrIeF_ferrand-01' } },
        { tool: TOOL.readFile, args: { drive: CLIENTS, fileId: '1BrIeF_ferrand-02' } },
      ],
    },
    {
      id: 'prepare-a-client-call',
      title: "Browse a client's folder and read the latest notes before a call",
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.listFolder, args: { drive: CLIENTS } },
        { tool: TOOL.listFolder, args: { drive: CLIENTS, folderId: '1FeRrAnD_c-3' } },
        { tool: TOOL.readFile, args: { drive: CLIENTS, fileId: '1NoTeS_ferrand-02' } },
        { tool: TOOL.readFile, args: { drive: CLIENTS, fileId: '1QuOtE_ferrand-03' } },
      ],
    },
    {
      id: 'file-the-weekly-report',
      title: 'Write the weekly report and file it in the admin folder',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listFolder, args: { drive: ADMIN, folderId: '1RePoRtS_d-4' } },
        {
          tool: TOOL.uploadFile,
          args: {
            drive: ADMIN,
            folderId: '1RePoRtS_d-4',
            name: 'Week 51.md',
            content: '# Week 51\n',
            mimeType: 'text/markdown',
          },
        },
      ],
    },
    {
      id: 'set-up-a-project-folder',
      title: 'Set up the folder of a new project with its brief',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createFolder, args: { drive: CLIENTS, name: 'Maison Ferrand — Rebrand' } },
        {
          tool: TOOL.uploadFile,
          args: {
            drive: CLIENTS,
            folderId: '1NeW_project-5',
            name: 'Brief.md',
            content: '# Brief\n',
            mimeType: 'text/markdown',
          },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default googleDriveDemo;

/**
 * The demo data and use cases of the `onedrive` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: Bruno, bookkeeper of
 * a small accounting office, whose owner named two folders in the account's Folders setting;
 * no real person or company.
 *
 * A busy day is a heavy day at month end for one assistant agent on one Microsoft account:
 * questions answered from the clients' statements, a client folder gone through before a
 * meeting, closing notes filed, a folder set up for a new client now and then.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DRIVE_TYPE, TOOL } from './identity.ts';

const ACCOUNT = 'bruno@ledgerline.example';
const CLIENTS = 'bruno~ledgerline.example/01CLIENTS7QN3ZWBTUFOFD3GSPGOHDJD';
const CLOSING = 'bruno~ledgerline.example/01CLOSING7QN3ZWBTUFOFD3GSPGOHDJD';

export const oneDriveDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT, name: `Bruno <${ACCOUNT}>` },
    { type: DRIVE_TYPE, ref: CLIENTS, name: `OneDrive / Clients (${ACCOUNT})`, parent: ACCOUNT },
    { type: DRIVE_TYPE, ref: CLOSING, name: `OneDrive / Closing (${ACCOUNT})`, parent: ACCOUNT },
  ],
  useCases: [
    {
      id: 'answer-from-a-statement',
      title: "Find the client's statement that answers a question and read it",
      runsPerBusyDay: 20,
      calls: [
        { tool: TOOL.searchFiles, args: { drive: CLIENTS, query: 'Atelier Brune invoices' } },
        { tool: TOOL.searchFiles, args: { drive: CLIENTS, query: 'Atelier Brune' } },
        {
          tool: TOOL.readFile,
          args: { drive: CLIENTS, fileId: '01STMT01QN3ZWBTUFOFD3GSPGOHDJD36' },
        },
        {
          tool: TOOL.readFile,
          args: { drive: CLIENTS, fileId: '01STMT02QN3ZWBTUFOFD3GSPGOHDJD36' },
        },
      ],
    },
    {
      id: 'prepare-a-client-meeting',
      title: "Go through a client's folder and read the open points before a meeting",
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.listFolder, args: { drive: CLIENTS } },
        {
          tool: TOOL.listFolder,
          args: { drive: CLIENTS, folderId: '01BRUNE1QN3ZWBTUFOFD3GSPGOHDJD36' },
        },
        {
          tool: TOOL.readFile,
          args: { drive: CLIENTS, fileId: '01NOTES1QN3ZWBTUFOFD3GSPGOHDJD36' },
        },
        {
          tool: TOOL.readFile,
          args: { drive: CLIENTS, fileId: '01TODOS1QN3ZWBTUFOFD3GSPGOHDJD36' },
        },
      ],
    },
    {
      id: 'file-the-closing-notes',
      title: 'Write the closing notes of a client and file them',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listFolder, args: { drive: CLOSING } },
        {
          tool: TOOL.uploadFile,
          args: {
            drive: CLOSING,
            name: 'Atelier Brune - December.md',
            content: '# December closing\n',
            mimeType: 'text/markdown',
          },
        },
      ],
    },
    {
      id: 'set-up-a-client-folder',
      title: 'Set up the folder of a new client with its engagement letter',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createFolder, args: { drive: CLIENTS, name: 'Garage Morel' } },
        {
          tool: TOOL.uploadFile,
          args: {
            drive: CLIENTS,
            folderId: '01MOREL1QN3ZWBTUFOFD3GSPGOHDJD36',
            name: 'Engagement letter.md',
            content: '# Engagement\n',
            mimeType: 'text/markdown',
          },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default oneDriveDemo;

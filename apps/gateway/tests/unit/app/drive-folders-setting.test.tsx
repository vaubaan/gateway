/**
 * The Folders setting of a Google Drive or OneDrive account, as the account
 * page draws it (ADR drive-folder-is-a-resource-proven-by-its-parents): the
 * generic settings section, fed by each plugin's `accountSettings`. Rendered
 * to static markup, no browser; the pattern is checked as a browser checks an
 * `<input pattern>` (anchored, `v` flag).
 */
import { googleDrivePlugin } from '@vaubaan/plugin-google-drive';
import { oneDrivePlugin } from '@vaubaan/plugin-onedrive';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AccountSettingsSection } from '@/app/(app)/accounts/[id]/account-edit-forms';

const PASTED = {
  'google-drive': 'https://drive.google.com/drive/folders/1AbC_d-E?usp=sharing, 1FoLdEr_x-2',
  onedrive:
    'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2Falice%2FDocuments%2FClients 01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K',
} as const;

describe('the Folders setting on a drive account page', () => {
  for (const plugin of [googleDrivePlugin, oneDrivePlugin]) {
    it(`${plugin.id}: the owner sees a Folders field posted as setting.folders`, () => {
      const settings = (plugin.accountSettings ?? []).map((s) => ({ ...s, value: '' }));
      const html = renderToStaticMarkup(
        <AccountSettingsSection action="/accounts/a1/settings" settings={settings} />,
      );
      expect(html).toMatch(/<label[^>]*for="account-setting-folders"[^>]*>Folders<\/label>/);
      expect(html).toContain('name="setting.folders"');
      expect(html).toContain('action="/accounts/a1/settings"');
      expect(html).toContain('Empty means the whole drive.');
    });

    it(`${plugin.id}: the browser accepts what an owner pastes, and refuses an empty entry`, () => {
      const pattern = plugin.accountSettings?.[0]?.pattern ?? '';
      // What a browser does with <input pattern>: anchored, unicode-sets mode.
      const browser = new RegExp(`^(?:${pattern})$`, 'v');
      expect(browser.test(PASTED[plugin.id as keyof typeof PASTED])).toBe(true);
      expect(browser.test('a,,')).toBe(false);
    });
  }
});

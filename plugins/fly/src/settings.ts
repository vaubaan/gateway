/**
 * The settings of a Fly account (ADR account-settings-live-outside-the-key) :
 * what its owner changes on the account's page, apart from the token.
 *
 * Handbook : docs/handbook/services/fly.md.
 */

import {
  accountSettingOf,
  type AccountSetting,
  type AccountSettingValues,
} from '@vaubaan/plugin-sdk';

import { imagePrefixesOf } from './identifiers.ts';
import { DEFAULT_IMAGE_PREFIXES, IMAGE_PREFIXES_SETTING } from './identity.ts';

export const flyAccountSettings: readonly AccountSetting[] = [
  {
    name: IMAGE_PREFIXES_SETTING,
    label: 'Images machines may run',
    placeholder: DEFAULT_IMAGE_PREFIXES.join(','),
    // Spaces around the commas are allowed: `imagePrefixesOf` trims each entry, and the default
    // below is written with them. `/` and `-` are escaped so the browser, which compiles an
    // input's `pattern` with the `v` flag, reads the same expression as the host's check.
    pattern: '^\\s*[a-z0-9._\\/\\-]+(\\s*,\\s*[a-z0-9._\\/\\-]+)*\\s*$',
    help: 'Repository prefixes, comma-separated. Images must also be pinned by digest. Applies from the next call.',
    default: DEFAULT_IMAGE_PREFIXES.join(', '),
  },
];

/**
 * The image prefixes an account allows, read from the settings the host
 * handed over at this call ; the default when the owner left them empty,
 * `null` when they are malformed.
 */
export function imagePrefixesOfAccount(
  holder: { readonly settings?: AccountSettingValues } | undefined,
): readonly string[] | null {
  return imagePrefixesOf(accountSettingOf(holder, IMAGE_PREFIXES_SETTING));
}

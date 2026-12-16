/**
 * The settings of a Gmail account (ADR account-settings-live-outside-the-key) : what its
 * owner changes on the account's page, apart from the app password.
 *
 * Handbook : docs/handbook/services/gmail.md.
 */

import {
  accountSettingOf,
  type AccountSetting,
  type AccountSettingValues,
} from '@vaubaan/plugin-sdk';

/** The setting that names the Gmail labels the owner treats as sensitive. */
export const SENSITIVE_LABELS_SETTING = 'sensitive_labels';

export const gmailAccountSettings: readonly AccountSetting[] = [
  {
    name: SENSITIVE_LABELS_SETTING,
    label: 'Gmail labels treated as sensitive',
    placeholder: 'Legal, HR',
    help: 'Names of labels in your Gmail, comma-separated; sub-labels count. Applies from the next call.',
    default: 'no label is sensitive',
  },
];

/**
 * The Gmail labels the owner treats as sensitive, from the settings the host handed over at
 * this call : the names between the commas, trimmed, each once ; none when left empty.
 * A label name may hold spaces and `/` (a sub-label), never a comma.
 */
export function sensitiveLabelsOfAccount(
  holder: { readonly settings?: AccountSettingValues } | undefined,
): readonly string[] {
  const value = accountSettingOf(holder, SENSITIVE_LABELS_SETTING) ?? '';
  const labels: string[] = [];
  for (const part of value.split(',')) {
    const label = part.trim();
    if (label !== '' && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

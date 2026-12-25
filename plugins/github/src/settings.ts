/**
 * The settings of a GitHub account (ADR account-settings-live-outside-the-key): what its owner
 * changes on the account's page, apart from the token.
 *
 * Handbook: docs/handbook/git-remote.md.
 */
import {
  accountSettingOf,
  type AccountSetting,
  type AccountSettingValues,
} from '@vaubaan/plugin-sdk';

export const PUSH_REVIEW_MAX_FILES_SETTING = 'push_review_max_files';
/** The files a push may change when the owner set nothing: GitHub's compare lists this many. */
export const PUSH_REVIEW_FILES_DEFAULT = 300;
/** The most the setting allows: each file is judged, and both trees are read whole. */
export const PUSH_REVIEW_FILES_CEILING = 5000;

export const githubAccountSettings: readonly AccountSetting[] = [
  {
    name: PUSH_REVIEW_MAX_FILES_SETTING,
    label: 'Files a push may change',
    placeholder: String(PUSH_REVIEW_FILES_DEFAULT),
    pattern: '^[0-9]{3,4}$',
    help: `A whole number from ${PUSH_REVIEW_FILES_DEFAULT} to ${PUSH_REVIEW_FILES_CEILING}, per pushed branch or tag. Past ${PUSH_REVIEW_FILES_DEFAULT}, the review compares the two trees. Applies from the next push.`,
    default: String(PUSH_REVIEW_FILES_DEFAULT),
  },
];

/**
 * The files a pushed ref may change on this account, read from the settings the host handed
 * over at this push: the default when the owner left it empty or wrote no whole number, held
 * between the default and the ceiling.
 */
export function pushReviewMaxFilesOf(
  holder: { readonly settings?: AccountSettingValues } | undefined,
): number {
  const raw = accountSettingOf(holder, PUSH_REVIEW_MAX_FILES_SETTING);
  const n = raw !== undefined && /^[0-9]+$/.test(raw) ? Number(raw) : PUSH_REVIEW_FILES_DEFAULT;
  return Math.min(Math.max(n, PUSH_REVIEW_FILES_DEFAULT), PUSH_REVIEW_FILES_CEILING);
}

/** Where a refusal for too many files says to raise the limit. */
export function raiseFilesHint(max: number): string {
  return max < PUSH_REVIEW_FILES_CEILING
    ? `, or raise the GitHub account's setting "Files a push may change" (now ${max}, at most ${PUSH_REVIEW_FILES_CEILING}) on its page`
    : '';
}

/**
 * Account settings — what an account allows that is not part of its key.
 *
 * ADR : docs/decisions/account-settings-live-outside-the-key.md.
 *
 * A plugin declares them apart from its `CredentialSpec` : the key form asks
 * only for the key and what the key is bound to ; a rule the owner may change
 * at any time without a new key (the images a Fly account's machines may run)
 * is a setting. The host keeps the values in clear on the account, lets the
 * owner edit them on the account's page, and hands the current values to
 * `classify` (`ClassifyAccount.settings`) and to `execute`, discovery and
 * verification (`AccountContext.settings`) at each call. A setting is never
 * secret, and no plugin copies one onto its resources.
 */

/** One setting of an account : a single line of text the owner types. */
export interface AccountSetting {
  /** Key in the settings record (`image_prefixes`) : a lowercase slug with `_`. */
  readonly name: string;
  readonly label: string;
  /** One line shown under the input. */
  readonly help?: string;
  readonly placeholder?: string;
  /** Regex source a non-empty value must match ; checked by the host on save. */
  readonly pattern?: string;
  /**
   * What an empty value means, in the words the owner reads (`ghcr.io/acme`) :
   * shown on the account page. The plugin applies it itself when the value is
   * absent ; the host never stores it.
   */
  readonly default?: string;
}

/** The values of an account's settings, by name ; a setting left empty is absent. */
export type AccountSettingValues = Readonly<Record<string, string>>;

/** At most this many settings per plugin. */
export const ACCOUNT_SETTINGS_MAX = 16;

/** Upper bound of one setting's value. */
export const ACCOUNT_SETTING_MAX_LENGTH = 2048;

const SETTING_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** What is wrong with a plugin's `accountSettings` ; empty when nothing is. Pure. */
export function accountSettingsIssues(settings: unknown): string[] {
  if (settings === undefined) return [];
  if (!Array.isArray(settings)) return ['accountSettings: expected a list when present'];
  const issues: string[] = [];
  if (settings.length > ACCOUNT_SETTINGS_MAX) {
    issues.push(`accountSettings: at most ${ACCOUNT_SETTINGS_MAX} settings`);
  }
  const seen = new Set<string>();
  settings.forEach((setting: unknown, i) => {
    const at = `accountSettings[${i}]`;
    if (typeof setting !== 'object' || setting === null) {
      issues.push(`${at}: expected { name, label }`);
      return;
    }
    const s = setting as Partial<Record<keyof AccountSetting, unknown>>;
    if (typeof s.name !== 'string' || !SETTING_NAME.test(s.name)) {
      issues.push(`${at}.name: expected a lowercase slug such as 'image_prefixes'`);
    } else if (seen.has(s.name)) {
      issues.push(`${at}.name '${s.name}' is declared twice`);
    } else {
      seen.add(s.name);
    }
    if (typeof s.label !== 'string' || s.label.trim() === '') {
      issues.push(`${at}.label: expected a non-empty string`);
    }
    for (const key of ['help', 'placeholder', 'default'] as const) {
      if (s[key] !== undefined && typeof s[key] !== 'string') {
        issues.push(`${at}.${key}: expected a string when present`);
      }
    }
    if (s.pattern !== undefined) {
      if (typeof s.pattern !== 'string') {
        issues.push(`${at}.pattern: expected a regex source when present`);
      } else {
        try {
          // nosemgrep: detect-non-literal-regexp -- a plugin's own declaration, checked at import
          new RegExp(s.pattern);
        } catch {
          issues.push(`${at}.pattern: not a valid regular expression`);
        }
      }
    }
  });
  return issues;
}

/**
 * The value of one setting the host handed over, or `undefined` when the
 * owner left it empty or the host gave none (catalog tooling, tests). Pure.
 */
export function accountSettingOf(
  holder: { readonly settings?: AccountSettingValues } | undefined,
  name: string,
): string | undefined {
  const value = holder?.settings?.[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

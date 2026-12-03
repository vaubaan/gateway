import { describe, expect, test } from 'vitest';

import { accountSettingOf, accountSettingsIssues } from '../../src/account-settings.ts';
import { pluginIssues } from '../../src/define-plugin.ts';
import { acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const IMAGES = { name: 'image_prefixes', label: 'Images', pattern: '^[a-z/.]+$', default: 'x' };

describe('account settings — declared apart from the key', () => {
  test('a plugin may declare settings, or none', () => {
    expect(pluginIssues({ ...acmePlugin, accountSettings: [IMAGES] })).toEqual([]);
    expect(pluginIssues(acmePlugin)).toEqual([]);
    expect(accountSettingsIssues([])).toEqual([]);
  });

  test('each setting has a slug name, once, a label and a valid pattern', () => {
    expect(
      accountSettingsIssues([
        IMAGES,
        IMAGES,
        { name: 'Bad Name', label: 'x' },
        { name: 'ok', label: ' ' },
        { name: 'rx', label: 'x', pattern: '(' },
        { name: 'hint', label: 'x', help: 3 },
        'nope',
      ]),
    ).toEqual([
      "accountSettings[1].name 'image_prefixes' is declared twice",
      "accountSettings[2].name: expected a lowercase slug such as 'image_prefixes'",
      'accountSettings[3].label: expected a non-empty string',
      'accountSettings[4].pattern: not a valid regular expression',
      'accountSettings[5].help: expected a string when present',
      'accountSettings[6]: expected { name, label }',
    ]);
    expect(accountSettingsIssues('x')).toEqual(['accountSettings: expected a list when present']);
  });

  test('a setting never shares its name with a field of the key form', () => {
    const spec = acmePlugin.credential;
    const field = 'fields' in spec ? spec.fields[0]!.name : 'none';
    expect(
      pluginIssues({
        ...acmePlugin,
        accountSettings: [{ name: field, label: 'Clash' }],
      }),
    ).toEqual([`accountSettings: '${field}' is also a field of the key form`]);
  });

  test('a plugin reads one value, absent when left empty or not handed over', () => {
    expect(accountSettingOf({ settings: { image_prefixes: 'ghcr.io/a' } }, 'image_prefixes')).toBe(
      'ghcr.io/a',
    );
    expect(
      accountSettingOf({ settings: { image_prefixes: '' } }, 'image_prefixes'),
    ).toBeUndefined();
    expect(accountSettingOf({}, 'image_prefixes')).toBeUndefined();
    expect(accountSettingOf(undefined, 'image_prefixes')).toBeUndefined();
  });
});

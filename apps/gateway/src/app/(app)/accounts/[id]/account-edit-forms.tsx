/**
 * The owner's edit forms of the account page that stand on their own: its settings, apart
 * from its key, and its default environment. Drawn by `account-view.tsx`.
 */
import { Button, Field, Input, Section, Select } from '@/components/ui';
import { shapeOfPattern } from '@/components/accounts/shape';
import { ACCOUNT_ACTIONS, ACCOUNT_WORDS } from '@/lib/vocabulary';
import { SETTING_PREFIX, type AccountSettingView } from '@/server/accounts';

import styles from '../accounts.styles';

/** The account's settings, in a region of their own (none when the plugin declares none). */
export function AccountSettingsSection({
  action,
  settings,
}: {
  action: string;
  settings: readonly AccountSettingView[];
}) {
  return (
    <Section
      title="Settings"
      note="Not part of the key: changing them asks for no new key, the next call reads them, and saving refreshes the account."
      testId="account-settings"
    >
      <AccountSettingsForm action={action} settings={settings} />
    </Section>
  );
}

/**
 * The account's settings, apart from its key (ADR account-settings-live-outside-the-key):
 * what the plugin declares, each with its value; saved whole, applied from the next call.
 */
function AccountSettingsForm({
  action,
  settings,
}: {
  action: string;
  settings: readonly AccountSettingView[];
}) {
  return (
    <form
      method="post"
      action={action}
      className={styles.editor}
      data-testid="account-settings-form"
    >
      {settings.map((setting) => {
        const id = `account-setting-${setting.name}`;
        const fallback = setting.default ? ` Empty means ${setting.default}.` : '';
        return (
          <Field
            key={setting.name}
            label={setting.label}
            shape={shapeOfPattern(setting.pattern)}
            htmlFor={id}
            hint={`${setting.help ?? ''}${fallback}`.trim() || undefined}
          >
            <Input
              id={id}
              name={`${SETTING_PREFIX}${setting.name}`}
              defaultValue={setting.value}
              placeholder={setting.placeholder}
              pattern={setting.pattern}
              autoComplete="off"
            />
          </Field>
        );
      })}
      <div className={styles.editorActions}>
        <Button type="submit" size="sm">
          {ACCOUNT_ACTIONS.save}
        </Button>
      </div>
    </form>
  );
}

/**
 * The owner's default environment for the resources without a label of their own
 * (ADR connect-driver-and-resource-curation): one of the labels the service's
 * permissions know, or none.
 */
export function DefaultEnvForm({
  action,
  current,
  choices,
}: {
  action: string;
  current: string | null;
  choices: readonly string[];
}) {
  const id = 'account-default-env';
  return (
    <form method="post" action={action} className={styles.editor} data-testid="default-env-form">
      <Field
        label={ACCOUNT_WORDS.defaultEnvironment}
        htmlFor={id}
        hint="Applies to every resource without a label of its own, including the ones found later. A resource's own label always wins; none keeps them unlabelled, and permissions tied to an environment are refused on them."
      >
        <Select id={id} name="default_env" defaultValue={current ?? ''}>
          <option value="">none</option>
          {choices.map((env) => (
            <option key={env} value={env}>
              {env}
            </option>
          ))}
        </Select>
      </Field>
      <div className={styles.editorActions}>
        <Button type="submit" size="sm">
          {ACCOUNT_ACTIONS.save}
        </Button>
      </div>
    </form>
  );
}

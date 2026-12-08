/**
 * The owner's edit forms of the account page that stand on their own: its settings, apart
 * from its key. Drawn by `account-view.tsx`.
 */
import { Button, Field, Input, Section } from '@/components/ui';
import { shapeOfPattern } from '@/components/accounts/shape';
import { ACCOUNT_ACTIONS } from '@/lib/vocabulary';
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

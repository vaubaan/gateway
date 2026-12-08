/**
 * The two states in which no call of an account runs, whatever its missions allow: its
 * plugin is not served at this start (a plugin the gateway's SDK outgrew, intent
 * install-a-plugin-on-my-gateway), or it was connected a way its plugin no longer offers.
 */
import { Callout } from '@/components/ui';
import type { AccountDetail } from '@/server/accounts';

export function AccountNotRunning({
  detail,
  revoked,
}: {
  detail: Pick<AccountDetail, 'plugin_not_served' | 'way_retired' | 'service_label'>;
  revoked: boolean;
}) {
  if (revoked) return null;
  return (
    <>
      {detail.plugin_not_served !== null && (
        <Callout tone="bad" title="This account is not served" testId="account-not-served">
          {detail.plugin_not_served} Every call of the missions that use it is refused until then;
          the account, what it holds and who has access are kept.
        </Callout>
      )}
      {detail.way_retired && (
        <Callout tone="bad" title="This account needs reconnecting" testId="account-way-retired">
          It was connected a way {detail.service_label} no longer offers on this gateway. Every call
          of the missions that use it is refused until an owner reconnects it; reconnecting keeps
          the account, what it holds and who has access.
        </Callout>
      )}
    </>
  );
}

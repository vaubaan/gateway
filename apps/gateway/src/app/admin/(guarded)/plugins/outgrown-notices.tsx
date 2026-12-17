/**
 * What this start did about the plugins the gateway outgrew, for their SDK or built before
 * labels (intent install-a-plugin-on-my-gateway): the ones replaced from the catalog take
 * one line, opened to read from which version to which and why (nothing is left to do
 * about them); the ones left out are said in full, with why. Nothing when the start outgrew none.
 * Beside them, the accounts whose items no longer found the start could not clean: their
 * missions may hold nothing (`accounts/unlabelled-at-start.ts`).
 */
import styles from '@/components/settings/settings.styles';
import { Callout, Disclosure, Mono } from '@/components/ui';
import type { RepairFailure } from '@/server/accounts/unlabelled-at-start';
import { OUTGROWN_BY, type OutgrownPluginsReport } from '@/server/compose/outgrown-plugins';
import { PLUGIN_WORDS } from '@/lib/vocabulary';

export function OutgrownNotices({
  report,
  notRepaired = [],
}: {
  report: OutgrownPluginsReport;
  notRepaired?: readonly RepairFailure[];
}) {
  return (
    <>
      {notRepaired.length > 0 && (
        <Callout tone="bad" title={PLUGIN_WORDS.notRepaired} testId="accounts-not-repaired">
          <ul>
            {notRepaired.map((failure) => (
              <li key={failure.account_id}>
                {PLUGIN_WORDS.notRepairedLine(failure.display_name, failure.reason)}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {report.replaced.length > 0 && (
        <div className={styles.quiet} data-testid="plugins-replaced">
          <p>{PLUGIN_WORDS.replacedAtStart(report.replaced.length)}.</p>
          <Disclosure
            id="plugins:replaced"
            show={PLUGIN_WORDS.replacedShow}
            hide={PLUGIN_WORDS.replacedHide}
            remember={false}
          >
            <ul>
              {report.replaced.map((plugin) => (
                <li key={plugin.id}>
                  {plugin.name} <Mono>{plugin.from}</Mono> → <Mono>{plugin.to}</Mono>:{' '}
                  {OUTGROWN_BY[plugin.outgrown]}
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
      {report.notServed.size > 0 && (
        <Callout tone="bad" title={PLUGIN_WORDS.notServedTitle} testId="plugins-not-served">
          <ul>
            {[...report.notServed].map(([id, reason]) => (
              <li key={id}>{reason}</li>
            ))}
          </ul>
        </Callout>
      )}
    </>
  );
}

/**
 * What this start did about the plugins the gateway's SDK outgrew (intent
 * install-a-plugin-on-my-gateway): the ones replaced from the catalog, from which version
 * to which, and the ones left out with why. Nothing when the start outgrew none.
 */
import { Callout, Mono } from '@/components/ui';
import type { OutgrownPluginsReport } from '@/server/compose/outgrown-plugins';

export function OutgrownNotices({ report }: { report: OutgrownPluginsReport }) {
  return (
    <>
      {report.replaced.length > 0 && (
        <Callout
          tone="info"
          title="Replaced at this start: built for an older SDK"
          testId="plugins-replaced"
        >
          <ul>
            {report.replaced.map((plugin) => (
              <li key={plugin.id}>
                {plugin.name} <Mono>{plugin.from}</Mono> → <Mono>{plugin.to}</Mono>, from the
                catalog
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {report.notServed.size > 0 && (
        <Callout tone="bad" title="Not served at this start" testId="plugins-not-served">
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

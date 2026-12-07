/**
 * `/reference` — the services this gateway can reach (spec §4.2 "Services"),
 * one quiet line each: what it is, how an account of it is connected, and how
 * large its catalog is. The list is the plugin registry's; nothing is
 * enumerated here; a search field narrows it by name or description (`Finder`). Each line names the plugin's version and, when the operator
 * pinned it rather than the image bundling it, says so (`GatewayRoot.plugins`). Any
 * signed-in visitor reads it: it documents the gateway, it shows no account and
 * no mission.
 */
import { CONNECT_WAYS, connectWay } from '@/components/accounts/ServicePicker';
import { ValidationBadge } from '@/components/telemetry/ValidationBadge';
import { Finder, Hint, Mono, Row, Section, ServiceMark } from '@/components/ui';
import { requirePrincipal } from '@/lib/auth/session';
import { REFERENCE_WORDS, SERVICE_FINDER_WORDS } from '@/lib/vocabulary';
import { servicePath } from '@/lib/services/links';
import { serviceCards } from '@/lib/services/reference';

import { catalogSize, pinnedPlugins, PinnedTag, ReferenceFrame } from './frame';
import styles from './reference.styles';

export const dynamic = 'force-dynamic';

export default async function ReferencePage() {
  const { root } = await requirePrincipal();
  const cards = serviceCards(root.registry);
  const pinned = pinnedPlugins(root.plugins);
  // Community validation status per plugin (spec §9); `null` when telemetry is off.
  const validation = new Map(
    await Promise.all(
      cards.map(async (card) => [card.id, await root.telemetry.stats.statusFor(card.id)] as const),
    ),
  );

  return (
    <ReferenceFrame cards={cards}>
      <Section title={REFERENCE_WORDS.services} count={cards.length} first>
        <Finder
          items={cards.map((card) => ({
            key: card.id,
            text: `${card.name} ${card.description ?? ''}`,
            facets: [connectWay(card.credential_kind)],
            node: (
              <Row
                key={card.id}
                testId={`service-${card.id}`}
                lead={<ServiceMark name={card.name} icon={card.icon} />}
                title={
                  <>
                    {card.name}
                    <span className={styles.rowTag}>
                      <PinnedTag entry={pinned.get(card.id)} />
                    </span>
                    <span className={styles.rowTag}>
                      <ValidationBadge status={validation.get(card.id) ?? null} />
                    </span>
                  </>
                }
                href={servicePath(card.id)}
                description={
                  <>
                    {card.description ?? 'This service ships no description.'} ·{' '}
                    <span data-testid="service-version">
                      plugin <Mono>{card.version}</Mono>
                    </span>
                  </>
                }
                end={catalogSize(card)}
              />
            ),
          }))}
          searchLabel={SERVICE_FINDER_WORDS.search}
          facets={CONNECT_WAYS}
          facetsLabel={SERVICE_FINDER_WORDS.ways}
          empty={SERVICE_FINDER_WORDS.empty}
          layout="rows"
          listLabel={REFERENCE_WORDS.services}
          testId="services"
        />
        <Hint>
          A mission never holds the credential of a service: it holds a list of permissions, each
          with its limits and whether it runs freely or asks first. An agent of a mission holding
          your Vaubaan account can connect a plugin account with its key, under the permission
          <Mono>vaubaan.account-connect</Mono> at the level you set; it learns how with{' '}
          <Mono>vaubaan__how_to_connect_account</Mono> and never passes a secret to an MCP tool.
        </Hint>
      </Section>
    </ReferenceFrame>
  );
}

/**
 * The services an account can be connected to, as a grid of choices: the
 * mark, the name, and how the account is connected in a few words. The list is
 * the plugin registry's (`AccountService.services()`) and the catalog's, in one
 * alphabetical list; nothing is enumerated here. A service waits for no administrator, except one connected
 * through an OAuth broker none is configured for: it says it is not configured.
 */
import type { CredentialKind } from '@vaubaan/shared';

import { Finder, PickCard, ServiceMark, type ServiceMarkIcon } from '@/components/ui';
import { alphabetical } from '@/lib/alphabetical';
import { ACCOUNT_WORDS, INSTALL_WORDS, SERVICE_FINDER_WORDS } from '@/lib/vocabulary';
import { NEW_ACCOUNT_PATH, type ConnectableService } from '@/server/accounts';

/** "Access token" → "access token"; "API key" stays: an acronym keeps its capitals. */
function lowerFirst(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

/** How the account is connected, in the words of the service where it has some. */
export function howToConnect(service: ConnectableService): string {
  switch (service.kind) {
    case 'oauth2':
      return `sign in at ${service.displayName}`;
    case 'ssh-key':
      return 'a key pair made here, installed on the host';
    case 'api-key': {
      const labels = service.fields.map((field) => lowerFirst(field.label));
      return labels.length === 0 ? 'a key you paste' : `paste: ${labels.join(' and ')}`;
    }
    case 'host':
      return 'one click, nothing to paste';
  }
}

/** The chip an installed service sits under: how its account is connected. */
export type ConnectWay = keyof typeof SERVICE_FINDER_WORDS.way;

export function connectWay(kind: CredentialKind): ConnectWay {
  switch (kind) {
    case 'oauth2':
      return 'sign-in';
    case 'ssh-key':
      return 'ssh';
    case 'api-key':
      return 'key';
    case 'host':
      return 'one-click';
  }
}

export const CONNECT_WAYS = Object.entries(SERVICE_FINDER_WORDS.way).map(([value, label]) => ({
  value,
  label,
}));

/** A catalog plugin the instance does not have yet: installed when first connected. */
export interface CatalogService {
  readonly id: string;
  readonly released: string;
  readonly name?: string;
  /** Its mark from the catalog's index, `null`: the lettered fallback. */
  readonly icon?: ServiceMarkIcon | null;
}

export function ServicePicker({
  services,
  available = [],
  returnTo = null,
}: {
  services: readonly ConnectableService[];
  /** The catalog's plugins not installed here (ADR plugins-installed-when-first-needed). */
  available?: readonly CatalogService[];
  /** Where to land after connecting (the mission being written). */
  returnTo?: string | null;
}) {
  const suffix = returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : '';
  const hrefOf = (id: string) => `${NEW_ACCOUNT_PATH}/${encodeURIComponent(id)}${suffix}`;
  // One list, installed or from the catalog, alphabetical: a name is found where it is expected.
  const cards = alphabetical(
    [
      ...services.map((service) => ({
        name: service.displayName,
        description: howToConnect(service),
        facet: connectWay(service.kind),
        card: (
          <PickCard
            key={service.id}
            href={hrefOf(service.id)}
            lead={<ServiceMark name={service.displayName} icon={service.icon} />}
            title={service.displayName}
            description={
              service.unavailable !== null
                ? `${howToConnect(service)} · ${ACCOUNT_WORDS.notConfigured}`
                : howToConnect(service)
            }
            testId={`service-${service.id}`}
          />
        ),
      })),
      ...available
        .filter((plugin) => !services.some((service) => service.id === plugin.id))
        .map((plugin) => ({
          name: plugin.name ?? plugin.id,
          description: INSTALL_WORDS.fromCatalog,
          facet: 'catalog',
          card: (
            <PickCard
              key={plugin.id}
              href={hrefOf(plugin.id)}
              lead={<ServiceMark name={plugin.name ?? plugin.id} icon={plugin.icon ?? null} />}
              title={plugin.name ?? plugin.id}
              description={INSTALL_WORDS.fromCatalog}
              testId={`catalog-service-${plugin.id}`}
            />
          ),
        })),
    ],
    (entry) => entry.name,
  );
  return (
    <Finder
      items={cards.map((entry) => ({
        key: entry.card.key ?? entry.name,
        text: `${entry.name} ${entry.description}`,
        facets: [entry.facet],
        node: entry.card,
      }))}
      searchLabel={SERVICE_FINDER_WORDS.search}
      facets={CONNECT_WAYS}
      facetsLabel={SERVICE_FINDER_WORDS.ways}
      empty={SERVICE_FINDER_WORDS.empty}
      layout="cards"
      listLabel="Services"
      testId="service-picker"
    />
  );
}

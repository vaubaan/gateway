/**
 * Test fixtures for mission issuance. Not for production.
 *
 * `ACME_CATALOG` is a small catalog with every shape issuance must handle
 * (account-scoped and env-scoped risks, a rate ceiling, a deprecated entry,
 * the fallback, three macro-actions, one of which holds env-scoped risks by
 * their base id); `acmeAccount()` is the issuance context of
 * one account on it, for the pure tests. `seedAccount()` writes an
 * account and its resources straight through the store repositories, the
 * way the Accounts feature will, for the integration and browser tests.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { RiskCatalog } from '@vaubaan/shared';

import type { Store } from '../../../src/server/store';
import type { AccountRecord, AccountResourceRecord } from '../../../src/server/store/types';
import { enumerateCatalog } from '../../../src/lib/missions/catalog-view';
import { actionLinesOf } from '../../../src/lib/labels/rights';
import { macroActionsOf } from '../../../src/lib/missions/macro-actions';
import type {
  IssuanceAccount,
  IssuanceLabel,
  IssuanceResource,
  LabelRight,
} from '../../../src/lib/missions/model';

const READ_VECTOR = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

export const ACME_CATALOG: RiskCatalog = {
  service: 'acme',
  risks: [
    {
      id: 'acme.read',
      label: 'Read things',
      reason: 'Reads leak nothing but the thing itself.',
      matches: 'acme.space[**].thing[**].R',
      vector: READ_VECTOR,
    },
    {
      id: 'acme.write',
      label: 'Write a thing',
      reason: 'Reversible edit of one thing.',
      matches: 'acme.space[**].thing[one].W',
      acceptable_in_envs: ['staging', 'prod'],
      vector: { ...READ_VECTOR, reversibility: 'costly' },
      vector_overrides: { prod: { blast: 'env', visibility: 'public' } },
    },
    {
      id: 'acme.bulk-delete',
      label: 'Delete things in bulk',
      reason: 'No undo.',
      matches: 'acme.space[**].thing[bulk].W',
      acceptable_in_envs: ['staging'],
      vector: {
        reversibility: 'irreversible',
        blast: 'bulk',
        data: 'data',
        cost: 'moderate',
        visibility: 'team',
      },
    },
    {
      id: 'acme.admin',
      label: 'Change account settings',
      reason: 'Changes the posture of the whole account.',
      matches: 'acme.account.settings.W',
      vector: {
        reversibility: 'costly',
        blast: 'account',
        data: 'secret',
        cost: 'free',
        visibility: 'team',
      },
      infra_limits: { calls_per_minute_max: 10 },
    },
    {
      id: 'acme.legacy-export',
      label: 'Legacy export',
      reason: 'Kept for old missions.',
      matches: 'acme.account.export.R',
      vector: READ_VECTOR,
      deprecated: true,
      replaced_by: 'acme.read',
    },
    {
      id: 'acme.uncategorized-write',
      label: 'Uncategorized write',
      reason: 'Catch-all for writes the catalog does not name.',
      matches: 'acme.**.W',
      fallback: true,
      levels: ['project'],
      vector: { ...READ_VECTOR, reversibility: 'costly', blast: 'env' },
    },
  ],
  macro_actions: [
    {
      id: 'read',
      level: 'project',
      label: 'Read',
      description: 'Read records.',
      entries: [{ risk_id: 'acme.read', quota: 100, rate_limit: { max: 60, window_seconds: 60 } }],
    },
    {
      id: 'change',
      level: 'project',
      label: 'Change',
      description: 'Write and bulk-delete records.',
      entries: [
        { risk_id: 'acme.write', quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
        { risk_id: 'acme.bulk-delete', quota: 5, rate_limit: { max: 1, window_seconds: 60 } },
      ],
    },
    {
      id: 'administer',
      level: 'root',
      label: 'Administer',
      description: 'Administer the account.',
      entries: [{ risk_id: 'acme.admin', quota: 5, rate_limit: { max: 1, window_seconds: 60 } }],
    },
  ],
};

const LISTED = { hidden: false, stale: false, self: false } as const;

export const ACME_RESOURCES: readonly IssuanceResource[] = [
  {
    id: 'res-app-staging',
    ref: 'app-staging',
    display_name: 'App (staging)',
    env: 'staging',
    labels: ['staging'],
    ...LISTED,
  },
  {
    id: 'res-app-prod',
    ref: 'app-prod',
    display_name: 'App (prod)',
    env: 'prod',
    labels: ['prod'],
    ...LISTED,
  },
  { id: 'res-scratch', ref: 'scratch', display_name: 'Scratch', env: null, labels: [], ...LISTED },
];

/** A resource the owner hid, and one discovery no longer returns. */
export const ACME_HIDDEN: IssuanceResource = {
  id: 'res-archive',
  ref: 'archive',
  display_name: 'Archive',
  env: 'prod',
  labels: ['prod'],
  hidden: true,
  stale: false,
  self: false,
};
export const ACME_STALE: IssuanceResource = {
  id: 'res-gone',
  ref: 'gone',
  display_name: 'Gone',
  env: 'staging',
  labels: ['staging'],
  hidden: false,
  stale: true,
  self: false,
};

/** A right of a label, a day's period and a minute's rate unless told otherwise. */
export function acmeRight(
  riskId: string,
  overrides: Partial<Omit<LabelRight, 'risk_id'>> = {},
): LabelRight {
  return {
    risk_id: riskId,
    gate: 'auto',
    quota: 100,
    period_seconds: 86_400,
    ...overrides,
  };
}

/**
 * The labels of the Acme account, in its order: `staging` (reads and writes freely), `prod`
 * (reads freely, writes asked first) and the built-in "account" (settings, asked first).
 * `scratch` is in no label.
 */
/** A label of the Acme fixture, its rights also read per macro-action, as issuance reads them. */
function acmeLabel(label: Omit<IssuanceLabel, 'actions'>): IssuanceLabel {
  const catalog = {
    risks: enumerateCatalog(ACME_CATALOG),
    macro_actions: macroActionsOf(ACME_CATALOG),
    label_on_call: true,
  };
  return { ...label, actions: actionLinesOf(catalog, label.rights) };
}

export const ACME_LABELS: readonly IssuanceLabel[] = [
  acmeLabel({
    id: 'label-staging',
    name: 'staging',
    word: 'staging',
    builtin: null,
    resources: ACME_RESOURCES.filter((r) => r.labels.includes('staging')),
    rights: [acmeRight('acme.read'), acmeRight('acme[staging].write')],
  }),
  acmeLabel({
    id: 'label-prod',
    name: 'prod',
    word: 'prod',
    builtin: null,
    resources: ACME_RESOURCES.filter((r) => r.labels.includes('prod')),
    rights: [acmeRight('acme.read'), acmeRight('acme[prod].write', { gate: 'approval', quota: 5 })],
  }),
  acmeLabel({
    id: 'label-account',
    name: '*root',
    word: 'root',
    builtin: 'root',
    resources: [],
    rights: [acmeRight('acme.admin', { gate: 'approval', quota: 1 })],
  }),
];

/** The issuance context of an owner on one Acme account. */
export function acmeAccount(overrides: Partial<IssuanceAccount> = {}): IssuanceAccount {
  return {
    id: 'conn-acme',
    service: 'acme',
    service_label: 'Acme',
    resource_noun: { one: 'thing', other: 'things' },
    display_name: 'Acme main',
    status: 'active',
    label_on_call: false,
    labels: ACME_LABELS,
    resources: ACME_RESOURCES,
    risks: enumerateCatalog(ACME_CATALOG),
    ...overrides,
  };
}

export interface SeedResource {
  readonly ref: string;
  readonly displayName?: string;
  readonly env?: string | null;
  /** Its type, as discovery lists it; default the account's `level`. */
  readonly level?: string;
}

export interface SeededAccount {
  readonly account: AccountRecord;
  readonly resources: readonly AccountResourceRecord[];
}

/** An account with its resources, written through the repositories only. */
export async function seedAccount(
  store: Pick<Store, 'accounts' | 'labels'>,
  input: {
    readonly service: string;
    /** Its first user. */
    readonly firstUserId: string;
    readonly displayName: string;
    readonly resources: readonly SeedResource[];
    /**
     * The type its resources are listed at when one names none: a discovery always gives it
     * (SDK 6), and the placement reads no type from the plugin.
     */
    readonly level?: string;
  },
): Promise<SeededAccount> {
  const account = await store.accounts.create({
    service: input.service,
    firstUserId: input.firstUserId,
    displayName: input.displayName,
    credential: JSON.stringify({ kind: 'test', note: 'never sent upstream' }),
  });
  // The words of the seeded resources are labels of the service, given at discovery.
  const words = [...new Set(input.resources.flatMap((r) => (r.env ? [r.env] : [])))];
  await store.labels.ensureServiceLabels(
    account.id,
    words.map((name) => ({ name, level: 'space', word: null, readFrom: 'discovery' })),
  );
  const resources = await store.accounts.syncDiscoveredResources(
    account.id,
    input.resources.map((r) => ({
      ref: r.ref,
      displayName: r.displayName ?? r.ref,
      serviceLabel: r.env ?? null,
      level: r.level ?? input.level ?? null,
    })),
  );
  return { account, resources };
}

/** Every environment label a service's catalog names, in first-seen order. */
export function catalogEnvs(registry: PluginRegistry, service: string): string[] {
  const envs = new Set<string>();
  for (const risk of registry.require(service).plugin.catalog.risks) {
    for (const env of risk.acceptable_in_envs ?? []) envs.add(env);
  }
  return [...envs];
}

/**
 * Test helper: give an account its labels, rules and rights in a few lines (ADR
 * each-label-carries-its-rights-a-mission-picks-labels). What an owner will write on the
 * account screen; the tests write it here.
 *
 *   const ids = sortAccount(store, account.id, {
 *     labels: {
 *       prod: { when: ['name main', 'name release/*'], rights: { 'github.contents.W': 'approval' } },
 *       dev: { when: ['name *'], rights: { 'github.contents.W': { quota: 100 } } },
 *     },
 *     account: { 'github.issues.W': 'auto' },
 *   });
 *
 * A condition is `<field> <glob>`, `!` before the field negates it; a label's conditions are
 * ORed unless `operator: 'and'`. Labels are tried in the order written, first match wins.
 * A right is its gate, or `{ gate?, quota?, periodSeconds? }`. An SDK 5 id of a ported plugin
 * is renamed to its action id as the release's migration does (`portedRights`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { MissionPolicyEntry, RiskCatalog } from '@vaubaan/shared';
import { templateRights, type TemplateAction, type TrustLevel } from '@vaubaan/policy-engine';
import { parse as parseYaml } from 'yaml';

import type { RuleCondition, RuleOperator } from '../../../src/lib/labels/sorting.ts';
import { enumerateCatalog } from '../../../src/lib/missions/catalog-view.ts';
import {
  macroActionsOf,
  prefillOfTrustLevels,
  type MacroActionTrustLevels,
} from '../../../src/lib/missions/macro-actions.ts';
import { UnknownRiskIdError } from '../../../src/server/store/errors.ts';
import type { Store } from '../../../src/server/store/index.ts';
import {
  BUILTIN_LABEL_NAMES,
  type RightGate,
  type SortingInput,
} from '../../../src/server/store/repositories/account-sorting.ts';

export const DAY_SECONDS = 86_400;

export type RightSpec =
  | RightGate
  | {
      readonly gate?: RightGate;
      readonly quota?: number;
      readonly periodSeconds?: number;
    };

export interface LabelSpec {
  /** `field glob`, or `!field glob`; none: the label catches nothing by rule. */
  readonly when?: readonly string[];
  readonly operator?: RuleOperator;
  readonly rights?: Readonly<Record<string, RightSpec>>;
  /** The resource type it holds; default the spec's `level`. */
  readonly level?: string;
}

export interface AccountLabelsSpec {
  readonly labels?: Readonly<Record<string, LabelSpec>>;
  /**
   * The resource type the labels hold (`labels.level`, required since migration 0073). Default:
   * the one type the account already names (`knownType`).
   */
  readonly level?: string;
  /** The rights of the built-in label root (the key kept short: `account`). */
  readonly account?: Readonly<Record<string, RightSpec>>;
  /** The owner confirming the deletion of labels missions pick (`SortingInput.confirmedBy`). */
  readonly confirmedBy?: string;
}

export function conditionOf(text: string): RuleCondition {
  const negated = text.startsWith('!');
  const body = negated ? text.slice(1) : text;
  const space = body.indexOf(' ');
  if (space < 1) throw new Error(`a condition is "<field> <glob>": ${text}`);
  return { field: body.slice(0, space), glob: body.slice(space + 1), negated };
}

function rightsOf(label: string, rights: Readonly<Record<string, RightSpec>> = {}, port = true) {
  return Object.entries(port ? portedRights(rights) : rights).map(([riskId, spec]) => {
    const full = typeof spec === 'string' ? { gate: spec } : spec;
    return {
      label,
      riskId,
      gate: full.gate ?? 'auto',
      quota: full.quota ?? 1000,
      periodSeconds: full.periodSeconds ?? DAY_SECONDS,
    };
  });
}

/** Writes the account's labels, rules and rights; returns each label's id by name. */
export function sortAccount(
  store: Pick<Store, 'accountSorting' | 'db'>,
  accountId: string,
  spec: AccountLabelsSpec,
): Record<string, string> {
  const labels = Object.entries(spec.labels ?? {});
  let fallback: string | undefined;
  const levelOf = (label: LabelSpec) =>
    label.level ?? spec.level ?? (fallback ??= knownType(store, accountId));
  const inputOf = (port: boolean): SortingInput => ({
    labels: labels.map(([name, label]) => ({ name, level: levelOf(label) })),
    rules: labels.flatMap(([name, label]) =>
      label.when && label.when.length > 0
        ? [
            {
              label: name,
              operator: label.operator ?? 'or',
              conditions: label.when.map(conditionOf),
            },
          ]
        : [],
    ),
    rights: [
      ...labels.flatMap(([name, label]) => rightsOf(name, label.rights, port)),
      ...rightsOf(BUILTIN_LABEL_NAMES.root, spec.account, port),
    ],
    ...(spec.confirmedBy !== undefined ? { confirmedBy: spec.confirmedBy } : {}),
  });
  const sorting = replacePorted(store, accountId, inputOf);
  return Object.fromEntries(sorting.labels.map((label) => [label.name, label.id]));
}

/**
 * The sorting written with its rights ported (`portedRights`); a store whose catalog refuses
 * only ids the port made (a test list such as `TEST_RISK_IDS`, which knows no plugin) gets
 * the ids as the test wrote them.
 */
function replacePorted(
  store: Pick<Store, 'accountSorting'>,
  accountId: string,
  inputOf: (port: boolean) => SortingInput,
) {
  const ported = inputOf(true);
  try {
    return store.accountSorting.replaceSorting(accountId, ported);
  } catch (err) {
    const written = new Set(inputOf(false).rights.map((r) => r.riskId));
    const madeByPort = (id: string) => !written.has(id);
    if (err instanceof UnknownRiskIdError && err.riskIds.every(madeByPort)) {
      return store.accountSorting.replaceSorting(accountId, inputOf(false));
    }
    throw err;
  }
}

/** A label's rights from policy lines as a mission used to carry them, each on `periodSeconds`. */
export function rightsOfLines(
  lines: readonly MissionPolicyEntry[],
  periodSeconds = DAY_SECONDS,
): Record<string, RightSpec> {
  return Object.fromEntries(
    lines.map((line) => [
      line.risk_id,
      {
        gate: line.gate ?? 'auto',
        quota: line.quota,
        periodSeconds,
      },
    ]),
  );
}

/**
 * A label's rights as the trust levels of a catalog's macro-actions prefill them (risk model
 * §4.6): every row resolvable, the whole catalog granted, as an owner sees it.
 */
export function rightsAtTrustLevels(
  catalog: RiskCatalog,
  trustLevels: MacroActionTrustLevels,
): Record<string, RightSpec> {
  const risks = enumerateCatalog(catalog);
  const { lines } = prefillOfTrustLevels(
    {
      risks,
      authority: risks.map((r) => r.risk_id),
      label_on_call: true,
      macro_actions: macroActionsOf(catalog),
    },
    trustLevels,
    [],
  );
  // Still the 5.x ids: `sortAccount` ports them, after `keepMainApart` could split them.
  return rightsOfLines(lines);
}

/**
 * An SDK 6 plugin's rights at one template (risk model §4.6, `templateRights`): what the rights
 * editor shows as that level for every action, each label reading its type's.
 */
export function rightsAtTemplate(
  actions: readonly TemplateAction[],
  template: TrustLevel,
): Record<string, RightSpec> {
  return Object.fromEntries(
    templateRights(actions, template).map((right) => [
      right.action,
      { gate: right.gate, quota: right.limit, periodSeconds: right.periodSeconds },
    ]),
  );
}

/**
 * The plugin's porting table (`plugins/<service>/porting/action-ids.yaml`): each SDK 5 id that
 * is no action any more, and its successor or `tombe`. Empty for a plugin not ported yet.
 */
const PORTING_TABLES = new Map<string, Readonly<Record<string, string>>>();

function portingTableOf(service: string): Readonly<Record<string, string>> {
  const known = PORTING_TABLES.get(service);
  if (known !== undefined) return known;
  const table = readPortingTable(service);
  PORTING_TABLES.set(service, table);
  return table;
}

function readPortingTable(service: string): Readonly<Record<string, string>> {
  if (!/^[a-z0-9-]+$/.test(service)) return {};
  const path = fileURLToPath(
    new URL(`../../../../../plugins/${service}/porting/action-ids.yaml`, import.meta.url),
  );
  if (!existsSync(path)) return {};
  const table = parseYaml(readFileSync(path, 'utf8')) as { former_ids?: Record<string, string> };
  return table.former_ids ?? {};
}

/**
 * SDK 5 rights renamed to the plugin's SDK 6 action ids (each id's service when none is given),
 * as the porting table says: an id the table drops goes, ids merged into one action keep the
 * strictest of the rights the label holds (asks when one asked, the lowest quota). Unlike the
 * release's migration (handbook plugin-sdk-6-porting, "Rights of merged ids"), an id the label
 * does not hold does not take the merged right away: a fixture knows what its label holds, and
 * one whose label used to cover main keeps main apart (`keepMainApart`).
 */
export function portedRights(
  rights: Readonly<Record<string, RightSpec>>,
  service?: string,
): Record<string, RightSpec> {
  const out: Record<string, RightSpec> = {};
  for (const [id, spec] of Object.entries(rights)) {
    const successor = portingTableOf(service ?? id.split('.')[0] ?? '')[id] ?? id;
    if (successor === 'tombe') continue;
    const held = out[successor];
    out[successor] = held === undefined ? spec : strictest(held, spec);
  }
  return out;
}

/**
 * github in SDK 6 keeps main apart by its label (`actions.yaml`: `branch-write` takes the place of
 * `feature-branch-write` and `merge-protected`): a 5.x fixture's rights for a label covering
 * every branch, as two labels, main first. Main's `branch-write` is the old `merge-protected`
 * right, the other branches' the old `feature-branch-write` right.
 */
export function keepMainApart(
  rights: Readonly<Record<string, RightSpec>>,
  branches = 'every-branch',
): Record<string, LabelSpec> {
  const without = (id: string) =>
    Object.fromEntries(Object.entries(rights).filter(([k]) => k !== id));
  return {
    [MAIN_LABEL]: { when: ['name main'], rights: without('github.feature-branch-write') },
    [branches]: { when: ['name *'], rights: without('github.merge-protected') },
  };
}

/**
 * github in SDK 6 splits a call that makes a branch into a create on the repository, the root
 * (`github.branch-create`, an action no 5.x id reaches), and the write on the branch. A fixture
 * of root's rights grants creating wherever it grants writing a branch, as one write did in 5.x.
 */
export function withBranchCreate(
  rights: Readonly<Record<string, RightSpec>>,
): Record<string, RightSpec> {
  const write = rights['github.branch-write'] ?? rights['github.feature-branch-write'];
  return write === undefined || rights['github.branch-create'] !== undefined
    ? { ...rights }
    : { ...rights, 'github.branch-create': write };
}

/** The label `keepMainApart` puts main in. */
export const MAIN_LABEL = 'main';

function strictest(a: RightSpec, b: RightSpec): RightSpec {
  const full = (spec: RightSpec) => (typeof spec === 'string' ? { gate: spec } : spec);
  const x = full(a);
  const y = full(b);
  const quotas = [x.quota, y.quota].filter((q): q is number => q !== undefined);
  return {
    gate: x.gate === 'approval' || y.gate === 'approval' ? 'approval' : 'auto',
    ...(quotas.length > 0 ? { quota: Math.min(...quotas) } : {}),
    ...(x.periodSeconds !== undefined ? { periodSeconds: x.periodSeconds } : {}),
  };
}

/**
 * What a mission that used to select resources and carry rights picks now: the account's
 * label `held` catching those resources by identifier (`'all'`: every resource, now and
 * later), and the built-in "account" for the calls naming none, both with `rights`. Writes
 * the account's labels; returns the draft account.
 */
export function heldBy(
  store: Pick<Store, 'accountSorting' | 'db'>,
  accountId: string,
  refs: readonly string[] | 'all',
  rights: Readonly<Record<string, RightSpec>>,
): { readonly account_id: string; readonly labels: readonly string[] } {
  sortAccount(store, accountId, {
    labels: {
      held: {
        when: refs === 'all' ? ['name *'] : refs.map((ref) => `identifier ${ref}`),
        rights,
      },
    },
    account: rights,
  });
  return { account_id: accountId, labels: ['held', '*root'] };
}

/**
 * Sorts the account into one label, `work`, catching every resource, with these rights, and
 * nothing on "account"; returns the label's name for a draft to pick. The calls the tests
 * record without naming a label are judged on it alone.
 */
export function onlyLabel(
  store: Pick<Store, 'accountSorting' | 'db'>,
  accountId: string,
  rights: Readonly<Record<string, RightSpec>>,
): string {
  sortAccount(store, accountId, { labels: { work: { when: ['name *'], rights } } });
  return 'work';
}

/**
 * The type a fixture's labels hold when the test names none: the one type the account's labels,
 * resources or Unsorted labels name, else `item`. On a plugin granting one type the rules do not
 * read it (`labelLevelsOf`); a test on a plugin granting two says `level`.
 */
function knownType(store: Pick<Store, 'db'>, accountId: string): string {
  const types = store.db
    .prepare<[string, string], { level: string }>(
      `SELECT level FROM labels WHERE account_id = ? AND (builtin IS NULL OR builtin = 'unsorted')
       UNION SELECT level FROM account_resources WHERE account_id = ? AND level IS NOT NULL`,
    )
    .all(accountId, accountId)
    .map((row) => row.level);
  if (types.length > 1) {
    throw new Error(`sortAccount: say the type its labels hold (\`level\`): ${types.join(', ')}`);
  }
  return types[0] ?? 'item';
}

/**
 * The one type a service's plugin grants, as `AccountLabelsSpec.level`, read from a root's
 * registry; nothing on a plugin granting none or two (the test says `level` then).
 */
export function levelOfService(
  registry: {
    get(
      id: string,
    ): { readonly plugin: { readonly paths?: { readonly grant: readonly string[] } } } | undefined;
  },
  service: string,
): { readonly level?: string } {
  const grant = registry.get(service)?.plugin.paths?.grant ?? [];
  return grant.length === 1 && grant[0] !== undefined ? { level: grant[0] } : {};
}

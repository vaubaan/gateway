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
 * A right is its gate, or `{ gate?, quota?, periodSeconds?, rateLimit?, rateWindowSeconds? }`.
 */
import type { MissionPolicyEntry, RiskCatalog } from '@vaubaan/shared';

import type { RuleCondition, RuleFuture, RuleOperator } from '../../../src/lib/labels/sorting.ts';
import { enumerateCatalog } from '../../../src/lib/missions/catalog-view.ts';
import {
  macroActionsOf,
  prefillOfTrustLevels,
  type MacroActionTrustLevels,
} from '../../../src/lib/missions/macro-actions.ts';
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
      readonly rateLimit?: number;
      readonly rateWindowSeconds?: number;
    };

export interface LabelSpec {
  /** `field glob`, or `!field glob`; none: the label catches nothing by rule. */
  readonly when?: readonly string[];
  readonly operator?: RuleOperator;
  /** What becomes of a resource the rule matches later; default `auto`. */
  readonly future?: RuleFuture;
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

function rightsOf(label: string, rights: Readonly<Record<string, RightSpec>> = {}) {
  return Object.entries(rights).map(([riskId, spec]) => {
    const full = typeof spec === 'string' ? { gate: spec } : spec;
    return {
      label,
      riskId,
      gate: full.gate ?? 'auto',
      quota: full.quota ?? 1000,
      periodSeconds: full.periodSeconds ?? DAY_SECONDS,
      rateLimit: full.rateLimit ?? 1000,
      rateWindowSeconds: full.rateWindowSeconds ?? 60,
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
  const input: SortingInput = {
    labels: labels.map(([name, label]) => ({ name, level: levelOf(label) })),
    rules: labels.flatMap(([name, label]) =>
      label.when && label.when.length > 0
        ? [
            {
              label: name,
              operator: label.operator ?? 'or',
              ...(label.future ? { future: label.future } : {}),
              conditions: label.when.map(conditionOf),
            },
          ]
        : [],
    ),
    rights: [
      ...labels.flatMap(([name, label]) => rightsOf(name, label.rights)),
      ...rightsOf(BUILTIN_LABEL_NAMES.root, spec.account),
    ],
    ...(spec.confirmedBy !== undefined ? { confirmedBy: spec.confirmedBy } : {}),
  };
  const sorting = store.accountSorting.replaceSorting(accountId, input);
  return Object.fromEntries(sorting.labels.map((label) => [label.name, label.id]));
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
        rateLimit: line.rate_limit.max,
        rateWindowSeconds: line.rate_limit.window_seconds,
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
  return rightsOfLines(lines);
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

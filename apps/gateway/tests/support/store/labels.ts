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
 * A right is its gate, or `{ gate?, quota?, periodSeconds? }`. An SDK 5 id is renamed to its
 * action id as the release's migration does (`portedRights`, read from migration 0083's frozen
 * inputs). A right of another type than its label's throws (risk model §4.7): nothing is left
 * out without a word; `heldBy` gives each right to the label of its type.
 */
import { ROOT_LEVEL, type MissionPolicyEntry, type RiskCatalog } from '@vaubaan/shared';
import { templateRights, type TemplateAction, type TrustLevel } from '@vaubaan/policy-engine';

import frozen from '../../../migrations/inputs/0083/inputs.json' with { type: 'json' };
import type { Migration0083Inputs } from '../../../src/server/migration-0083/inputs.ts';

import type { RuleCondition, RuleOperator } from '../../../src/lib/labels/sorting.ts';
import { enumerateCatalog } from '../../../src/lib/missions/catalog-view.ts';
import {
  macroActionsOf,
  prefillOfTrustLevels,
  type MacroActionTrustLevels,
} from '../../../src/lib/missions/macro-actions.ts';
import { rootTypeOf, type ResourceType } from '@vaubaan/plugin-sdk';
import { labelPathsOf } from '../../../src/server/accounts/level-scope.ts';
import { UnknownRiskIdError, WrongTypeRightsError } from '../../../src/server/store/errors.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { REPOSITORY_PLUGINS } from '../plugins/repository';
import {
  BUILTIN_LABEL_NAMES,
  type AccountSorting,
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
  /**
   * The same rights are given to several labels on purpose, each to keep those of its type
   * (`heldBy`): a right is taken off a label it does not fit, and throws only when it fits none.
   */
  readonly eachKeepsItsType?: boolean;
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
  // A label whose type the test leaves unsaid takes its rights' type on an SDK 6 account.
  const unsaid = new Set(
    labels
      .filter(([, label]) => label.level === undefined && spec.level === undefined)
      .map(([n]) => n),
  );
  const retyped = new Map<string, string>();
  const inputOf = (port: boolean): SortingInput => ({
    labels: labels.map(([name, label]) => ({
      name,
      level: retyped.get(name) ?? levelOf(label),
    })),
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
  const sorting = replacePorted(
    store,
    accountId,
    inputOf,
    spec.eachKeepsItsType === true,
    (strays) => {
      let moved = false;
      for (const name of unsaid) {
        const levels = [
          ...new Set(
            strays.filter((r) => r.label === name && r.level !== ROOT_LEVEL).map((r) => r.level),
          ),
        ];
        const [level] = levels;
        if (levels.length === 1 && level !== undefined && !retyped.has(name)) {
          retyped.set(name, level);
          moved = true;
        }
      }
      return moved;
    },
  );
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
  eachKeepsItsType: boolean,
  retype: (strays: WrongTypeRightsError['rights']) => boolean = () => false,
): AccountSorting {
  const ported = inputOf(true);
  try {
    return store.accountSorting.replaceSorting(accountId, ported);
  } catch (err) {
    // On an SDK 6 account a label offers the actions of its type only (risk model §4.7): a
    // label whose type the test left unsaid takes its rights' type.
    if (err instanceof WrongTypeRightsError) {
      if (retype(err.rights)) {
        return replacePorted(store, accountId, inputOf, eachKeepsItsType, retype);
      }
      const stray = new Set(err.rights.map((r) => `${r.label}::${r.riskId}`));
      const fitting = ported.rights.filter((r) => !stray.has(`${r.label}::${r.riskId}`));
      const homeless = err.rights.filter((r) => !fitting.some((f) => f.riskId === r.riskId));
      // A right of another type than its label's is a fixture error, never left out silently.
      if (!eachKeepsItsType || homeless.length > 0) {
        const wrong = eachKeepsItsType ? homeless : err.rights;
        throw new Error(
          `sortAccount: rights of another type than their label's (risk model §4.7): ${wrong
            .map((r) => `${r.riskId} (${r.level}) on ${r.label}`)
            .join(', ')}`,
          { cause: err },
        );
      }
      const own = (input: SortingInput): SortingInput => ({
        ...input,
        rights: input.rights.filter((r) => !stray.has(`${r.label}::${r.riskId}`)),
      });
      return replacePorted(store, accountId, (port) => own(inputOf(port)), false, retype);
    }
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
      macro_actions: macroActionsOf(catalog),
    },
    trustLevels,
    [],
  );
  // Still the 5.x ids: `sortAccount` ports them, after `keepMainApart` could split them.
  return rightsOfLines(lines);
}

/**
 * The rights of `rights` whose action acts on `type` (`'root'`: the plugin's root type), read
 * from the plugin's SDK 6 actions; the ids it does not declare are left to the caller, who
 * gives them to the label of their type (risk model §4.7: a label offers its type's actions).
 */
export function rightsOfType(
  rights: Readonly<Record<string, RightSpec>>,
  plugin: {
    readonly actions?: readonly { readonly id: string; readonly type: string }[];
    readonly resourceTypes?: readonly { readonly id: string; readonly parent?: string }[];
  },
  type: string,
): Record<string, RightSpec> {
  const root = plugin.resourceTypes?.find((t) => t.parent === undefined)?.id;
  const wanted = type === ROOT_LEVEL ? root : type;
  const typeOf = new Map((plugin.actions ?? []).map((a) => [a.id, a.type]));
  return Object.fromEntries(
    Object.entries(portedRights(rights)).filter(([id]) => typeOf.get(id) === wanted),
  );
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
 * The plugin's porting table, as migration 0083 froze it: each SDK 5 id that is no action any
 * more, and its successor or `tombe`. Empty for a plugin of no catalog (a test fixture).
 */
interface PortingTable {
  readonly formerIds: Readonly<Record<string, string>>;
  readonly mostPermissive: Readonly<Record<string, readonly string[]>>;
  readonly grantWith: Readonly<Record<string, readonly string[]>>;
}

const NO_TABLE: PortingTable = { formerIds: {}, mostPermissive: {}, grantWith: {} };

const FROZEN = frozen as Migration0083Inputs;

/** The porting table of a plugin, from migration 0083's frozen inputs (`porting/` is gone). */
function portingTableOf(service: string): PortingTable {
  const plugin = FROZEN.plugins[service];
  if (plugin === undefined) return NO_TABLE;
  return {
    formerIds: Object.fromEntries(
      Object.entries(plugin.formerIds).map(([id, to]) => [id, to ?? 'tombe']),
    ),
    mostPermissive: plugin.mostPermissive,
    grantWith: plugin.grantWith,
  };
}

/**
 * A qualified SDK 5 id (`vercel[prod].deploy`) through its base id (`vercel.deploy`) when its
 * plugin is ported (handbook plugin-sdk-6-porting, "Rights of merged ids": the qualifier
 * becomes a rule field or a type, never part of an action id); as written otherwise.
 */
function baseIdOf(id: string, service?: string): string {
  const match = /^([a-z0-9-]+)\[[^\]]*\](\..+)$/.exec(id);
  if (match === null) return id;
  const base = `${match[1]}${match[2]}`;
  return FROZEN.plugins[service ?? match[1] ?? ''] !== undefined ? base : id;
}

/**
 * SDK 5 rights renamed to the plugin's SDK 6 action ids (each id's service when none is given),
 * as the porting table says: a qualified id goes through its base id, an id the table drops
 * goes, ids merged into one action keep the strictest of the rights the label holds (asks when
 * one asked, the lowest quota), or the most permissive for an action the table names in
 * `most_permissive`; an action of `grant_with` is given the most permissive of its partners'
 * rights on a label holding one. Unlike the release's migration (handbook
 * plugin-sdk-6-porting, "Rights of merged ids"), an id the label does not hold does not take
 * the merged right away: a fixture's one 5.x id says what its label does, and one whose label
 * used to cover main keeps main apart (`keepMainApart`). The migration's own tests prove that
 * merging never widens.
 */
export function portedRights(
  rights: Readonly<Record<string, RightSpec>>,
  service?: string,
): Record<string, RightSpec> {
  const out: Record<string, RightSpec> = {};
  const services = new Set<string>();
  for (const [qualified, spec] of Object.entries(rights)) {
    const id = baseIdOf(qualified, service);
    const owner = service ?? id.split('.')[0] ?? '';
    services.add(owner);
    const table = portingTableOf(owner);
    const successor = table.formerIds[id] ?? id;
    if (successor === 'tombe') continue;
    const kept = out[successor];
    out[successor] =
      kept === undefined
        ? spec
        : successor in table.mostPermissive
          ? mostPermissive(kept, spec)
          : strictest(kept, spec);
  }
  for (const owner of services) {
    for (const [action, partners] of Object.entries(portingTableOf(owner).grantWith)) {
      if (out[action] !== undefined) continue;
      const held = partners.flatMap((partner) => out[partner] ?? []);
      const [first, ...others] = held;
      if (first !== undefined) out[action] = others.reduce(mostPermissive, first);
    }
  }
  return out;
}

/**
 * github in SDK 6 keeps main apart by its label: a 5.x fixture's rights for a label covering
 * every branch, as two labels, main first. Main's write, `github.protected-branch-write` (main is
 * the default branch, GitHub 9.0.0), is the old `merge-protected` right; the other branches'
 * `github.branch-write` the old `feature-branch-write` right (none when the old id was not held).
 * The other branches' label takes every name (`name *`), so it may hold a protected branch — one
 * a push creates counts as protected until discovery lists it — and holds
 * `github.protected-branch-write` with its branch write's right, as migration 0085 gives it.
 *
 * Rights already in SDK 6 ids (`github.branch-write` held, no 5.x id): the other branches get
 * them all, main every one but the writes, unless `mainWrite` gives main its own (the old
 * `merge-protected`); never main's write by default, as 5.x without `merge-protected`.
 */
export function keepMainApart(
  rights: Readonly<Record<string, RightSpec>>,
  branches = 'every-branch',
  mainWrite?: RightSpec,
): Record<string, LabelSpec> {
  const WRITE = 'github.branch-write';
  const PROTECTED_WRITE = 'github.protected-branch-write';
  const everyBranch = (out: Record<string, RightSpec>): Record<string, RightSpec> => {
    const write = out[WRITE];
    return write === undefined || out[PROTECTED_WRITE] !== undefined
      ? out
      : { ...out, [PROTECTED_WRITE]: write };
  };
  const fiveX = 'github.feature-branch-write' in rights || 'github.merge-protected' in rights;
  if (!fiveX && WRITE in rights) {
    const { [WRITE]: _write, [PROTECTED_WRITE]: _protected, ...others } = rights;
    return {
      [MAIN_LABEL]: {
        when: ['name main'],
        rights: mainWrite === undefined ? others : { ...others, [PROTECTED_WRITE]: mainWrite },
      },
      [branches]: { when: ['name *'], rights: everyBranch({ ...rights }) },
    };
  }
  const writing = (keep: string, drop: string, as: string): Record<string, RightSpec> => {
    const out: Record<string, RightSpec> = {};
    for (const [id, spec] of Object.entries(rights)) {
      if (id === drop) continue;
      out[id === keep ? as : id] = spec;
    }
    return out;
  };
  return {
    [MAIN_LABEL]: {
      when: ['name main'],
      rights: writing('github.merge-protected', 'github.feature-branch-write', PROTECTED_WRITE),
    },
    [branches]: {
      when: ['name *'],
      rights: everyBranch(writing('github.feature-branch-write', 'github.merge-protected', WRITE)),
    },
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

function mostPermissive(a: RightSpec, b: RightSpec): RightSpec {
  const full = (spec: RightSpec) => (typeof spec === 'string' ? { gate: spec } : spec);
  const x = full(a);
  const y = full(b);
  const unbounded = x.quota === undefined || y.quota === undefined;
  return {
    gate: (x.gate ?? 'auto') === 'auto' || (y.gate ?? 'auto') === 'auto' ? 'auto' : 'approval',
    ...(unbounded ? {} : { quota: Math.max(x.quota ?? 0, y.quota ?? 0) }),
    ...(x.periodSeconds !== undefined ? { periodSeconds: x.periodSeconds } : {}),
  };
}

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
 * later), and the built-in "account" for the calls naming none, each with the `rights` of its
 * type (a right fitting neither throws). Writes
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
    eachKeepsItsType: true,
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
 * The root type the account's plugin declares, among the repository's plugins, when its labels do
 * not hold it (`labelPathsOf`: a plugin of the root type alone labels that type); none otherwise.
 */
function rootTypeOfAccount(store: Pick<Store, 'db'>, accountId: string): string | undefined {
  const service = store.db
    .prepare<[string], { service: string }>('SELECT service FROM accounts WHERE id = ?')
    .get(accountId)?.service;
  const plugin = REPOSITORY_PLUGINS.find((p) => p.id === service);
  const root = plugin ? rootTypeOf(plugin.resourceTypes)?.id : undefined;
  return root !== undefined && !labelPathsOf(plugin!).grant.includes(root) ? root : undefined;
}

/**
 * The type a fixture's labels hold when the test names none: the one type the account's labels,
 * resources or Unsorted labels name, else `item`. The type its plugin declares as the root is not
 * counted: the account keeps the root's row (cleanGoneItems never deletes it), and no label holds
 * the root. On a plugin granting one type the rules do not
 * read it (`labelLevelsOf`); a test on a plugin granting two says `level`.
 */
export function knownType(store: Pick<Store, 'db'>, accountId: string): string {
  const root = rootTypeOfAccount(store, accountId);
  const types = store.db
    .prepare<[string, string], { level: string }>(
      `SELECT level FROM labels WHERE account_id = ? AND (builtin IS NULL OR builtin = 'unsorted')
       UNION SELECT level FROM account_resources WHERE account_id = ? AND level IS NOT NULL`,
    )
    .all(accountId, accountId)
    .map((row) => row.level)
    .filter((level) => level !== root);
  if (types.length > 1) {
    throw new Error(`sortAccount: say the type its labels hold (\`level\`): ${types.join(', ')}`);
  }
  return types[0] ?? 'item';
}

/**
 * The one type a service's labels hold, as `AccountLabelsSpec.level`, read from its SDK 6
 * resource types (`labelPathsOf`); nothing on a plugin whose labels hold none or two (the test
 * says `level` then).
 */
export function levelOfService(
  registry: {
    get(
      id: string,
    ): { readonly plugin: { readonly resourceTypes?: readonly ResourceType[] } } | undefined;
  },
  service: string,
): { readonly level?: string } {
  const plugin = registry.get(service)?.plugin;
  const grant = plugin ? labelPathsOf(plugin).grant : [];
  return grant.length === 1 && grant[0] !== undefined ? { level: grant[0] } : {};
}

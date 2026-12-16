/**
 * The resource tree's start steps 3 and 4 (handbook labels-migration, "After the move: the
 * resource tree's start steps"; ADR a-plugin-declares-its-resource-tree-from-root), planned from
 * what the store holds and what the loaded plugins declare. Pure: the store applies the plan
 * (`resource-tree` repository), the dry run prints it (`report.ts`).
 *
 *   3. "open" folds into root, per account: each right of "open" lands on root, the wider of the
 *      two where both exist (`widerRight`); a mission holding "open" while it has rights, and not
 *      root, picks root. Its requests and refusals then name root, its counters go, it goes.
 *   4. Rights follow the permissions to their level, once per service and permission
 *      (`resource_tree_carries`), so a later start never undoes an owner's change:
 *        - a permission split from another (`carries_rights_of`) gets, on every label at its
 *          level holding the old one and not it, the old one's right;
 *        - a permission at root now, which the owner's labels held: root gets the widest of
 *          their rights, and every mission picking one of those labels picks root (calls that
 *          named a resource and name none now keep working). Never on an account of one
 *          resource, whose calls naming nothing go to that resource's label;
 *        - GitHub's branch protection, now on the branch's label (P714, recommendation 2):
 *          root's right is copied to every branch label holding a right to write on branches.
 *
 * Nothing is ever narrowed: a right only appears or widens, a pick is only added.
 */
import { formatRiskId, parseRiskId, ROOT_LEVEL, type RiskId } from '@vaubaan/shared';

/** A right as `label_rights` holds it. */
export interface TreeRight {
  readonly gate: 'auto' | 'approval';
  readonly quota: number;
  readonly periodSeconds: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

export interface TreeLabel {
  readonly id: string;
  readonly accountId: string;
  readonly name: string;
  /** The stored `labels.builtin`: 'account' is root (migration 0067), 'open' is folded here. */
  readonly builtin: 'account' | 'open' | null;
  readonly level: string | null;
}

export interface TreeSnapshot {
  readonly accounts: readonly { readonly id: string; readonly service: string }[];
  readonly labels: readonly TreeLabel[];
  readonly rights: readonly (TreeRight & { readonly labelId: string; readonly riskId: RiskId })[];
  /** What missions not revoked pick (`mission_labels`). */
  readonly picks: readonly { readonly missionId: string; readonly labelId: string }[];
  /** The missions not revoked that hold an "open" label (migration 0064's reading). */
  readonly holdingOpen: readonly { readonly missionId: string; readonly labelId: string }[];
  readonly missionNames: ReadonlyMap<string, string>;
  readonly accountNames: ReadonlyMap<string, string>;
  /** The resources not stale, for the accounts of one resource (`singleResourceOf`'s reading). */
  readonly liveResources: readonly { readonly accountId: string; readonly ref: string }[];
  /** The carry rules already run: `<service>|<risk id>`. */
  readonly ran: ReadonlySet<string>;
}

/** What a loaded plugin declares of its tree. */
export interface ServiceTree {
  readonly grant: readonly string[];
  /** Each catalog entry's levels: its macro-action's, the fallback's own. */
  readonly levelsOf: ReadonlyMap<RiskId, readonly string[]>;
  /** A permission → the one it carries the rights of. */
  readonly carries: ReadonlyMap<RiskId, RiskId>;
  /** `paths.singleResource`: an account of one resource sends its calls naming nothing to it. */
  readonly singleResource: boolean;
  /** Each permission's catalog label, for the report. */
  readonly names?: ReadonlyMap<RiskId, string>;
}

export type RightWhy = 'open' | 'carried' | 'moved-to-root' | 'branch-protection';

export interface RightSource {
  readonly why: RightWhy;
  readonly labelName: string;
  readonly riskId: RiskId;
}

export interface RightChange {
  readonly labelId: string;
  readonly labelName: string;
  readonly riskId: RiskId;
  readonly before: TreeRight | null;
  readonly after: TreeRight;
  /** The reason of its first source (the audit's). */
  readonly why: RightWhy;
  /** The right(s) it came from, each with its own reason. */
  readonly from: readonly RightSource[];
}

export interface PickChange {
  readonly missionId: string;
  readonly missionName: string;
  readonly labelId: string;
  readonly why: 'open' | 'moved-to-root';
  /** The labels it picked that brought root in ("open", or the labels holding the moved calls). */
  readonly through: readonly string[];
}

export interface AccountTreePlan {
  readonly accountId: string;
  readonly service: string;
  /** "open" folded into root: the ids, `rootId` null when the account had no root (open becomes it). */
  readonly fold: { readonly openId: string; readonly rootId: string | null } | null;
  readonly rights: readonly RightChange[];
  readonly picks: readonly PickChange[];
}

export interface TreePlan {
  readonly accounts: readonly AccountTreePlan[];
  /** The carry rules this pass runs, recorded so none runs twice. */
  readonly ran: readonly { readonly service: string; readonly riskId: RiskId }[];
  /** Services with accounts and no loaded plugin: step 4 waits for a start that loads it. */
  readonly waiting: readonly string[];
}

/** The right never narrower in any window than either: `auto` if either is, the larger amounts over the shorter periods. */
export function widerRight(a: TreeRight, b: TreeRight): TreeRight {
  return {
    gate: a.gate === 'auto' || b.gate === 'auto' ? 'auto' : 'approval',
    quota: Math.max(a.quota, b.quota),
    periodSeconds: Math.min(a.periodSeconds, b.periodSeconds),
    rateLimit: Math.max(a.rateLimit, b.rateLimit),
    rateWindowSeconds: Math.min(a.rateWindowSeconds, b.rateWindowSeconds),
  };
}

function sameRight(a: TreeRight | null | undefined, b: TreeRight): boolean {
  return (
    a !== null &&
    a !== undefined &&
    a.gate === b.gate &&
    a.quota === b.quota &&
    a.periodSeconds === b.periodSeconds &&
    a.rateLimit === b.rateLimit &&
    a.rateWindowSeconds === b.rateWindowSeconds
  );
}

/** GitHub's branch protection moved to the branch label (P714 recommendation 2), and the rights that call for it. */
const MOVED_TO_GRANT_LEVEL: readonly {
  readonly service: string;
  readonly riskId: RiskId;
  readonly companions: readonly RiskId[];
}[] = [
  {
    service: 'github',
    riskId: 'github.branch-protection-write',
    companions: ['github.merge-protected', 'github.feature-branch-write'],
  },
];

/** The catalog entry an explicit id names, and its environment. */
function baseOf(riskId: RiskId): { base: RiskId; env: string | null } {
  const parsed = parseRiskId(riskId);
  if (parsed === null) return { base: riskId, env: null };
  return { base: formatRiskId({ service: parsed.service, name: parsed.name }), env: parsed.env };
}

/** `base` under the environment `env` (`vercel[prod].deploy`). */
function withEnv(base: RiskId, env: string | null): RiskId {
  const parsed = parseRiskId(base);
  return parsed === null ? base : formatRiskId({ service: parsed.service, env, name: parsed.name });
}

export function planResourceTree(
  snapshot: TreeSnapshot,
  services: ReadonlyMap<string, ServiceTree>,
  /** The instance's own resources (`isSelfResource`): never the one resource of an account. */
  isSelf: (service: string, ref: string) => boolean = () => false,
): TreePlan {
  const singleAccounts = singleAccountsOf(snapshot, services, isSelf);
  const accounts: AccountTreePlan[] = [];
  const waiting = new Set<string>();
  for (const account of snapshot.accounts) {
    const plan = planAccount(snapshot, account, services.get(account.service), singleAccounts);
    if (!services.has(account.service)) waiting.add(account.service);
    if (plan.fold !== null || plan.rights.length > 0 || plan.picks.length > 0) accounts.push(plan);
  }
  // A store not moved to labels yet (an account with no label) has nothing to carry to: its
  // service's rules wait for the first start after the move, never recorded as run before it.
  const labelled = new Set(snapshot.labels.map((l) => l.accountId));
  const notMoved = new Set(
    snapshot.accounts.filter((a) => !labelled.has(a.id)).map((a) => a.service),
  );
  const ran: { service: string; riskId: RiskId }[] = [];
  for (const [service, tree] of services) {
    if (notMoved.has(service)) continue;
    for (const riskId of ruleIds(service, tree)) {
      if (!snapshot.ran.has(`${service}|${riskId}`)) ran.push({ service, riskId });
    }
  }
  return { accounts, ran, waiting: [...waiting].sort() };
}

/** The accounts of one live resource that is not the instance's own, on a plugin declaring it. */
function singleAccountsOf(
  snapshot: TreeSnapshot,
  services: ReadonlyMap<string, ServiceTree>,
  isSelf: (service: string, ref: string) => boolean,
): Set<string> {
  const single = new Set<string>();
  for (const account of snapshot.accounts) {
    if (services.get(account.service)?.singleResource !== true) continue;
    const live = snapshot.liveResources.filter((r) => r.accountId === account.id);
    if (live.length === 1 && !isSelf(account.service, live[0]!.ref)) single.add(account.id);
  }
  return single;
}

/** The permissions step 4 carries rights to, for one service: each runs once. */
function ruleIds(service: string, tree: ServiceTree): RiskId[] {
  const ids = new Set<RiskId>(tree.carries.keys());
  for (const [riskId, levels] of tree.levelsOf) if (levels.includes(ROOT_LEVEL)) ids.add(riskId);
  for (const moved of MOVED_TO_GRANT_LEVEL) if (moved.service === service) ids.add(moved.riskId);
  return [...ids].sort();
}

function planAccount(
  snapshot: TreeSnapshot,
  account: { readonly id: string; readonly service: string },
  tree: ServiceTree | undefined,
  singleAccounts: ReadonlySet<string>,
): AccountTreePlan {
  const labels = snapshot.labels.filter((l) => l.accountId === account.id);
  const open = labels.find((l) => l.builtin === 'open');
  const rootRow = labels.find((l) => l.builtin === 'account');
  const root = rootRow ?? open;
  const nameOf = new Map(labels.map((l) => [l.id, l.builtin === null ? l.name : 'root']));
  // The rights as they stand, label by label, the plan's changes written in as it goes.
  const held = new Map<string, Map<RiskId, TreeRight>>();
  for (const label of labels) held.set(label.id, new Map());
  for (const r of snapshot.rights) held.get(r.labelId)?.set(r.riskId, r);
  const picked = new Map<string, Set<string>>();
  for (const p of snapshot.picks) {
    if (!nameOf.has(p.labelId)) continue;
    const set = picked.get(p.missionId) ?? new Set<string>();
    set.add(p.labelId);
    picked.set(p.missionId, set);
  }
  const rights: RightChange[] = [];
  const picks: PickChange[] = [];
  const write = (
    labelId: string,
    riskId: RiskId,
    right: TreeRight,
    why: RightWhy,
    fromLabel: string,
    fromRisk: RiskId,
  ) => {
    const from: readonly RightSource[] = [{ why, labelName: fromLabel, riskId: fromRisk }];
    const mine = held.get(labelId);
    if (!mine) return;
    const before = mine.get(riskId) ?? null;
    const after = before === null ? right : widerRight(before, right);
    if (sameRight(before, after)) return;
    mine.set(riskId, after);
    const existing = rights.findIndex((c) => c.labelId === labelId && c.riskId === riskId);
    const change: RightChange = {
      labelId,
      labelName: nameOf.get(labelId) ?? labelId,
      riskId,
      before: existing >= 0 ? rights[existing]!.before : before,
      after,
      why: existing >= 0 ? rights[existing]!.why : why,
      from: existing >= 0 ? [...rights[existing]!.from, ...from] : from,
    };
    if (existing >= 0) rights[existing] = change;
    else rights.push(change);
  };
  const pickRoot = (missionId: string, why: PickChange['why'], through: readonly string[]) => {
    if (root === undefined) return;
    const mine = picked.get(missionId) ?? new Set<string>();
    if (mine.has(root.id)) {
      const earlier = picks.find((p) => p.missionId === missionId);
      if (earlier)
        picks[picks.indexOf(earlier)] = {
          ...earlier,
          through: [...new Set([...earlier.through, ...through])],
        };
      return;
    }
    mine.add(root.id);
    picked.set(missionId, mine);
    picks.push({
      missionId,
      missionName: snapshot.missionNames.get(missionId) ?? missionId,
      labelId: root.id,
      why,
      through,
    });
  };

  // Step 3: "open" folds into root.
  let fold: AccountTreePlan['fold'] = null;
  if (open !== undefined) {
    fold = { openId: open.id, rootId: rootRow?.id ?? null };
    const openRights = held.get(open.id) ?? new Map<RiskId, TreeRight>();
    if (rootRow !== undefined) {
      for (const [riskId, right] of openRights) {
        write(rootRow.id, riskId, right, 'open', open.name, riskId);
      }
    }
    if (openRights.size > 0) {
      for (const h of snapshot.holdingOpen) {
        if (h.labelId === open.id) pickRoot(h.missionId, 'open', ['open']);
      }
    }
  }

  // Step 4: rights follow the permissions to their level.
  if (tree !== undefined && root !== undefined) {
    const levelOf = (label: TreeLabel): string | null => {
      if (label.id === root.id) return ROOT_LEVEL;
      if (label.level !== null && tree.grant.includes(label.level)) return label.level;
      return tree.grant.length === 1 ? (tree.grant[0] ?? null) : null;
    };
    // A label whose level is unset on two grant levels sits at one of them, never at root.
    const isAt = (label: TreeLabel, levels: readonly string[]) => {
      const level = levelOf(label);
      return level === null ? levels.some((l) => l !== ROOT_LEVEL) : levels.includes(level);
    };
    const notRan = (riskId: RiskId) => !snapshot.ran.has(`${account.service}|${riskId}`);
    const users = labels.filter((l) => l.builtin === null);
    const atLevel = [...users, ...(rootRow ? [rootRow] : [])];
    // Rights held under any environment of `base` on `label`.
    const variants = (labelId: string, base: RiskId) =>
      [...(held.get(labelId) ?? new Map<RiskId, TreeRight>())].filter(
        ([id]) => baseOf(id).base === base,
      );

    // A split permission gets the rights of the one it was split from, at its level.
    for (const [riskId, from] of tree.carries) {
      if (!notRan(riskId)) continue;
      const levels = tree.levelsOf.get(riskId) ?? [];
      for (const label of atLevel) {
        if (!isAt(label, levels)) continue;
        for (const [oldId, right] of variants(label.id, from)) {
          const newId = withEnv(riskId, baseOf(oldId).env);
          if (held.get(label.id)?.has(newId)) continue;
          write(label.id, newId, right, 'carried', nameOf.get(label.id) ?? label.id, oldId);
        }
      }
    }

    // A permission at root now that the owner's labels held: root decides those calls.
    if (rootRow !== undefined && !singleAccounts.has(account.id)) {
      for (const [riskId, levels] of tree.levelsOf) {
        if (!levels.includes(ROOT_LEVEL) || !notRan(riskId)) continue;
        const sources = [riskId, ...(tree.carries.has(riskId) ? [tree.carries.get(riskId)!] : [])];
        for (const label of users) {
          if (isAt(label, levels)) continue;
          const found = sources.flatMap((base) => variants(label.id, base));
          if (found.length === 0) continue;
          for (const [heldId, right] of found) {
            const newId = withEnv(riskId, baseOf(heldId).env);
            write(rootRow.id, newId, right, 'moved-to-root', label.name, heldId);
          }
          for (const [missionId, set] of picked) {
            if (set.has(label.id)) pickRoot(missionId, 'moved-to-root', [label.name]);
          }
        }
      }
    }

    // GitHub's branch protection: root's right goes to the branch labels that write on branches.
    for (const moved of MOVED_TO_GRANT_LEVEL) {
      if (moved.service !== account.service || !notRan(moved.riskId) || rootRow === undefined) {
        continue;
      }
      const levels = tree.levelsOf.get(moved.riskId) ?? [];
      for (const [rootId, right] of variants(rootRow.id, moved.riskId)) {
        for (const label of users) {
          if (!isAt(label, levels)) continue;
          if (!moved.companions.some((c) => variants(label.id, c).length > 0)) continue;
          if (held.get(label.id)?.has(rootId)) continue;
          write(label.id, rootId, right, 'branch-protection', 'root', rootId);
        }
      }
    }
  }

  return { accountId: account.id, service: account.service, fold, rights, picks };
}

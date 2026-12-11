import { assertKnownRiskIds } from '../../catalog-index.ts';
import { isUnlabelled } from '../../../../lib/labels/labels.ts';
import { brokenRules, type LabelledItem } from '../../../../lib/labels/labels.ts';
import { InvariantError, NotFoundError, RuleBrokenError } from '../../errors.ts';
import type {
  MissionAccountInput,
  MissionPolicyEntry,
  MissionPolicyLineInput,
  MissionHoldingInput,
} from '../../types.ts';
import type { RepoContext } from '../context.ts';
import { createLabelReads } from '../labels.ts';
import { isRiskOfService } from './rows.ts';

/** An account of a write, with its holdings and their lines. */
export interface ResolvedAccountInput {
  readonly accountId: string;
  readonly holdings: readonly MissionHoldingInput[];
}

/** A holding of a write whose label was found among the account's (`assertAccountSelections`). */
export interface CheckedSetInput extends MissionHoldingInput {
  /** The id of the label it holds now and later; `null` for none (named items, or unlabelled). */
  readonly labelId: string | null;
  /** It holds the account's unlabelled items, now and later (`UNLABELLED`, migration 0054). */
  readonly unlabelled: boolean;
}

/** An account of a write whose holdings were checked. */
export interface CheckedAccountInput {
  readonly accountId: string;
  readonly holdings: readonly CheckedSetInput[];
}

/**
 * The accounts of a write with their holdings: an account given with its selection
 * directly becomes one holding with the `policy` lines of its service. A line no
 * account of that shape is for is refused.
 */
export function resolveAccountInputs(
  ctx: RepoContext,
  accounts: readonly MissionAccountInput[],
  policy: readonly MissionPolicyLineInput[] = [],
): ResolvedAccountInput[] {
  const serviceOf = ctx.db.prepare<[string], { service: string }>(
    'SELECT service FROM accounts WHERE id = ?',
  );
  const placed = new Set<MissionPolicyLineInput>();
  const resolved = accounts.map((c): ResolvedAccountInput => {
    if ('holdings' in c) return { accountId: c.accountId, holdings: c.holdings };
    const service = serviceOf.get(c.accountId)?.service;
    if (service === undefined) throw new NotFoundError('account', c.accountId);
    const lines = policy.filter((line) => isRiskOfService(line.riskId, service));
    for (const line of lines) placed.add(line);
    return {
      accountId: c.accountId,
      holdings: [
        {
          resourceIds: c.resourceIds,
          ...(c.label !== undefined ? { label: c.label } : {}),
          ...(c.trustLevels ? { trustLevels: c.trustLevels } : {}),
          policy: lines,
        },
      ],
    };
  });
  const unplaced = policy.filter((line) => !placed.has(line));
  if (unplaced.length > 0) {
    throw new InvariantError(
      `policy line(s) ${unplaced.map((l) => l.riskId).join(', ')} name no account of the mission`,
    );
  }
  return resolved;
}

/**
 * Every account carries at least one holding; each holding a label of that account,
 * held now and later, and/or items of that account named one by one. An item is named
 * in one holding of its account only, a label held by one only. What the holdings of
 * an account hold together never breaks a rule of the account (spec §0 Rule):
 * `RuleBrokenError`, with the picker's sentence, whatever the client. Returns the
 * holdings with the id of their label.
 *
 * `settled`: the accounts whose holdings an edit leaves exactly as stored. Their items are
 * not looked up again and their rules not read again: what they held before the edit
 * they hold after it, and a rule they break since (added later, an item relabelled) is
 * refused at each call (`rule_broken`), never at the save of an edit that moves
 * something else (intent scope-a-mission-with-my-own-labels).
 */
export function assertAccountSelections(
  ctx: RepoContext,
  accounts: readonly ResolvedAccountInput[],
  settled: ReadonlySet<string> = new Set(),
): CheckedAccountInput[] {
  if (accounts.length === 0) {
    throw new InvariantError('a mission carries at least one account');
  }
  const labelReads = createLabelReads(ctx.db);
  const resourceOf = ctx.db.prepare<
    [string],
    { account_id: string; ref: string; display_name: string }
  >('SELECT account_id, ref, display_name FROM account_resources WHERE id = ?');
  const seenAccounts = new Set<string>();
  return accounts.map((c): CheckedAccountInput => {
    if (seenAccounts.has(c.accountId)) {
      throw new InvariantError(`account ${c.accountId} is listed twice`);
    }
    seenAccounts.add(c.accountId);
    if (c.holdings.length === 0) {
      throw new InvariantError(`account ${c.accountId}: holds nothing`);
    }
    const isSettled = settled.has(c.accountId);
    const seenResources = new Set<string>();
    const seenSets = new Set<string>();
    const seenLabels = new Set<string>();
    let seenUnlabelled = false;
    const items: LabelledItem[] = [];
    const holdings = c.holdings.map((set): CheckedSetInput => {
      if (set.id !== undefined) {
        if (seenSets.has(set.id)) {
          throw new InvariantError(`holding ${set.id} is listed twice`);
        }
        seenSets.add(set.id);
      }
      for (const resourceId of set.resourceIds) {
        if (seenResources.has(resourceId)) {
          throw new InvariantError(
            `resource ${resourceId} is named twice on account ${c.accountId}`,
          );
        }
        seenResources.add(resourceId);
        if (isSettled) continue;
        const owner = resourceOf.get(resourceId);
        if (!owner) throw new NotFoundError('account_resource', resourceId);
        if (owner.account_id !== c.accountId) {
          throw new InvariantError(
            `resource ${resourceId} does not belong to account ${c.accountId}`,
          );
        }
        items.push({ id: resourceId, ref: owner.ref, displayName: owner.display_name });
      }
      const label = set.label ?? null;
      if (label === null) return { ...set, labelId: null, unlabelled: false };
      if (isUnlabelled(label)) {
        if (seenUnlabelled) {
          throw new InvariantError(`account ${c.accountId}: the unlabelled items are held twice`);
        }
        seenUnlabelled = true;
        return { ...set, labelId: null, unlabelled: true };
      }
      const labelId = labelReads.labelIdOf(c.accountId, label);
      if (labelId === null) {
        throw new InvariantError(`account ${c.accountId} has no label "${label}"`);
      }
      if (seenLabels.has(label)) {
        throw new InvariantError(`account ${c.accountId}: the label "${label}" is held twice`);
      }
      seenLabels.add(label);
      return { ...set, labelId, unlabelled: false };
    });
    if (isSettled) return { accountId: c.accountId, holdings };
    const [broken] = brokenRules(
      { labels: [...seenLabels], items },
      labelReads.labelsOf(c.accountId),
      labelReads.rulesOf(c.accountId),
    );
    if (broken !== undefined) throw new RuleBrokenError(c.accountId, broken.sentence, broken.held);
    return { accountId: c.accountId, holdings };
  });
}

function validateLines(
  ctx: RepoContext,
  lines: readonly MissionPolicyLineInput[],
  where: string,
): void {
  const ids = lines.map((p) => p.riskId);
  if (new Set(ids).size !== ids.length) {
    throw new InvariantError(`duplicate risk id in the policy of ${where}`);
  }
  assertKnownRiskIds(ctx.catalog, ids);
  for (const entry of lines) {
    if (!Number.isInteger(entry.quota) || entry.quota < 0) {
      throw new InvariantError(`quota must be a non-negative integer (${entry.riskId})`);
    }
    if (!Number.isInteger(entry.rateLimit) || entry.rateLimit < 0) {
      throw new InvariantError(`rate limit must be a non-negative integer (${entry.riskId})`);
    }
    if (!Number.isInteger(entry.rateWindowSeconds) || entry.rateWindowSeconds <= 0) {
      throw new InvariantError(`rate window must be a positive integer (${entry.riskId})`);
    }
  }
}

/** Every line of every set, checked; a line of one set appears once in it. */
export function validateSets(ctx: RepoContext, accounts: readonly ResolvedAccountInput[]): void {
  for (const c of accounts) {
    for (const [index, set] of c.holdings.entries()) {
      validateLines(ctx, set.policy, `holding ${index + 1} of account ${c.accountId}`);
    }
  }
}

/** A flat policy whose lines name sets: each (set, risk) once, each set one of `sets`. */
export function validateFlatPolicy(
  ctx: RepoContext,
  policy: readonly MissionPolicyEntry[],
  sets: ReadonlySet<string>,
): void {
  const keys = policy.map((p) => `${p.holdingId}\n${p.riskId}`);
  if (new Set(keys).size !== keys.length) throw new InvariantError('duplicate line in policy');
  for (const line of policy) {
    if (!sets.has(line.holdingId)) {
      throw new InvariantError(`holding ${line.holdingId} is not one of the mission's`);
    }
  }
  validateLines(
    ctx,
    policy
      .map(({ holdingId: _set, ...line }) => line)
      .filter((line, i, all) => all.findIndex((other) => other.riskId === line.riskId) === i),
    'the mission',
  );
}

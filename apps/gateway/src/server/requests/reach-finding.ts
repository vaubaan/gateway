/**
 * Where the reader's own accounts hold the resource a "reach this resource" cites (spec §3.4;
 * ADR a-refused-resource-raises-one-reach-request-telling-nothing-of-it): the account the agent
 * named alone, if it named one; else the reader's accounts the mission holds first (reached on
 * any of them wins), then the others, each offered when several list it, none picked.
 */
import type { SortingRequests } from '../accounts/sorting-requests';
import type { AccountRecord, MissionRecord, RequestRecord } from '../store/types';
import type { ReachFinding, ReachFound } from './request-shapes';

export async function findReach(
  sorting: Pick<SortingRequests, 'findOnAccounts'>,
  accounts: readonly AccountRecord[],
  request: Pick<RequestRecord, 'accountId'>,
  mission: Pick<MissionRecord, 'accounts'>,
  ref: string,
): Promise<ReachFinding> {
  const findOn = async (ids: readonly string[]): Promise<ReachFound[]> =>
    (await sorting.findOnAccounts(ids, ref)).map((f) => foundOf(f, mission));
  const held = new Set(mission.accounts.map((c) => c.accountId));
  const ids = accounts.map((a) => a.id);
  if (request.accountId !== null) {
    const [named] = await findOn(ids.filter((id) => id === request.accountId));
    return named ?? { kind: 'not-found' };
  }
  const inMission = await findOn(ids.filter((id) => held.has(id)));
  const first = inMission.find((f) => f.kind === 'reached') ?? inMission[0];
  if (first) return first;
  const outside = await findOn(ids.filter((id) => !held.has(id)));
  if (outside.length > 1) return { kind: 'choose', candidates: outside };
  return outside[0] ?? { kind: 'not-found' };
}

/** Where one of the reader's accounts holds the resource, against what the mission holds. */
function foundOf(
  found: { readonly account: AccountRecord; readonly facts: ReachFound['facts'] },
  mission: Pick<MissionRecord, 'accounts'>,
): ReachFound {
  const placed = found.facts.placed;
  const held =
    placed !== null &&
    mission.accounts.some(
      (c) => c.accountId === found.account.id && c.labelIds.includes(placed.id),
    );
  return {
    kind: held ? 'reached' : placed ? 'label' : 'unsorted',
    account: { id: found.account.id, name: found.account.displayName },
    facts: found.facts,
  };
}

/**
 * The requests the risk stage's refusals raise (spec §3.3 bis, §3.4, risk model §8):
 *
 *   - `action-not-granted`, an action the call needs is not in the rights of a label the
 *     mission holds: a "grant this action" request; a yes gives the label the right, for every
 *     mission that holds it;
 *   - `label-not-in-mission` on a call acting on the account as a whole while the mission does
 *     not hold its built-in label root: an "add this label" request for root.
 *
 * The request goes to the users of that label's account and the refusal carries its URL. An
 * open one for the same subject is reused; past the daily cap none is raised and the refusal
 * says so.
 *
 * Wraps the risk stage: the stage decides, this raises the request. The request names what the
 * gateway read off the refused parts — each action missing in the label its part landed in
 * (`missing_by_set`), one line each — never what the agent says. A call reaching several labels
 * raises one request listing every missing line, whether it is refused in one of its labels or
 * in several; a yes grants them all at once. On the account's one resource without naming the
 * label (the stage words itself), or on one of the instance's own resources, nothing is asked.
 */
import {
  GRANT_ADVICE,
  fingerprintArguments,
  requestCappedSentence,
  requestRaisedSentence,
  type CallVerdict,
  type RiskStage,
} from '@vaubaan/gateway-core';
import type { RiskId } from '@vaubaan/shared';

import { isSelfResource, type InstanceConfig, type SelfResource } from '../config';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import { requestUrl } from '../requests/url';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import type { SortingLabelRecord } from '../store/repositories/account-sorting';
import { DAILY_CAP } from '../store/repositories/request-raise';
import { JUST_CREATED_SENTENCE } from './reach-ask';

export interface GrantAskDeps {
  readonly store: Pick<Store, 'accountSorting' | 'requests'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** Where a request's URL points, and how long a request stays open. */
  readonly config: Pick<InstanceConfig, 'publicUrl' | 'requests'>;
  readonly clock: Clock;
  /** Rings the lit bells of the account when a request is opened; default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
  /**
   * Whether a creating call of the mission recorded the resource on the account and the
   * discovery that reads its facts has not run yet (`DiscoveryAfterCall.awaits`).
   */
  readonly awaitingDiscovery: (missionId: string, accountId: string, ref: string) => boolean;
}

/** How a refusal names the built-in label root. */
const ROOT_NAME = 'root';

type Denied = Extract<CallVerdict, { kind: 'deny' }>;

/** One line a grant would add: an action missing in the label its part landed in. */
interface MissingLine {
  readonly label: SortingLabelRecord;
  /** How the refusal names the label. */
  readonly name: string;
  readonly riskId: RiskId;
}

/**
 * The lines a grant would add: each action missing in each label the call was refused in, in
 * the order of the mission's holdings (`missing_by_set`), on labels the account still has.
 * Empty: nothing to ask, or a label that left the account since the call was judged.
 */
function missingLines(verdict: Denied, labels: readonly SortingLabelRecord[]): MissingLine[] {
  const lines: MissingLine[] = [];
  for (const set of verdict.missing_by_set ?? []) {
    const label = labels.find((l) => l.id === set.holding_id);
    if (!label) return [];
    const name = label.builtin === 'root' ? ROOT_NAME : label.name;
    for (const riskId of set.missing_risks) lines.push({ label, name, riskId });
  }
  return lines;
}

/** "The action 'x' is not in the rights of the label "a"; nor 'y' in "b"" of the account. */
function whereSentence(lines: readonly MissingLine[], account: string): string {
  const [first, ...rest] = lines;
  if (!first) return '';
  if (rest.length === 0) {
    return `The action '${first.riskId}' is not in the rights of the label "${first.name}" of account '${account}'.`;
  }
  const each = lines.map((l) => `'${l.riskId}' in "${l.name}"`).join(', ');
  return `These actions are not in the rights of their labels of account '${account}': ${each}.`;
}

export function withGrantAsk(stage: RiskStage, deps: GrantAskDeps): RiskStage {
  return {
    async evaluate(ctx, call, target) {
      const verdict = await stage.evaluate(ctx, call, target);
      if (verdict.kind !== 'deny') return verdict;
      if (verdict.code === 'label-not-in-mission') {
        return verdict.missing_root === true ? askRoot(deps, ctx, call, target, verdict) : verdict;
      }
      if (verdict.missing_risks.length === 0) return verdict;
      const { account, resource } = target;
      // The instance's own resources are never asked for.
      if (resource && isSelfResource(deps.selfResources, account.service, resource.ref)) {
        return verdict;
      }
      const lines = missingLines(verdict, deps.store.accountSorting.sortingOf(account.id).labels);
      const [first] = lines;
      if (!first) return verdict;
      // The refusal's `label` field names the first label asked; the hint names every one.
      const name = first.name;
      // A resource this mission just created is held where its facts put it only once the
      // discovery that reads them has run (GitHub: a new branch counts as protected till
      // then): asking now would grant the label it sits in for the moment, main's maybe.
      const justCreated = verdict.parts?.some(
        (part) =>
          lines.some((line) => part.label === line.name || part.label === line.label.name) &&
          deps.awaitingDiscovery(ctx.mission.id, account.id, part.resource),
      );
      if (justCreated === true) {
        return {
          ...verdict,
          hint: verdict.hint.includes(GRANT_ADVICE)
            ? verdict.hint.replace(GRANT_ADVICE, JUST_CREATED_SENTENCE)
            : `${verdict.hint} ${JUST_CREATED_SENTENCE}`,
          request: { request_id: null, request_url: null, label: name },
        };
      }
      const now = deps.clock.now();
      const raised = await deps.store.requests.raise({
        missionId: ctx.mission.id,
        sort: 'grant-action',
        accountId: account.id,
        labelId: first.label.id,
        riskId: first.riskId,
        riskIds: [...new Set(lines.map((line) => line.riskId))],
        lines: lines.map((line) => ({ holdingId: line.label.id, riskId: line.riskId })),
        tool: call.tool,
        fingerprint: fingerprintArguments(call.args),
        expiresAt: new Date(
          now.getTime() + deps.config.requests.expirySeconds * 1000,
        ).toISOString(),
      });
      const where = whereSentence(lines, account.display_name);
      const several = lines.length > 1;
      if (raised.status === 'capped') {
        return {
          ...verdict,
          hint: `${verdict.hint} ${where} ${requestCappedSentence(DAILY_CAP)}`,
          request: { request_id: null, request_url: null, label: name },
        };
      }
      const { record } = raised;
      // After the request is written; the users its bells ring hear of a new one only.
      if (raised.opened) {
        (deps.notifications ?? NO_NOTIFICATIONS).requestOpened({
          requestId: record.id,
          missionId: ctx.mission.id,
          request: 'grant-action',
          tool: call.tool,
        });
      }
      const url = requestUrl(deps.config.publicUrl, record.id);
      return {
        ...verdict,
        hint: `${verdict.hint} ${where} ${requestRaisedSentence({
          asked: several
            ? 'One request to grant each of those actions to its label'
            : 'A request to grant that action to the label',
          yes: several
            ? 'a user of the account may grant them, for every mission that holds those labels'
            : 'a user of the account may grant it, for every mission that holds the label',
          url,
        })}`,
        request: { request_id: record.id, request_url: url, label: name },
      };
    },
  };
}

/** "Add this label" for the account's built-in label root, which the call needs. */
async function askRoot(
  deps: GrantAskDeps,
  ctx: Parameters<RiskStage['evaluate']>[0],
  call: Parameters<RiskStage['evaluate']>[1],
  target: Parameters<RiskStage['evaluate']>[2],
  verdict: Denied,
): Promise<CallVerdict> {
  const { account } = target;
  if (account.hosts_instance === true) return verdict;
  const root = deps.store.accountSorting
    .sortingOf(account.id)
    .labels.find((l) => l.builtin === 'root');
  if (!root) return verdict;
  const now = deps.clock.now();
  const raised = await deps.store.requests.raise({
    missionId: ctx.mission.id,
    sort: 'add-label',
    accountId: account.id,
    labelId: root.id,
    tool: call.tool,
    fingerprint: fingerprintArguments(call.args),
    arguments: call.args,
    expiresAt: new Date(now.getTime() + deps.config.requests.expirySeconds * 1000).toISOString(),
  });
  const where = `The label "${ROOT_NAME}" of account '${account.display_name}' is not in this mission.`;
  if (raised.status === 'capped') {
    return {
      ...verdict,
      hint: `${verdict.hint} ${where} ${requestCappedSentence(DAILY_CAP)}`,
      request: { request_id: null, request_url: null, label: ROOT_NAME },
    };
  }
  const { record } = raised;
  if (raised.opened) {
    (deps.notifications ?? NO_NOTIFICATIONS).requestOpened({
      requestId: record.id,
      missionId: ctx.mission.id,
      request: 'add-label',
      tool: call.tool,
    });
  }
  const url = requestUrl(deps.config.publicUrl, record.id);
  return {
    ...verdict,
    hint: `${verdict.hint} ${where} ${requestRaisedSentence({
      asked: 'A request to add that label',
      yes: 'a user of the account who reaches the mission may add the label to the mission',
      url,
    })}`,
    request: { request_id: record.id, request_url: url, label: ROOT_NAME },
  };
}

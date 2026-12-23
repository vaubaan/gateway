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
 * gateway read off the refused part — the label it was judged in and the first action missing
 * there — never what the agent says. A call reaching several labels is asked for only when it
 * is refused in more than one, and then for the first of them alone (`missing_by_set`); refused
 * in exactly one of its labels, or on the account's one resource without naming the label (the
 * stage words itself), or on one of the instance's own resources, nothing is asked.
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

/**
 * The label and action a grant would add: the first candidate set the call was refused in, its
 * first missing action. A call judged against one set names it in `holding_ids`.
 */
function missingLine(verdict: Denied): { labelId: string; riskId: RiskId } | null {
  const [only] = verdict.holding_ids ?? [];
  const sets =
    verdict.missing_by_set ??
    (only !== undefined && verdict.holding_ids?.length === 1
      ? [{ holding_id: only, missing_risks: verdict.missing_risks }]
      : []);
  for (const set of sets) {
    const [riskId] = set.missing_risks;
    if (riskId !== undefined) return { labelId: set.holding_id, riskId };
  }
  return null;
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
      const missing = missingLine(verdict);
      if (!missing) return verdict;
      const label = deps.store.accountSorting
        .sortingOf(account.id)
        .labels.find((l) => l.id === missing.labelId);
      if (!label) return verdict;
      const name = label.builtin === 'root' ? ROOT_NAME : label.name;
      // A resource this mission just created is held where its facts put it only once the
      // discovery that reads them has run (GitHub: a new branch counts as protected till
      // then): asking now would grant the label it sits in for the moment, main's maybe.
      const justCreated = verdict.parts?.some(
        (part) =>
          (part.label === name || part.label === label.name) &&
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
        labelId: label.id,
        riskId: missing.riskId,
        lines: [{ holdingId: label.id, riskId: missing.riskId }],
        tool: call.tool,
        fingerprint: fingerprintArguments(call.args),
        expiresAt: new Date(
          now.getTime() + deps.config.requests.expirySeconds * 1000,
        ).toISOString(),
      });
      const where = `The action '${missing.riskId}' is not in the rights of the label "${name}" of account '${account.display_name}'.`;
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
          asked: 'A request to grant that action to the label',
          yes: 'a user of the account may grant it, for every mission that holds the label',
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

/**
 * One more action (spec §3.3 bis, §3.4): a call refused `risk-not-accepted` because an action it
 * needs is not in the rights of a label the mission holds raises a "grant this action" request,
 * whose URL the refusal carries. The request goes to the users of that label's account; a yes
 * gives the label the right, for every mission that holds it. An open one for the same label and
 * action is reused; past the daily cap none is raised and the refusal says so.
 *
 * Wraps the risk stage: the stage decides, this raises the request. The request names what the
 * gateway read off the refused part — the label it was judged in and the first action missing
 * there — never what the agent says. Nothing is asked when no action is missing (a call reaching
 * a label the mission does not hold, which the stage words itself), nor for one of the
 * instance's own resources.
 */
import {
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

export interface GrantAskDeps {
  readonly store: Pick<Store, 'accountSorting' | 'requests'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** Where a request's URL points, and how long a request stays open. */
  readonly config: Pick<InstanceConfig, 'publicUrl' | 'requests'>;
  readonly clock: Clock;
  /** Rings the lit bells of the account when a request is opened; default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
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
      if (verdict.kind !== 'deny' || verdict.missing_risks.length === 0) return verdict;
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

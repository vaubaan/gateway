/**
 * "Put staging-api in staging?" (risk model §4.7 "Future resources"; intent "Choose what
 * becomes of a resource a rule will match later"): a resource a rule's `approval` held out
 * when it first appeared waits for a validator of its account. The `asked` hold is the
 * request: listed wherever a validator looks for what waits (the Requests badge, "Waiting for
 * you", Now), answered on the account's rules page. A yes deletes the hold, so the rules place
 * the resource from the next call; a no keeps it `refused`, never asked again. Each answer is
 * audited, naming the validator. Read-only but for the answer.
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import type { AccountValidators, Subject } from '../authority';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import { accountLabelsPath } from './handlers';

/** One resource waiting for a validator's yes. */
export interface PlacementAsk {
  readonly account_id: string;
  readonly account_name: string;
  readonly resource_ref: string;
  readonly resource_name: string;
  readonly label: string;
  /** The rule that held it out, as it read then. */
  readonly rule: string;
  readonly since: string;
  /** Where it is answered: the account's rules page, at the resource. */
  readonly href: string;
}

export type PlacementAnswer =
  | { readonly ok: true; readonly placed: boolean }
  | { readonly ok: false; readonly reason: 'not-found' | 'not-validator' | 'already-answered' };

export interface PlacementAsksDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'resourceHolds'>;
  readonly validators: Pick<AccountValidators, 'isValidator' | 'accountsAnsweredBy'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export class PlacementAsks {
  constructor(private readonly deps: PlacementAsksDeps) {}

  /** The resources waiting for `user`'s yes, oldest first: those of the accounts they answer. */
  async waitingFor(user: Subject): Promise<PlacementAsk[]> {
    const accounts = await this.deps.validators.accountsAnsweredBy(user);
    const asks: PlacementAsk[] = [];
    for (const hold of this.deps.store.resourceHolds.askedOf(accounts)) {
      const account = await this.deps.store.accounts.getById(hold.accountId);
      const resource = (await this.deps.store.accounts.listResources(hold.accountId)).find(
        (r) => r.id === hold.resourceId,
      );
      if (!account || !resource || resource.staleSince !== null) continue;
      const label = this.deps.store.accountSorting
        .sortingOf(hold.accountId)
        .labels.find((l) => l.id === hold.labelId);
      asks.push({
        account_id: account.id,
        account_name: account.displayName,
        resource_ref: resource.ref,
        resource_name: resource.displayName,
        label: label?.name ?? hold.labelId,
        rule: hold.ruleSentence,
        since: hold.createdAt,
        href: `${accountLabelsPath(account.id)}#held-${encodeURIComponent(resource.ref)}`,
      });
    }
    return asks;
  }

  /**
   * A validator's answer for one resource of the account: refused for someone who does not
   * answer the account's requests, for a resource with no asked hold (answered already, its
   * label deleted, never held). Nothing is written then.
   */
  async answer(
    user: Subject,
    accountId: string,
    resourceRef: string,
    yes: boolean,
  ): Promise<PlacementAnswer> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account) return { ok: false, reason: 'not-found' };
    if (!(await this.deps.validators.isValidator(user, account))) {
      return { ok: false, reason: 'not-validator' };
    }
    const resource = (await this.deps.store.accounts.listResources(accountId)).find(
      (r) => r.ref === resourceRef,
    );
    const hold = resource ? this.deps.store.resourceHolds.get(resource.id) : null;
    if (!resource || !hold) return { ok: false, reason: 'not-found' };
    const answered = this.deps.store.resourceHolds.answer(resource.id, yes, user.id);
    if (answered === null) return { ok: false, reason: 'already-answered' };
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'resource-placement-answered',
      object: { type: 'account', id: accountId },
      before: {
        resource: resource.ref,
        state: 'asked',
        label_id: hold.labelId,
        rule: hold.ruleSentence,
      },
      after: { resource: resource.ref, placed: yes },
    });
    return { ok: true, placed: yes };
  }
}

/**
 * Issuance tells the mission editor which label has nothing to allow (intent "Leave unticked
 * in a new mission a label that grants nothing"): a label whose level the plugin gives no
 * permission, as Stripe's root, where every call names what it touches. GitHub's root offers
 * its groups, whether its owners opened them or not.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { serializeSecret } from '../../../src/server/accounts';
import stripePlugin from '@vaubaan/plugin-stripe';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';

describe('a label with nothing to allow, as issuance reads it', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it("marks Stripe's root as offering nothing, and GitHub's root, closed, as offering its groups", async () => {
    rig = await executionInstance({ plugins: [githubPlugin, stripePlugin] });
    const github = await createGithubAccount(rig.root.store, {
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
    });
    const stripe = await rig.root.store.accounts.create({
      service: 'stripe',
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'Acme billing',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { secret_key: 'rk_test_0123456789abcdefghijklmnop' },
        metadata: {},
      }),
      metadata: { fields: {} },
    });

    const context = await rig.root.missions.service.issuanceContext(rig.ada);
    const rootOf = (id: string) =>
      context.find((a) => a.id === id)?.labels.find((l) => l.builtin === 'root');
    expect(rootOf(stripe.id)).toMatchObject({ rights: [], offers_nothing: true });
    expect(rootOf(github.id)).toMatchObject({ rights: [], offers_nothing: false });
  });

  it('issues a mission with a Stripe account whose labels all have nothing to allow: no label picked, it reaches nothing', async () => {
    rig = await executionInstance({ plugins: [stripePlugin] });
    const stripe = await rig.root.store.accounts.create({
      service: 'stripe',
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'Acme billing',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { secret_key: 'rk_test_0123456789abcdefghijklmnop' },
        metadata: {},
      }),
      metadata: { fields: {} },
    });
    const draft = {
      name: 'Billing later',
      accounts: [
        { account_id: rig.account.id, labels: ['*root'] },
        { account_id: stripe.id, labels: [] },
      ],
      expires_at: null,
    };
    const preview = await rig.root.missions.service.preview(rig.ada, draft);
    expect(preview.issues).toEqual([]);
    expect(preview.notices).toContainEqual(
      expect.objectContaining({
        code: 'account-allows-nothing',
        account_id: stripe.id,
        message:
          'Nothing on account "Acme billing" can be allowed until its owners sort its resources into labels.',
      }),
    );
    const issued = await rig.root.missions.service.issue(rig.ada, draft);
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    expect(preview.resolved).toContainEqual({ account_id: stripe.id, label_ids: [] });
  });

  it('refuses a named mission holding only an unsorted Stripe account: it would reach nothing', async () => {
    rig = await executionInstance({ plugins: [stripePlugin] });
    const stripe = await rig.root.store.accounts.create({
      service: 'stripe',
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'Acme billing',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { secret_key: 'rk_test_0123456789abcdefghijklmnop' },
        metadata: {},
      }),
      metadata: { fields: {} },
    });
    const draft = {
      name: 'Billing only',
      accounts: [{ account_id: stripe.id, labels: [] }],
      expires_at: null,
    };
    const missionsBefore = (await rig.root.store.missions.listForCreator(rig.ada.id)).length;
    const preview = await rig.root.missions.service.preview(rig.ada, draft);
    expect(preview.ok).toBe(false);
    expect(preview.issues).toEqual([
      {
        code: 'reaches-nothing',
        message: 'This mission reaches nothing: add an account with a label that allows something.',
      },
    ]);
    const issued = await rig.root.missions.service.issue(rig.ada, draft);
    expect(issued.ok).toBe(false);
    expect((await rig.root.store.missions.listForCreator(rig.ada.id)).length).toBe(missionsBefore);
  });
});

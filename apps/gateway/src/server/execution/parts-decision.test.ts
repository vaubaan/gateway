/**
 * The decision on parts (risk model §8) through the risk stage, on the SDK 6 github plugin:
 * each part is judged in the label holding its resource, against that label's rights, which
 * name action ids; a call the plugin declines is `call-declined`, never sent to a catch-all.
 */
import {
  NOT_REACHED,
  type CallRequest,
  type MissionAccount,
  type MissionContext,
} from '@vaubaan/gateway-core';
import githubPlugin from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import type { AccountRecord, AccountResourceRecord } from '../store/types';
import { createRiskStage } from './risk-stage';

const registry = createRegistry([githubPlugin]);

const ACCOUNT: MissionAccount = {
  id: 'acc-gh',
  service: 'github',
  display_name: 'Ada shop',
  status: 'active',
  users: ['ada@example.com'],
  public_fields: { repository: 'ada/shop' },
} as unknown as MissionAccount;

function record(
  id: string,
  ref: string,
  level: string,
  fields: Record<string, string> | null = null,
): AccountResourceRecord {
  return {
    id,
    accountId: ACCOUNT.id,
    ref,
    labels: [],
    serviceLabel: null,
    level,
    parentRef: level === 'branch' ? 'ada/shop' : null,
    fields,
    displayName: ref.split(':').pop() ?? ref,
    discoveredAt: '2026-12-19T00:00:00.000Z',
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
  };
}

const LISTED = [
  record('r-repo', 'ada/shop', 'repository'),
  record('r-main', 'ada/shop:main', 'branch', { protection: 'protected' }),
  // Unprotected at GitHub: a write on it is branch-write, not the protected write.
  record('r-feat', 'ada/shop:feat/checkout', 'branch', { protection: 'unprotected' }),
];

const accounts = {
  getById: async () => ({ id: ACCOUNT.id, service: 'github' }) as AccountRecord,
  listResources: async () => LISTED,
};

/** A mission holding root (reading the repository) and the label "work" (reading code). */
function context(): MissionContext {
  return {
    mission: {
      id: 'm1',
      name: 'Fix',
      status: 'active',
      creator_id: 'u1',
      period: { kind: 'one-off' },
    },
    accounts: [ACCOUNT],
    resources: [
      {
        id: 'r-feat',
        account_id: ACCOUNT.id,
        service: 'github',
        ref: 'ada/shop:feat/checkout',
        displayName: 'feat/checkout',
      },
    ],
    holdings: [
      {
        id: 'l-root',
        account_id: ACCOUNT.id,
        position: 1,
        resource_ids: [],
        label: null,
        root: true,
        name: 'root',
      },
      {
        id: 'l-work',
        account_id: ACCOUNT.id,
        position: 2,
        resource_ids: ['r-feat'],
        label: null,
        name: 'work',
        places_part: (part: { resource: string }) => part.resource.startsWith('ada/shop:feat/'),
      },
    ],
    policy: [
      { holding_id: 'l-root', risk_id: 'github.read-repository' },
      { holding_id: 'l-work', risk_id: 'github.read-code' },
    ],
  } as unknown as MissionContext;
}

const call = (tool: string, args: Record<string, unknown>): CallRequest =>
  ({ tool, args, agent_label: null, client: { ip: null } }) as unknown as CallRequest;

const evaluate = (c: CallRequest) =>
  createRiskStage({ registry, accounts }).evaluate(context(), c, {
    account: ACCOUNT,
    resource: null,
  });

const read = (ref: string) =>
  call('github__get_file_contents', { owner: 'ada', repo: 'shop', path: 'a.ts', ref });

describe('the decision on parts', () => {
  it("a read on a branch of a held label, granted there, is allowed on that label's action", async () => {
    expect(await evaluate(read('feat/checkout'))).toMatchObject({
      kind: 'allow',
      risks_touched: ['github.read-code'],
      holding_ids: ['l-work'],
      parts: [
        {
          resource: 'ada/shop:feat/checkout',
          type: 'branch',
          action: 'github.read-code',
          label: 'work',
        },
      ],
    });
  });

  it('a branch the account does not list yet lands where the rules place it', async () => {
    expect(await evaluate(read('feat/new'))).toMatchObject({
      kind: 'allow',
      holding_ids: ['l-work'],
    });
  });

  it('a part on the root is judged in root', async () => {
    expect(
      await evaluate(call('github__list_branches', { owner: 'ada', repo: 'shop' })),
    ).toMatchObject({
      kind: 'allow',
      risks_touched: ['github.read-repository'],
      holding_ids: ['l-root'],
    });
  });

  it('a branch in no label the mission holds is label-not-in-mission', async () => {
    expect(await evaluate(read('main'))).toMatchObject({
      kind: 'deny',
      code: 'label-not-in-mission',
      parts: [{ resource: 'ada/shop:main', label: null }],
    });
  });

  it("an action out of the label's rights is action-not-granted", async () => {
    const write = call('github__create_or_update_file', {
      owner: 'ada',
      repo: 'shop',
      branch: 'feat/checkout',
      path: 'a.ts',
      content: 'x',
      message: 'fix',
      sha: 'a1',
    });
    expect(await evaluate(write)).toMatchObject({
      kind: 'deny',
      code: 'action-not-granted',
      missing_risks: ['github.branch-write'],
    });
  });

  it("a call the plugin declines is call-declined with the plugin's reason", async () => {
    const verdict = await evaluate(
      call('github__get_file_contents', { owner: 'e ve', repo: 'x', path: 'a' }),
    );
    expect(verdict).toMatchObject({
      kind: 'parts-declined',
      reason: "'e ve/x' is not an owner/repo name",
    });
  });

  it('a repository the account does not list is answered as one outside the mission (P852)', async () => {
    const verdict = await evaluate(
      call('github__get_file_contents', { owner: 'eve', repo: 'x', path: 'a' }),
    );
    expect(verdict).toMatchObject({
      kind: 'deny',
      code: 'label-not-in-mission',
      hint: NOT_REACHED,
    });
  });
});

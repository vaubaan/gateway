/**
 * A GitHub call that names no branch acts on the default branch discovery marks. Whether that
 * branch is outside the mission, or no branch shown is marked default at all, the agent reads the
 * same refusal (P852, Lot 7, 2026-12-23): the plugin declines an unmarked default branch as an
 * unknown branch (`unknownResource`), which the gateway answers as a branch the account lists
 * outside the mission. A refusal that told the two apart would say whether a default branch the
 * mission does not hold exists.
 *
 * Through the real execution door and the real GitHub plugin: the mission holds `feature/x`;
 * `main` is the default branch, outside the mission; then a discovery marks none.
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import { githubPlugin } from '@vaubaan/plugin-github';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { branchRef, createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { refusalShape } from '../../support/requests/rig';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const REPOSITORY = 'acme/app';
const PAT = 'github_pat_0123456789abcdefghijklmnopqrstuvwxyz';

describe('a call on the default branch, outside the mission or marked nowhere', () => {
  let instance: ExecutionInstance;
  let accountId: string;
  let mission: IssuedMission;

  beforeEach(async () => {
    instance = await executionInstance({ plugins: [githubPlugin] });
    const account = await createGithubAccount(instance.root.store, {
      firstUserId: instance.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: REPOSITORY,
      branches: ['main', 'feature/x'],
    });
    accountId = account.id;
    const issued = await instance.root.missions.service.issue(instance.ada, {
      name: 'Holds feature/x',
      accounts: [
        heldBy(
          instance.root.store,
          accountId,
          [branchRef(REPOSITORY, 'feature/x')],
          rightsAtTrustLevels(instance.root.registry.get('github')!.plugin.catalog, {
            observe: 'autonomous',
          }),
        ),
      ],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  });
  afterEach(async () => {
    await instance.close();
  });

  /** Discovery lists the same two branches, and marks neither the default one. */
  async function noBranchMarkedDefault(): Promise<void> {
    await instance.root.store.accounts.syncDiscoveredResources(
      accountId,
      ['main', 'feature/x'].map((name) => ({
        ref: branchRef(REPOSITORY, name),
        displayName: name,
        serviceLabel: null,
        level: 'branch',
        fields: { protection: 'unprotected' },
        metadata: { repository: REPOSITORY, default: false, protected: false },
      })),
    );
  }

  const refusalOf = (body: RpcBody): Record<string, unknown> => {
    expect(body.error?.data, JSON.stringify(body)).toBeDefined();
    return body.error!.data as Record<string, unknown>;
  };

  it('answers a default branch outside the mission and none marked with the same refusal, byte for byte', async () => {
    const call = { owner: 'acme', repo: 'app' };
    const outsideBody = await instance.call(mission, 'github__list_commits', call);
    await noBranchMarkedDefault();
    const unmarkedBody = await instance.call(mission, 'github__list_commits', call);

    for (const body of [outsideBody, unmarkedBody]) {
      const refusal = refusalOf(body);
      expect(refusal.code).toBe('label-not-in-mission');
      expect(String(refusal.hint).startsWith(NOT_REACHED)).toBe(true);
      expect(JSON.stringify(refusal)).not.toMatch(/\bmain\b|is not a known|default branch/);
    }
    // The same refusal, its last sentence and request URL included, the request's id aside.
    expect(refusalShape(unmarkedBody)).toBe(refusalShape(outsideBody));
  });
});

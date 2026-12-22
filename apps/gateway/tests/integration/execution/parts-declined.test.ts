/**
 * A call an SDK 6 plugin declines to split, other than on a value no resource carries, or
 * splits into no part, is answered `call-declined` (risk model §8; spec §4.1; intent "Read a
 * code and a hint when a plugin declines to split my agent's call"), never a bare protocol
 * error carrying the reason alone. Through the real execution door and the real GitHub plugin;
 * the "no part" and "failed to split" cases use the same plugin with its split replaced on one
 * path. A split that throws is answered with a fixed reason (`SPLIT_FAILED_REASON`): the
 * exception's text is not written for the agent, it goes to the record only. The SDK 5.x classifier's denial stays a structural rejection until step 17.
 *
 * Each refusal is asserted whole: the code, the tool, the account, the plugin's reason as it
 * wrote it, the host's default hint, no resource the call did not name; and the record of the
 * call says `refused` with the code `call-declined`.
 */
import { type CallAuditEntry, NO_PART_REASON, SPLIT_FAILED_REASON } from '@vaubaan/gateway-core';
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import type { AccountRecord } from '../../../src/server/store/types';
import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const READ = 'github__get_file_contents';
/**
 * A branch label's read (risk model §4.7: a label offers its type's actions);
 * `github.read-repository`, the root's, was never effective here and the mission picks no root.
 */
const reads = { 'github.read-code': 'auto' } as const;
const DEFAULT_NEXT =
  'Change what the reason names and call again, or stop this action; retrying the same call gets the same answer.';

/**
 * The GitHub plugin, its split of `READ` replaced on the path `path` alone: its examples still
 * split as they do, which the registry checks when it loads it.
 */
function splittingReadAs(
  path: string,
  split: () => ReturnType<typeof githubPlugin.parts>,
): typeof githubPlugin {
  return {
    ...githubPlugin,
    parts: (tool, args, resources, account) =>
      tool === READ && args['path'] === path
        ? split()
        : githubPlugin.parts(tool, args, resources, account),
  };
}

describe('a call an SDK 6 plugin declines to split is answered call-declined', () => {
  let rig: ExecutionInstance;
  let account: AccountRecord;
  let mission: IssuedMission;

  /** The instance's log lines, as written. */
  let logs: string[];

  async function open(plugin: typeof githubPlugin) {
    logs = [];
    rig = await executionInstance({
      plugins: [plugin],
      deps: { serviceFetch: mockFetch([]), logWrite: (_level, text) => logs.push(text) },
    });
    account = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    sortAccount(rig.root.store, account.id, {
      labels: {
        dev: { when: ['name feat/*'], rights: reads },
        prod: { when: ['name main'], rights: reads },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: account.id, labels: ['dev'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }
  afterEach(async () => {
    await rig.close();
  });

  /** The refusal the agent reads, whole, and the record of the call. */
  async function declinedOn(args: Record<string, unknown>, reason: string) {
    const body = await rig.call(mission, READ, args);
    expect(body.error?.data).toEqual({
      code: 'call-declined',
      tool: READ,
      account: { id: account.id, name: 'acme-org' },
      reason,
      hint: `The plugin of account 'acme-org' declined '${READ}': ${reason} ${DEFAULT_NEXT}`,
    });
    // No resource the call did not name: neither the account's branches nor its labels.
    for (const unnamed of ['acme/app:main', 'feat/x', 'dev', 'prod']) {
      expect(JSON.stringify(body.error)).not.toContain(unnamed);
    }
    const [entry] = await rig.root.store.audit.list({ missionId: mission.mission.id });
    expect(entry).toMatchObject({ decision: 'refused', refusal_code: 'call-declined' });
  }

  it('a decline other than on a value no resource carries: call-declined with the plugin’s reason as it wrote it', async () => {
    await open(githubPlugin);
    await declinedOn(
      { owner: 'e ve', repo: 'x', path: 'README.md', ref: 'feat/x' },
      "'e ve/x' is not an owner/repo name",
    );
  });

  it('a split into no part: call-declined naming the gap of the plugin', async () => {
    await open(splittingReadAs('no-part.md', () => ({ parts: [] })));
    await declinedOn(
      { owner: 'acme', repo: 'app', path: 'no-part.md', ref: 'feat/x' },
      NO_PART_REASON,
    );
  });

  it('a split that throws: call-declined with a fixed reason, the exception’s text in the record only', async () => {
    await open(
      splittingReadAs('throws.md', () => {
        throw new Error('boom');
      }),
    );
    const body = await rig.call(mission, READ, {
      owner: 'acme',
      repo: 'app',
      path: 'throws.md',
      ref: 'feat/x',
    });
    expect(body.error?.data).toEqual({
      code: 'call-declined',
      tool: READ,
      account: { id: account.id, name: 'acme-org' },
      reason: SPLIT_FAILED_REASON,
      hint: `The plugin of account 'acme-org' declined '${READ}': ${SPLIT_FAILED_REASON} ${DEFAULT_NEXT}`,
    });
    // The whole refusal (message, hint, data) says nothing of the exception.
    expect(JSON.stringify(body.error)).not.toContain('boom');
    const [entry] = (await rig.root.store.audit.list({
      missionId: mission.mission.id,
    })) as unknown as CallAuditEntry[];
    expect(entry).toMatchObject({ decision: 'refused', refusal_code: 'call-declined' });
    expect(entry?.refusal_reason).toContain('the plugin failed to split the call: boom');
  });

  it('a split that throws writes the operator’s line once, as a decision stage that failed; the agent reads only the fixed reason', async () => {
    await open(
      splittingReadAs('throws.md', () => {
        throw new TypeError('boom acme/app:secret-branch');
      }),
    );
    const body = await rig.call(mission, READ, {
      owner: 'acme',
      repo: 'app',
      path: 'throws.md',
      ref: 'feat/x',
    });
    expect(body.error?.data).toMatchObject({ code: 'call-declined', reason: SPLIT_FAILED_REASON });
    expect(JSON.stringify(body.error)).not.toContain('boom');
    expect(JSON.stringify(body.error)).not.toContain('TypeError');

    const failure = logs
      .map((text) => JSON.parse(text) as Record<string, unknown>)
      .filter((entry) => entry.msg === 'call refused: a decision stage failed');
    expect(failure).toHaveLength(1);
    expect(failure[0]).toMatchObject({
      level: 'error',
      stage: 'risk',
      tool: READ,
      error_class: 'TypeError',
    });
    expect((failure[0]?.stack_frames as string[]).length).toBeGreaterThan(0);
    // As for the other stages, the exception's message stays off every log line.
    expect(logs.join('')).not.toContain('secret-branch');
  });

  it('two splits that throw, one naming a ref the account lists and one naming a ref that exists nowhere: the same refusal byte for byte', async () => {
    await open({
      ...githubPlugin,
      parts: (tool, args, resources, account) => {
        if (tool === READ && args['path'] === 'throws.md') {
          throw new Error(`cannot read acme/app:${String(args['ref'])}`);
        }
        return githubPlugin.parts(tool, args, resources, account);
      },
    });
    const refusalOn = async (ref: string) => {
      const body = await rig.call(mission, READ, {
        owner: 'acme',
        repo: 'app',
        path: 'throws.md',
        ref,
      });
      expect(body.error?.data?.code).toBe('call-declined');
      return JSON.stringify(body.error);
    };
    const listed = await refusalOn('main');
    expect(await refusalOn('nope')).toBe(listed);
    expect(listed).not.toContain('acme/app:main');
    // The record keeps each exception's text, its argument values removed (owner, repo, ref).
    const records = (await rig.root.store.audit.list({
      missionId: mission.mission.id,
    })) as unknown as CallAuditEntry[];
    expect(records.map((r) => r.refusal_reason)).toEqual([
      expect.stringContaining(
        'the plugin failed to split the call: cannot read [argument]/[argument]:[argument]',
      ),
      expect.stringContaining(
        'the plugin failed to split the call: cannot read [argument]/[argument]:[argument]',
      ),
    ]);
  });
});

/**
 * Fetch what a run produced, through the real execution door (intent
 * let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4): the real GitHub
 * plugin, a mission holding `acme/app:main` only, a mocked upstream (never GitHub).
 *
 * Listing a run's artifacts and reading one are reads of Read, on the run's
 * branch: the mission must hold it, or the call is refused before anything leaves;
 * an artifact declared on `main` whose run is on another branch is declined after
 * GitHub's artifact is read, and nothing is downloaded. Deleting one is a permission
 * of its own in Run CI, "Cannot be repaired": never under Read, left out under
 * Careful, asked first under Trusting.
 */
import { crc32 } from 'node:zlib';

import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { citedBy } from '../../support/requests/rig';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const API = 'https://api.github.com/repos/acme/app';
const DOWNLOAD = 'https://pipelines.actions.githubusercontent.com/artifacts/11.zip?sig=x';
const repo = { owner: 'acme', repo: 'app' };

/** A zip of stored files, as GitHub serves an artifact. */
function storedZip(files: Readonly<Record<string, string>>): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const data = Buffer.from(text);
    const header = (size: number, signature: number) => {
      const h = Buffer.alloc(size);
      h.writeUInt32LE(signature, 0);
      return h;
    };
    const local = header(30, 0x04034b50);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = header(46, 0x02014b50);
    entry.writeUInt32LE(crc32(data), 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    central.push(entry, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

/** An artifact of `acme/app` as GitHub answers it, its run on `branch`. */
const artifactOn = (branch: string) => ({
  id: 11,
  name: 'test-report',
  size_in_bytes: 512,
  expired: false,
  expires_at: '2027-03-08T12:00:00Z',
  workflow_run: { id: 42, repository_id: 1, head_repository_id: 1, head_branch: branch },
});

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly mission: IssuedMission;
}

async function openRig(
  trustLevels: Readonly<Record<string, string>>,
  runBranch = 'main',
): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'GET',
      url: `${API}/actions/runs/42`,
      body: { id: 42, head_branch: runBranch, head_repository: { full_name: 'acme/app' } },
    },
    {
      method: 'GET',
      url: `${API}/actions/runs/42/artifacts`,
      body: { total_count: 1, artifacts: [artifactOn(runBranch)] },
    },
    { method: 'GET', url: `${API}/actions/artifacts/11`, body: artifactOn(runBranch) },
    { method: 'GET', url: /\/git\/ref\/tags%2F/, status: 404, body: { message: 'Not Found' } },
    {
      method: 'GET',
      url: `${API}/actions/artifacts/11/zip`,
      status: 302,
      headers: { location: DOWNLOAD },
      body: '',
    },
    { method: 'GET', url: DOWNLOAD, body: '' },
    { method: 'DELETE', url: `${API}/actions/artifacts/11`, status: 204 },
  ]);
  const zip = storedZip({ 'report/summary.txt': '3 failed, 120 passed\n' });
  // `mockFetch` answers text or JSON : the zip's bytes are answered here, once it recorded the call.
  const serviceFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const answer = await upstream(input, init);
    return String(input) === DOWNLOAD ? new Response(zip.slice()) : answer;
  };
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: { serviceFetch },
  });
  const github = await createGithubAccount(instance.root.store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: 'acme/app',
    branches: ['main', 'feature/x'],
  });
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Read what the CI of acme/app produced',
    accounts: [
      heldBy(
        instance.root.store,
        github.id,
        ['acme/app:main'],
        rightsAtTrustLevels(
          catalogOfPlugin(instance.root.registry.get('github')!.plugin),
          trustLevels as MacroActionTrustLevels,
        ),
      ),
    ],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    upstream,
    mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
  };
}

function refusalOf(body: RpcBody): Record<string, unknown> {
  if (!body.error?.data) throw new Error(`expected a refusal, got ${JSON.stringify(body)}`);
  return body.error.data;
}

function answerOf(body: RpcBody): Record<string, unknown> {
  expect(body.error).toBeUndefined();
  expect(body.result?.isError ?? false).toBe(false);
  const [first] = (body.result?.content ?? []) as { text: string }[];
  return JSON.parse(first?.text ?? 'null') as Record<string, unknown>;
}

describe('Fetch what a run produced through the door', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it("an agent lists a run's artifacts and reads one under Read at Careful: its files, the text of one", async () => {
    rig = await openRig({ 'github.read-code': 'careful' });
    const listed = answerOf(
      await rig.call(rig.mission, 'github__list_run_artifacts', {
        ...repo,
        run_id: 42,
        branch: 'main',
      }),
    );
    expect(listed.artifacts).toEqual([
      expect.objectContaining({
        name: 'test-report',
        size_in_bytes: 512,
        expires_at: '2027-03-08T12:00:00Z',
      }),
    ]);
    const read = answerOf(
      await rig.call(rig.mission, 'github__read_artifact', {
        ...repo,
        artifact_id: 11,
        branch: 'main',
        path: 'report/summary.txt',
      }),
    );
    expect(read.files).toEqual([{ path: 'report/summary.txt', size: 21 }]);
    expect(read.file).toEqual({
      path: 'report/summary.txt',
      size: 21,
      text: '3 failed, 120 passed\n',
    });
  });

  it('reading an artifact of a run on a branch the mission does not hold is refused; nothing leaves', async () => {
    rig = await openRig({ 'github.read-code': 'autonomous' }, 'feature/x');
    const body = await rig.call(rig.mission, 'github__read_artifact', {
      ...repo,
      artifact_id: 11,
      branch: 'feature/x',
    });
    const refusal = refusalOf(body);
    expect(refusal).toMatchObject({ code: 'label-not-in-mission' });
    expect(refusal).not.toHaveProperty('cited_ref');
    expect(await citedBy(rig.root.store, body)).toEqual({
      type: 'branch',
      ref: 'acme/app:feature/x',
    });
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('an artifact declared on main whose run is on another branch is declined naming it; nothing is downloaded', async () => {
    rig = await openRig({ 'github.read-code': 'autonomous' }, 'feature/x');
    const body = await rig.call(rig.mission, 'github__read_artifact', {
      ...repo,
      artifact_id: 11,
      branch: 'main',
    });
    // Declined by the plugin: the structured refusal call-declined (spec §4.1).
    expect((body.error?.data as { code?: string } | undefined)?.code).toBe('call-declined');
    expect(JSON.stringify(body.error)).toContain(
      "artifact 11 is on the branch 'feature/x', not the declared branch 'main'",
    );
    expect(rig.upstream.calls.map((c) => c.url)).toEqual([`${API}/actions/artifacts/11`]);
  });

  it('deleting an artifact is a permission of its own, outside Read: refused under Read, asked first in Run CI at Careful', async () => {
    rig = await openRig({ 'github.read-code': 'autonomous' });
    const args = { ...repo, artifact_id: 11, branch: 'main' };
    const refusal = refusalOf(await rig.call(rig.mission, 'github__delete_artifact', args));
    expect(refusal).toMatchObject({ code: 'action-not-granted' });
    expect(refusal.missing_risks).toEqual(['github.artifact-delete']);
    expect(rig.upstream.calls).toHaveLength(0);
    await rig.close();

    rig = await openRig({
      'github.workflow-start': 'careful',
      'github.workflow-rerun': 'careful',
      'github.workflow-cancel': 'careful',
      'github.artifact-delete': 'careful',
      'github.deployment-review': 'careful',
    });
    const gates = Object.fromEntries(rig.mission.mission.lines.map((e) => [e.riskId, e.gate]));
    expect(gates['github.artifact-delete']).toBe('approval');
    expect(refusalOf(await rig.call(rig.mission, 'github__delete_artifact', args))).toMatchObject({
      code: 'approval-required',
      risk_id: 'github.artifact-delete',
    });
    expect(rig.upstream.calls).toHaveLength(0);
  });
});

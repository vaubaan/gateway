/**
 * Publish a release with its files, through the real execution door (intent
 * let-my-agent-build-and-debug-my-ci, risk model §7.4): the real GitHub plugin, a mission
 * holding `acme/app:main` only, a mocked upstream (never GitHub).
 *
 * A release read by its tag or the latest one is read under "Read the repository", at root.
 * Editing a release, publishing a draft, uploading a file and deleting one are each a
 * permission of their own in "Publish releases" (root), "Repairable, at a price": under
 * Careful each asks first, under Autonomous each runs, the file going to GitHub's upload host.
 * A release is the whole repository's: one cut from a branch the mission does not hold is
 * decided at root like any other (ADR a-plugin-declares-its-resource-tree-from-root). A file
 * asked first is cut on the approval
 * page (its size, fingerprint and first characters, intent let-my-agent-work-alone-on-a-mission),
 * and the replay after the yes uploads every byte.
 */
import { createHash } from 'node:crypto';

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
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const API = 'https://api.github.com/repos/acme/app';
const repo = { owner: 'acme', repo: 'app' };
const at = { ...repo, release_id: 3, target_commitish: 'main' };

const release = { id: 3, tag_name: 'v1.2.0', target_commitish: 'main', draft: true, assets: [] };

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly mission: IssuedMission;
}

async function openRig(
  trustLevels: Readonly<Record<string, string>>,
  cutFrom = 'main',
): Promise<Rig> {
  const upstream = mockFetch([
    { method: 'GET', url: `${API}/releases/tags/v1.2.0`, body: release },
    { method: 'GET', url: `${API}/releases/latest`, body: { ...release, draft: false } },
    { method: 'GET', url: `${API}/releases/3`, body: { ...release, target_commitish: cutFrom } },
    { method: 'GET', url: /\/git\/ref\/tags%2F/, status: 404, body: { message: 'Not Found' } },
    { method: 'PATCH', url: `${API}/releases/3`, body: { ...release, draft: false } },
    {
      method: 'POST',
      url: /^https:\/\/uploads\.github\.com\/repos\/acme\/app\/releases\/3\/assets\?/,
      status: 201,
      body: { id: 10, name: 'app.zip', size: 2 },
    },
    { method: 'GET', url: /\/releases\/3\/assets\?/, body: [{ id: 9, name: 'old.zip' }] },
    { method: 'DELETE', url: `${API}/releases/assets/9`, status: 204 },
  ]);
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: { serviceFetch: upstream },
  });
  const github = await createGithubAccount(instance.root.store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: 'acme/app',
    branches: ['main', 'feature/x'],
  });
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Release acme/app',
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

const writesOf = (rig: Rig) => rig.upstream.calls.filter((c) => c.method !== 'GET');

/** The parts of the last allowed call, as `action · resource` (SDK 6: the audit's parts). */
async function partsOfLastCall(rig: Rig): Promise<string[] | null> {
  const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
  const call = entries.find((e) => e.kind === 'call' && e.decision === 'allowed');
  return call?.kind === 'call'
    ? (call.parts ?? []).map((part) => `${part.action} · ${part.resource}`)
    : null;
}

describe('Publish a release with its files through the door: reads and acts at root', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('a release is read by its tag and the latest one under Read the repository', async () => {
    rig = await openRig({
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
    });
    const byTag = await rig.call(rig.mission, 'github__get_release_by_tag', {
      ...repo,
      tag: 'v1.2.0',
    });
    expect(byTag.error).toBeUndefined();
    const latest = await rig.call(rig.mission, 'github__get_latest_release', repo);
    expect(latest.error).toBeUndefined();
    expect(rig.upstream.calls.map((c) => new URL(c.url).pathname)).toEqual([
      '/repos/acme/app/releases/tags/v1.2.0',
      '/repos/acme/app/releases/latest',
    ]);
  });

  it('editing, publishing, uploading and deleting a file are four permissions of Publish releases that ask first under Careful', async () => {
    rig = await openRig({
      'github.create-release': 'careful',
      'github.delete-release': 'careful',
      'github.release-edit': 'careful',
      'github.release-publish': 'careful',
      'github.release-asset-upload': 'careful',
      'github.release-asset-delete': 'careful',
      'github.tag-write': 'careful',
      'github.git-push-tag': 'careful',
      'github.force-push-tag': 'careful',
    });
    const gates = Object.fromEntries(rig.mission.mission.lines.map((e) => [e.riskId, e.gate]));
    for (const risk of [
      'github.release-edit',
      'github.release-publish',
      'github.release-asset-upload',
      'github.release-asset-delete',
    ]) {
      expect(gates[risk], risk).toBe('approval');
    }
    const edit = refusalOf(
      await rig.call(rig.mission, 'github__update_release', { ...at, body: 'Notes.' }),
    );
    expect(edit).toMatchObject({ code: 'approval-required', risk_id: 'github.release-edit' });
    const publish = refusalOf(
      await rig.call(rig.mission, 'github__update_release', { ...at, draft: false }),
    );
    expect(publish).toMatchObject({
      code: 'approval-required',
      risk_id: 'github.release-publish',
    });
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('a mission that ticked every verb but Publish releases is refused publishing a draft', async () => {
    rig = await openRig({
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
      'github.search-global': 'autonomous',
      'github.pr-write': 'autonomous',
      'github.comment-write': 'autonomous',
      'github.label-write': 'autonomous',
      'github.issue-write': 'autonomous',
      'github.secret-write': 'autonomous',
      'github.secret-delete': 'autonomous',
      'github.variable-write': 'autonomous',
      'github.variable-delete': 'autonomous',
      'github.read-code': 'autonomous',
      'github.branch-write': 'autonomous',
      'github.git-push': 'autonomous',
      'github.bulk-file-write': 'autonomous',
      'github.create-pr': 'autonomous',
      'github.branch-delete': 'autonomous',
      'github.force-push': 'autonomous',
      'github.workflow-start': 'autonomous',
      'github.workflow-rerun': 'autonomous',
      'github.workflow-cancel': 'autonomous',
      'github.artifact-delete': 'autonomous',
      'github.deployment-review': 'autonomous',
      'github.branch-protection-write': 'autonomous',
      'github.workflow-write-via-file': 'autonomous',
    });
    const refusal = refusalOf(
      await rig.call(rig.mission, 'github__update_release', { ...at, draft: false }),
    );
    expect(refusal).toMatchObject({ code: 'action-not-granted' });
    expect(refusal.missing_risks).toEqual(['github.release-publish']);
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('under Autonomous a draft is published after the release is read on its branch', async () => {
    rig = await openRig({
      'github.create-release': 'autonomous',
      'github.delete-release': 'autonomous',
      'github.release-edit': 'autonomous',
      'github.release-publish': 'autonomous',
      'github.release-asset-upload': 'autonomous',
      'github.release-asset-delete': 'autonomous',
      'github.tag-write': 'autonomous',
      'github.git-push-tag': 'autonomous',
      'github.force-push-tag': 'autonomous',
    });
    const body = await rig.call(rig.mission, 'github__update_release', { ...at, draft: false });
    expect(body.error).toBeUndefined();
    expect(body.result?.isError ?? false).toBe(false);
    expect(writesOf(rig).map((c) => c.json)).toEqual([{ draft: false }]);
    expect(await partsOfLastCall(rig)).toEqual(['github.release-publish · acme/app']);
  });

  it("a file is uploaded to GitHub's upload host, and one is deleted", async () => {
    rig = await openRig({
      'github.create-release': 'autonomous',
      'github.delete-release': 'autonomous',
      'github.release-edit': 'autonomous',
      'github.release-publish': 'autonomous',
      'github.release-asset-upload': 'autonomous',
      'github.release-asset-delete': 'autonomous',
      'github.tag-write': 'autonomous',
      'github.git-push-tag': 'autonomous',
      'github.force-push-tag': 'autonomous',
    });
    const uploaded = await rig.call(rig.mission, 'github__upload_release_asset', {
      ...at,
      name: 'app.zip',
      content_base64: 'aGk=',
    });
    expect(uploaded.error).toBeUndefined();
    expect(uploaded.result?.isError ?? false).toBe(false);
    const deleted = await rig.call(rig.mission, 'github__delete_release_asset', {
      ...at,
      asset_id: 9,
    });
    expect(deleted.error).toBeUndefined();
    expect(deleted.result?.isError ?? false).toBe(false);
    expect(writesOf(rig).map((c) => `${c.method} ${new URL(c.url).host}`)).toEqual([
      'POST uploads.github.com',
      'DELETE api.github.com',
    ]);
  });

  it('a 1 MiB file asked first: the approval page shows it cut, not as a secret; the replay uploads every byte', async () => {
    rig = await openRig({
      'github.create-release': 'careful',
      'github.delete-release': 'careful',
      'github.release-edit': 'careful',
      'github.release-publish': 'careful',
      'github.release-asset-upload': 'careful',
      'github.release-asset-delete': 'careful',
      'github.tag-write': 'careful',
      'github.git-push-tag': 'careful',
      'github.force-push-tag': 'careful',
    });
    // 1 MiB of printable bytes, none repeating at a short period: the upload body reads as text.
    const file = Buffer.from(
      Array.from({ length: 1024 * 1024 }, (_, i) => 33 + ((i * 7919 + (i >> 9)) % 94)),
    );
    const content = file.toString('base64');
    const args = { ...at, name: 'app.zip', content_base64: content };
    const refusal = refusalOf(await rig.call(rig.mission, 'github__upload_release_asset', args));
    expect(refusal).toMatchObject({
      code: 'approval-required',
      risk_id: 'github.release-asset-upload',
    });
    const url = String(refusal.request_url);
    const requestId = url.slice(url.lastIndexOf('/') + 1);
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.sort !== 'approve-call') {
      throw new Error('expected the view of an approval request');
    }
    const sha = createHash('sha256').update(content).digest('hex');
    expect(viewed.view.call.arguments).toMatchObject({ name: 'app.zip', release_id: 3 });
    const shown = String(
      (viewed.view.call.arguments as { content_base64: unknown }).content_base64,
    );
    expect(shown).toBe(`[1.4 MB, sha256:${sha.slice(0, 12)}] ${content.slice(0, 200)}…`);
    expect(shown).not.toContain('secret');
    const inbox = await rig.root.requests.service.inbox(rig.ada);
    expect(JSON.stringify([viewed, inbox, refusal])).not.toContain(content.slice(0, 1000));

    // The approval is bound to the whole call: replayed with the whole file, it runs.
    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' });
    const replay = await rig.call(rig.mission, 'github__upload_release_asset', { ...args });
    expect(replay.error).toBeUndefined();
    expect(replay.result?.isError ?? false).toBe(false);
    const [upload] = writesOf(rig);
    expect(writesOf(rig)).toHaveLength(1);
    expect(new URL(String(upload?.url)).host).toBe('uploads.github.com');
    expect(upload?.body?.length).toBe(file.length);
    expect(upload?.body).toBe(file.toString('latin1'));
  });

  it('a release cut from a branch the mission does not hold is decided at root: it is published', async () => {
    rig = await openRig(
      {
        'github.create-release': 'autonomous',
        'github.delete-release': 'autonomous',
        'github.release-edit': 'autonomous',
        'github.release-publish': 'autonomous',
        'github.release-asset-upload': 'autonomous',
        'github.release-asset-delete': 'autonomous',
        'github.tag-write': 'autonomous',
        'github.git-push-tag': 'autonomous',
        'github.force-push-tag': 'autonomous',
      },
      'feature/x',
    );
    const body = await rig.call(rig.mission, 'github__update_release', {
      ...at,
      target_commitish: 'feature/x',
      draft: false,
    });
    expect(body.error).toBeUndefined();
    expect(body.result?.isError ?? false).toBe(false);
    expect(writesOf(rig).map((c) => c.json)).toEqual([{ draft: false }]);
    expect(await partsOfLastCall(rig)).toEqual(['github.release-publish · acme/app']);
  });
});

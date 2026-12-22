/**
 * A Supabase `reset_branch` reads the project it copies (risk model §2.1, "the source of a copy is
 * read", decided 2026-12-23): Supabase rebuilds the preview branch from its parent project's
 * migrations and seed, so the call is `supabase.branch-reset` on the branch and
 * `supabase.read-data` on the parent discovery recorded (`metadata.parent_project_ref`), never
 * left to Supabase at the time of the call.
 *
 * Through the real execution door, the real Supabase plugin and a mocked Management API (never
 * Supabase itself). The account lists its root, the staging project and its preview branch; the
 * label `preview` holds the branch with `branch-reset`, the label `staging` the parent with
 * `read-data`:
 *
 *   1. a mission picking `preview` alone: refused `label-not-in-mission`, naming neither the
 *      parent nor a label, and no request at all reaches Supabase;
 *   2. a mission picking both: passes, the branches of the parent listed (`confirmBranch`),
 *      then the reset.
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import { ACCOUNT_ROOT_REF } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import {
  ACCOUNT_TYPE,
  PROJECT_KIND_FIELD,
  PROJECT_TYPE,
  SUPABASE_API_BASE,
  SUPABASE_TOKEN_FIELD,
  supabasePlugin,
} from '@vaubaan/plugin-supabase';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const TOKEN = `sbp_${'0123456789abcdef'.repeat(2)}`;
const STAGING = 'lumenstagingasdfghjkl';
const PREVIEW = 'lumenpreviewzxcvbnmqw';
const RESET = 'supabase__reset_branch';

describe('a Supabase reset_branch reads the parent project it copies', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** The account, its two labels, and a mission picking `labels`. */
  async function resetMission(labels: readonly string[]): Promise<{
    readonly supabase: MockFetch;
    readonly reset: () => Promise<RpcBody>;
    readonly requestOf: (body: RpcBody) => Promise<unknown>;
  }> {
    const supabase = mockFetch([
      {
        method: 'GET',
        url: `${SUPABASE_API_BASE}/projects/${STAGING}/branches`,
        body: [
          { project_ref: STAGING, name: 'main', is_default: true },
          { project_ref: PREVIEW, name: 'feature/billing', is_default: false },
        ],
      },
      {
        method: 'POST',
        url: `${SUPABASE_API_BASE}/branches/${PREVIEW}/reset`,
        body: { message: 'ok' },
      },
    ]);
    rig = await executionInstance({ plugins: [supabasePlugin], deps: { serviceFetch: supabase } });
    const { store } = rig.root;
    const account = await store.accounts.create({
      service: 'supabase',
      firstUserId: rig.ada.id,
      displayName: 'Supabase Lumen',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { [SUPABASE_TOKEN_FIELD]: TOKEN },
        metadata: {},
      }),
    });
    // As discovery lists them: the root, the staging project, its preview branch.
    await store.accounts.syncDiscoveredResources(account.id, [
      {
        ref: ACCOUNT_ROOT_REF,
        displayName: 'Supabase account',
        level: ACCOUNT_TYPE,
        parentRef: null,
      },
      {
        ref: STAGING,
        displayName: 'Lumen / app-staging',
        level: PROJECT_TYPE,
        parentRef: ACCOUNT_ROOT_REF,
        fields: { [PROJECT_KIND_FIELD]: 'main' },
      },
      {
        ref: PREVIEW,
        displayName: 'Lumen / app-staging / feature/billing',
        level: PROJECT_TYPE,
        parentRef: ACCOUNT_ROOT_REF,
        fields: { [PROJECT_KIND_FIELD]: 'preview' },
        metadata: { parent_project_ref: STAGING, git_branch: 'feature/billing' },
      },
    ]);
    sortAccount(store, account.id, {
      labels: {
        preview: {
          level: PROJECT_TYPE,
          when: [`identifier ${PREVIEW}`],
          rights: { 'supabase.branch-reset': 'auto' },
        },
        staging: {
          level: PROJECT_TYPE,
          when: [`identifier ${STAGING}`],
          rights: { 'supabase.read-data': 'auto' },
        },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Resets the preview branch',
      accounts: [{ account_id: account.id, labels: [...labels] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    return {
      supabase,
      reset: () => rig!.call(mission, RESET, { project_ref: PREVIEW }),
      requestOf: (body) => rig!.root.store.requests.getById(String(body.error?.data?.request_id)),
    };
  }

  it('a mission holding the branch with branch-reset but not its parent is refused, and nothing reaches Supabase', async () => {
    const { supabase, reset, requestOf } = await resetMission(['preview']);
    const body = await reset();
    const data = body.error?.data;
    expect(data, JSON.stringify(body)).toBeDefined();
    expect(data?.code).toBe('label-not-in-mission');
    expect(String(data?.hint).startsWith(NOT_REACHED)).toBe(true);
    // The refusal names neither the parent nor a label (P852, option B).
    const said = JSON.stringify(body.error);
    for (const word of [STAGING, 'app-staging"', '"staging"', '"preview"']) {
      expect(said).not.toContain(word);
    }
    // The one "reach this resource" request it raised cites the parent, for the human.
    expect(await requestOf(body)).toMatchObject({
      sort: 'reach-resource',
      cited: { type: PROJECT_TYPE, ref: STAGING },
    });
    expect(supabase.calls).toEqual([]);
  });

  it('a mission holding the branch and its parent resets it: the parent branches listed, then the reset', async () => {
    const { supabase, reset } = await resetMission(['preview', 'staging']);
    const body = await reset();
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(supabase.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${SUPABASE_API_BASE}/projects/${STAGING}/branches`,
      `POST ${SUPABASE_API_BASE}/branches/${PREVIEW}/reset`,
    ]);
  });
});

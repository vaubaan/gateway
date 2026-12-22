/**
 * A Supabase tool that acts on a preview branch (`get_branch`, `delete_branch`,
 * `reset_branch`) answers a ref that is no preview branch as a ref no project bears (P852;
 * inventory line 278, Lot 7, 2026-12-23): the plugin declines it as an unknown project
 * (`unknownResource`), which the gateway answers as a resource outside the mission. A refusal
 * that told them apart would say whether a ref exists, and whether it is a branch.
 *
 * Through the real execution door, the real Supabase plugin and a mocked Management API (never
 * Supabase itself). The account lists its root, the staging project, its preview branch and a
 * second project; the label `staging` holds staging and its branch, the label `other` the
 * second project; the mission picks `staging`. Three refs get the same refusal, byte for byte,
 * the request's id aside (it names the mission's own resources, never the ref it was given),
 * and no request reaches Supabase:
 *
 *   1. a ref no project of the account bears;
 *   2. a project of the account outside the mission;
 *   3. a project of the mission that is no preview branch (the "outside the mission" wording is
 *      then approximate: the price of not telling them apart).
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import { ACCOUNT_ROOT_REF } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import {
  ACCOUNT_TYPE,
  PROJECT_KIND_FIELD,
  PROJECT_TYPE,
  SUPABASE_TOKEN_FIELD,
  supabasePlugin,
} from '@vaubaan/plugin-supabase';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { refusalShape } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const TOKEN = `sbp_${'0123456789abcdef'.repeat(2)}`;
const STAGING = 'lumenstagingasdfghjkl';
const PREVIEW = 'lumenpreviewzxcvbnmqw';
const OTHER = 'lumenotherqwertyuiopa';
const GHOST = 'lumenghostmnbvcxzlkjh';

describe('a Supabase branch tool on a ref that is no preview branch', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  async function stagingMission() {
    const supabase = mockFetch([]);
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
    // As discovery lists them: the root, two projects, the preview branch of staging.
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
      {
        ref: OTHER,
        displayName: 'Lumen / app-other',
        level: PROJECT_TYPE,
        parentRef: ACCOUNT_ROOT_REF,
        fields: { [PROJECT_KIND_FIELD]: 'main' },
      },
    ]);
    const rights = {
      'supabase.read-data': 'auto',
      'supabase.branch-delete': 'auto',
      'supabase.branch-reset': 'auto',
    } as const;
    sortAccount(store, account.id, {
      labels: {
        staging: {
          level: PROJECT_TYPE,
          when: [`identifier ${STAGING}`, `identifier ${PREVIEW}`],
          rights,
        },
        other: { level: PROJECT_TYPE, when: [`identifier ${OTHER}`], rights },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Works on staging',
      accounts: [{ account_id: account.id, labels: ['staging'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    return { supabase, mission };
  }

  it.each(['supabase__get_branch', 'supabase__delete_branch', 'supabase__reset_branch'])(
    '%s answers an unknown ref, a project outside the mission and a project of the mission alike',
    async (tool) => {
      const { supabase, mission } = await stagingMission();
      const shapes: string[] = [];
      for (const ref of [GHOST, OTHER, STAGING]) {
        const body = await rig!.call(mission, tool, { project_ref: ref });
        const data = body.error?.data;
        expect(data, JSON.stringify(body)).toBeDefined();
        expect(data?.code).toBe('label-not-in-mission');
        expect(String(data?.hint).startsWith(NOT_REACHED)).toBe(true);
        // It lists the mission's own resources, never the ref it was given, nor the other project.
        const said = JSON.stringify(body.error);
        expect(said).not.toMatch(/preview branch|app-other/);
        for (const named of [GHOST, OTHER]) expect(said).not.toContain(named);
        shapes.push(refusalShape(body));
      }
      expect(shapes[1]).toBe(shapes[0]);
      expect(shapes[2]).toBe(shapes[0]);
      expect(supabase.calls).toEqual([]);
    },
  );
});

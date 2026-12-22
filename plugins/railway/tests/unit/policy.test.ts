/**
 * Tests — what each Railway call needs (SDK 6 `parts()`), rewritten from the 5.x policy test
 * that decided calls through the classifier and macro-actions (`decideCall`, lot 7 step 17b,
 * Refacto 2026-12-23). A mission is a set of labels with their actions: a call passes when the
 * mission holds every action of its parts, so the actions per call below are what the 5.x
 * test's missions checked one accepted set at a time.
 *
 * Spec     : docs/spec/gateway-risk-model.md §2 (parts), §4.7 (labels carry rights) ;
 *            docs/spec/vaubaan-gateway.md §10.
 * Handbook : docs/handbook/services/railway.md.
 *
 * What the sample coverage (`sdk6.test.ts`) does not show :
 *   - a single-variable write needs `upsert-variable` alone ; only "replace all variables",
 *     or a payload that cannot be read as anything else, needs `bulk-variables-replace` ;
 *   - the parts land on the environment whatever its owner calls it : a label is the
 *     owner's, never the plugin's (risk model §4.4) ;
 *   - `environmentId` must belong to the project the call names.
 */
import { describe, expect, test } from 'vitest';

import type { Resource } from '@vaubaan/plugin-sdk';

import { environmentResources } from '../../src/environments.ts';
import { ACCOUNT_REF, ACCOUNT_TYPE, ACTION, partsOfRailway } from '../../src/index.ts';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const PROJECT = '00000000-0000-4000-8000-000000000001';
const OTHER_PROJECT = '00000000-0000-4000-8000-000000000002';
const SERVICE = '00000000-0000-4000-8000-00000000000a';
const ENV_ID = '00000000-0000-4000-8000-0000000000e1';
const OTHER_ENV_ID = '00000000-0000-4000-8000-0000000000e2';
const ENV_REF = `${PROJECT}:${ENV_ID}`;

/** The account's root, as discovery gives it to every Railway mission (SDK 6). */
const ROOT: Resource = {
  service: 'railway',
  ref: ACCOUNT_REF,
  displayName: 'Railway',
  type: ACCOUNT_TYPE,
  metadata: {},
};

/** The environment of the mission's project, as discovery gives it (ref `project:environment`). */
function project(): Resource {
  const [env] = environmentResources({
    id: PROJECT,
    name: 'api',
    environments: [{ id: ENV_ID, name: 'main' }],
    services: [{ id: SERVICE, name: 'api' }],
  });
  if (env === undefined) throw new Error('unreachable');
  return env;
}

const [other] = environmentResources({
  id: OTHER_PROJECT,
  name: 'billing',
  environments: [{ id: OTHER_ENV_ID, name: 'production' }],
  services: [{ id: SERVICE, name: 'api' }],
}) as [Resource];

/** The actions of a call's parts, as `type resource action` lines, or its decline. */
function needs(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [ROOT, project()],
): readonly string[] | string {
  const outcome = partsOfRailway(tool, args, resources);
  if ('declined' in outcome) return `declined: ${outcome.declined}`;
  return outcome.parts.map((p) => `${p.type} ${p.resource} ${p.action}`);
}

const onEnv = (...actions: string[]) => actions.map((a) => `environment ${ENV_REF} ${a}`);
const onRoot = (...actions: string[]) => actions.map((a) => `account ${ACCOUNT_REF} ${a}`);

const target = { projectId: PROJECT, environmentId: ENV_ID };

const CALLS = {
  whoami: ['railway__whoami', {}],
  listServices: ['railway__list-services', { projectId: PROJECT }],
  getLogs: ['railway__get-logs', { ...target, serviceId: SERVICE }],
  listVariables: ['railway__list-variables', target],
  redeploy: ['railway__redeploy', { ...target, serviceId: SERVICE }],
  acceptDeploy: ['railway__accept-deploy', { environmentId: ENV_ID }],
  upsertVariable: ['railway__upsert-variable', { ...target, name: 'API_KEY', value: 'x' }],
  deleteVariable: ['railway__delete-variable', { ...target, name: 'API_KEY' }],
  upsertVariables: ['railway__upsert-variables', { ...target, variables: { A: '1', B: '2' } }],
  replaceVariables: [
    'railway__upsert-variables',
    { ...target, variables: { A: '1' }, replace: true },
  ],
  createProject: ['railway__create-project', { name: 'new' }],
  agent: ['railway__railway-agent', { ...target, message: 'scale the worker' }],
} as const satisfies Record<string, readonly [string, Record<string, unknown>]>;

// ─── Variable writes : one variable is not "replace them all" ───────────────

describe('railway variable writes — the actions they need', () => {
  test('upsert-variable needs upsert-variable alone', () => {
    expect(needs(...CALLS.upsertVariable)).toEqual(onEnv(ACTION.upsertVariable));
  });

  test('delete-variable needs upsert-variable alone', () => {
    expect(needs(...CALLS.deleteVariable)).toEqual(onEnv(ACTION.upsertVariable));
  });

  test('upsert-variables without replace needs upsert-variable alone', () => {
    expect(needs(...CALLS.upsertVariables)).toEqual(onEnv(ACTION.upsertVariable));
  });

  test('upsert-variables with replace: true also needs bulk-variables-replace', () => {
    expect(needs(...CALLS.replaceVariables)).toEqual(
      onEnv(ACTION.upsertVariable, ACTION.bulkVariablesReplace),
    );
  });

  test.each([
    ['an empty payload', { variables: {} }],
    ['a payload that is not an object', { variables: 'A=1' }],
    ['a missing payload', {}],
    ['a replace flag that is not a boolean', { variables: { A: '1' }, replace: 'true' }],
  ])('upsert-variables with %s is taken as a replace', (_label, extra) => {
    expect(needs('railway__upsert-variables', { ...target, ...extra })).toEqual(
      onEnv(ACTION.upsertVariable, ACTION.bulkVariablesReplace),
    );
  });

  test('a single-variable write without a name is declined', () => {
    for (const tool of ['railway__upsert-variable', 'railway__delete-variable']) {
      for (const name of [undefined, '']) {
        expect(needs(tool, { ...target, name })).toBe('declined: name: required.');
      }
    }
  });
});

// ─── What each call needs : what the 5.x missions checked set by set ────────

describe('railway calls — the actions each one needs', () => {
  test('every call of the 5.x missions, with its exact parts', () => {
    const table = Object.fromEntries(
      Object.entries(CALLS).map(([name, [tool, args]]) => [name, needs(tool, args)]),
    );
    expect(table).toEqual({
      whoami: onRoot(ACTION.readAccount),
      listServices: onEnv(ACTION.readRuntime),
      getLogs: onEnv(ACTION.readLogs, ACTION.readRuntime),
      // Variable values need read-variables: read-runtime is part of the call, and not enough.
      listVariables: onEnv(ACTION.readVariables, ACTION.readRuntime),
      redeploy: onEnv(ACTION.deploy),
      acceptDeploy: onEnv(ACTION.deploy),
      upsertVariable: onEnv(ACTION.upsertVariable),
      deleteVariable: onEnv(ACTION.upsertVariable),
      upsertVariables: onEnv(ACTION.upsertVariable),
      replaceVariables: onEnv(ACTION.upsertVariable, ACTION.bulkVariablesReplace),
      createProject: onRoot(ACTION.createProject),
      // The agent meta-tool needs agent-action and every write it could take.
      agent: [
        ...onRoot(ACTION.agentAction),
        ...onEnv(ACTION.deploy, ACTION.upsertVariable, ACTION.bulkVariablesReplace),
      ],
    });
  });

  test('the parts are the same whatever the owner calls the environment', () => {
    const labelled: Resource = { ...project(), env: 'prod', fields: { environment: 'prod' } };
    expect(needs(...CALLS.redeploy, [ROOT, labelled])).toEqual(onEnv(ACTION.deploy));
  });
});

// ─── `environmentId` is bound to the project the call names ─────────────────

describe('railway environmentId — must belong to the project named', () => {
  // Not under the project given: the unknown value, whatever other project holds it (P852).
  const foreignEnvironment = `declined: '${OTHER_ENV_ID}' is not a known environment`;

  test('accept-deploy on an environment of a project outside the mission is declined', () => {
    expect(
      needs('railway__accept-deploy', { projectId: PROJECT, environmentId: OTHER_ENV_ID }),
    ).toBe(foreignEnvironment);
    // Without projectId, the single project is never taken : the environment names none.
    expect(needs('railway__accept-deploy', { environmentId: OTHER_ENV_ID })).toBe(
      foreignEnvironment,
    );
  });

  test.each([
    ['railway__redeploy', { serviceId: SERVICE }],
    ['railway__railway-agent', { message: 'deploy' }],
    ['railway__list-variables', {}],
    ['railway__upsert-variable', { name: 'A', value: '1' }],
    ['railway__upsert-variables', { variables: { A: '1' } }],
    ['railway__delete-variable', { name: 'A' }],
    ['railway__get-logs', { serviceId: SERVICE }],
    ['railway__get-status', {}],
    ['railway__list-deployments', {}],
  ])('%s with an explicit projectId and a foreign environmentId is declined', (tool, extra) => {
    const args = { projectId: PROJECT, environmentId: OTHER_ENV_ID, ...extra };
    expect(needs(tool, args)).toBe(foreignEnvironment);
    // The same when the other project is in the mission : the two ids must agree.
    expect(needs(tool, args, [ROOT, project(), other])).toBe(foreignEnvironment);
  });

  test('a call naming an environment is declined when the project has none discovered', () => {
    // A resource naming its project, but no environment list stored for it.
    const undiscovered: Resource = {
      service: 'railway',
      ref: ENV_REF,
      displayName: 'api/main',
      metadata: { project: { id: PROJECT, name: 'api' }, services: [{ id: SERVICE, name: 'api' }] },
    };
    // P852: no fact of discovery on the project, which may be outside the mission.
    const unknown = `declined: '${ENV_ID}' is not a known environment`;
    expect(
      needs('railway__accept-deploy', { projectId: PROJECT, environmentId: ENV_ID }, [
        ROOT,
        undiscovered,
      ]),
    ).toBe(unknown);
    expect(
      needs(...CALLS.redeploy, [
        ROOT,
        { ...undiscovered, metadata: { ...undiscovered.metadata, environments: 'nope' } },
      ]),
    ).toBe(unknown);
    // `list-services` fans out to the project's environments : none known, it is declined too.
    expect(needs(...CALLS.listServices, [ROOT, undiscovered])).toBe(
      `declined: '${PROJECT}' is not a known project`,
    );
  });

  test('accept-deploy without a usable environmentId is declined', () => {
    for (const environmentId of [undefined, 42, 'a b']) {
      expect(needs('railway__accept-deploy', { environmentId })).toMatch(
        /^declined: environmentId: /,
      );
    }
  });

  test('with two projects, accept-deploy lands on the project owning the environment', () => {
    expect(
      needs('railway__accept-deploy', { environmentId: OTHER_ENV_ID }, [ROOT, project(), other]),
    ).toEqual([`environment ${OTHER_PROJECT}:${OTHER_ENV_ID} ${ACTION.deploy}`]);
  });
});

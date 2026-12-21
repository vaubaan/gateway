/**
 * Tests — Railway calls decided end to end : the real classifier, the real
 * catalog and the gateway's risk step (`decideCall` of the SDK kit), with the
 * accepted risks of the missions a creator composes from macro-actions.
 *
 * Spec     : docs/spec/gateway-risk-model.md §4.6 (macro-actions), §8
 *            (strict-fail runtime) ; docs/spec/vaubaan-gateway.md §10.
 * Handbook : docs/handbook/services/railway.md.
 *
 * What the slice-shape tests (`classify.test.ts`) cannot show :
 *   - a single-variable write touches `upsert-variable` alone, so the
 *     developer mission can actually write variables ; only the "replace
 *     all variables" case touches `bulk-variables-replace` ;
 *   - no risk is qualified : Railway has no service label, so the owner's
 *     labels on a project (`prod`, `staging`…) are what a mission holds, each
 *     holding with its own accepted risks (risk model §4.4, §4.7) ;
 *   - `environmentId` must belong to the project the call is classified on.
 */
import { describe, expect, test } from 'vitest';

import { PluginRegistry, type Resource } from '@vaubaan/plugin-sdk';
import { decideCall, policyFromMacroActions, type CallDecision } from '@vaubaan/plugin-sdk/testing';

import { environmentResources } from '../../src/environments.ts';
import { railwayPlugin } from '../../src/index.ts';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const PROJECT = '00000000-0000-4000-8000-000000000001';
const OTHER_PROJECT = '00000000-0000-4000-8000-000000000002';
const SERVICE = '00000000-0000-4000-8000-00000000000a';
const ENV_ID = '00000000-0000-4000-8000-0000000000e1';
const OTHER_ENV_ID = '00000000-0000-4000-8000-0000000000e2';

/**
 * The environment of the mission's Railway project, as the gateway passes it (ref
 * `project:environment`) : no service label, whatever its owner calls it.
 */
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

const catalog = new PluginRegistry([railwayPlugin]).catalogOf(railwayPlugin.id);

/**
 * The accepted risks of the holdings a creator composes (risk model §4.6, §4.7) :
 * `read-only` ticks See the workspace (root) and Watch ; `developer` ticks them, Deploy
 * and Configure at Careful ; `developer-prod`, the same mission's holding of the owner's `prod`
 * label, unticks the variable values in the advanced view ; `operator` ticks
 * every macro-action at Trusting and unticks the Railway agent. Careful leaves
 * `bulk-variables-replace` out (irreversible).
 */
const developer = risksOf({
  'browse-workspace': 'careful',
  watch: 'careful',
  deploy: 'careful',
  configure: 'careful',
});
const MISSIONS: Readonly<Record<string, readonly string[]>> = {
  'read-only': risksOf({ 'browse-workspace': 'careful', watch: 'careful' }),
  developer,
  'developer-prod': developer.filter((id) => id !== 'railway.read-variables'),
  operator: risksOf({
    'browse-workspace': 'trusting',
    watch: 'trusting',
    deploy: 'trusting',
    configure: 'trusting',
    'create-projects': 'trusting',
    'ask-agent': 'trusting',
  }).filter((id) => id !== 'railway.agent-action'),
};

function risksOf(trustLevels: Parameters<typeof policyFromMacroActions>[1]): string[] {
  return policyFromMacroActions(railwayPlugin, trustLevels).map((e) => e.risk_id);
}

function missionRisks(id: string): readonly string[] {
  const risks = MISSIONS[id];
  if (!risks) throw new Error(`no mission '${id}'`);
  return risks;
}

function decide(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[],
  accepted: readonly string[],
): CallDecision {
  return decideCall(railwayPlugin, { tool, args, resources, accepted, catalog });
}

/** `allow`, or `deny` followed by the sorted missing risks, or the classifier's refusal. */
function outcome(decision: CallDecision): string {
  if (decision.outcome === 'allowed') return 'allow';
  if (decision.outcome === 'denied')
    return `deny: ${[...decision.missing_risks].sort().join(', ')}`;
  return `classify-denied: ${decision.reason}`;
}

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

type CallName = keyof typeof CALLS;
const CALL_NAMES = Object.keys(CALLS) as CallName[];

function run(call: CallName, accepted: readonly string[]): string {
  const [tool, args] = CALLS[call];
  return outcome(decide(tool, args, [project()], accepted));
}

/** The decision of every sample call for one accepted set. */
function runAll(accepted: readonly string[]): Record<string, string> {
  return Object.fromEntries(CALL_NAMES.map((call) => [call, run(call, accepted)]));
}

// ─── Variable writes : one variable is not "replace them all" ───────────────

describe('railway variable writes — risks touched', () => {
  const everyVariableRisk = ['railway.upsert-variable', 'railway.bulk-variables-replace'];

  function touched(call: CallName): readonly string[] {
    const [tool, args] = CALLS[call];
    const verdict = decide(tool, args, [project()], everyVariableRisk);
    if (verdict.outcome !== 'allowed') throw new Error(`expected allow, got ${outcome(verdict)}`);
    return verdict.risks_touched;
  }

  test('upsert-variable touches upsert-variable alone', () => {
    expect(touched('upsertVariable')).toEqual(['railway.upsert-variable']);
  });

  test('delete-variable touches upsert-variable alone', () => {
    expect(touched('deleteVariable')).toEqual(['railway.upsert-variable']);
  });

  test('upsert-variables without replace touches upsert-variable alone', () => {
    expect(touched('upsertVariables')).toEqual(['railway.upsert-variable']);
  });

  test('upsert-variables with replace: true also touches bulk-variables-replace', () => {
    expect(touched('replaceVariables')).toEqual(everyVariableRisk);
  });

  test.each([
    ['an empty payload', { variables: {} }],
    ['a payload that is not an object', { variables: 'A=1' }],
    ['a missing payload', {}],
    ['a replace flag that is not a boolean', { variables: { A: '1' }, replace: 'true' }],
  ])('upsert-variables with %s is treated as a replace', (_label, extra) => {
    const verdict = decide(
      'railway__upsert-variables',
      { ...target, ...extra },
      [project()],
      ['railway.upsert-variable'],
    );
    expect(outcome(verdict)).toBe('deny: railway.bulk-variables-replace');
  });

  test('a single-variable write without a name is refused by the classifier', () => {
    for (const tool of ['railway__upsert-variable', 'railway__delete-variable']) {
      for (const name of [undefined, '']) {
        const verdict = decide(tool, { ...target, name }, [project()], everyVariableRisk);
        expect(outcome(verdict)).toBe('classify-denied: name: required.');
      }
    }
  });
});

// ─── Each mission, call by call ──────────────────────────────────────────────

describe('railway missions — decision per call', () => {
  test('read-only : reads of account, runtime and logs ; nothing else', () => {
    expect(runAll(missionRisks('read-only'))).toEqual({
      whoami: 'allow',
      listServices: 'allow',
      getLogs: 'allow',
      listVariables: 'deny: railway.read-variables',
      redeploy: 'deny: railway.deploy',
      acceptDeploy: 'deny: railway.deploy',
      upsertVariable: 'deny: railway.upsert-variable',
      deleteVariable: 'deny: railway.upsert-variable',
      upsertVariables: 'deny: railway.upsert-variable',
      replaceVariables: 'deny: railway.bulk-variables-replace, railway.upsert-variable',
      createProject: 'deny: railway.create-project',
      agent:
        'deny: railway.agent-action, railway.bulk-variables-replace, ' +
        'railway.deploy, railway.upsert-variable',
    });
  });

  test('developer : deploys and single-variable writes, no destructive replace', () => {
    expect(runAll(missionRisks('developer'))).toEqual({
      whoami: 'allow',
      listServices: 'allow',
      getLogs: 'allow',
      listVariables: 'allow',
      redeploy: 'allow',
      acceptDeploy: 'allow',
      upsertVariable: 'allow',
      deleteVariable: 'allow',
      upsertVariables: 'allow',
      replaceVariables: 'deny: railway.bulk-variables-replace',
      createProject: 'deny: railway.create-project',
      agent: 'deny: railway.agent-action, railway.bulk-variables-replace',
    });
  });

  test('developer on its prod holding : no variable values ; writes pass the risk step', () => {
    // The `approval` gate the holding sets is applied after this step, by the gateway.
    expect(runAll(missionRisks('developer-prod'))).toEqual({
      whoami: 'allow',
      listServices: 'allow',
      getLogs: 'allow',
      listVariables: 'deny: railway.read-variables',
      redeploy: 'allow',
      acceptDeploy: 'allow',
      upsertVariable: 'allow',
      deleteVariable: 'allow',
      upsertVariables: 'allow',
      replaceVariables: 'deny: railway.bulk-variables-replace',
      createProject: 'deny: railway.create-project',
      agent: 'deny: railway.agent-action, railway.bulk-variables-replace',
    });
  });

  test('operator : everything but the agent meta-tool', () => {
    expect(runAll(missionRisks('operator'))).toEqual({
      whoami: 'allow',
      listServices: 'allow',
      getLogs: 'allow',
      listVariables: 'allow',
      redeploy: 'allow',
      acceptDeploy: 'allow',
      upsertVariable: 'allow',
      deleteVariable: 'allow',
      upsertVariables: 'allow',
      replaceVariables: 'allow',
      createProject: 'allow',
      agent: 'deny: railway.agent-action',
    });
  });

  test('railway-agent needs agent-action on top of every write risk it could take', () => {
    const accepted = [...missionRisks('operator'), 'railway.agent-action'];
    expect(run('agent', accepted)).toBe('allow');
    expect(run('agent', [...missionRisks('developer'), 'railway.agent-action'])).toBe(
      'deny: railway.bulk-variables-replace',
    );
  });

  test('the agent meta-tool asks first below Autonomous ; the fallback is in no macro-action', () => {
    for (const trustLevel of ['careful', 'trusting'] as const) {
      const line = policyFromMacroActions(railwayPlugin, { 'ask-agent': trustLevel }).find(
        (e) => e.risk_id === 'railway.agent-action',
      );
      expect(line?.gate, trustLevel).toBe('approval');
    }
    const listed = (railwayPlugin.catalog.macro_actions ?? []).flatMap((a) =>
      a.entries.map((e) => e.risk_id),
    );
    expect(listed).not.toContain('railway.uncategorized-write');
  });
});

// ─── No qualifier : the owner's label on a project changes no risk ──────────

describe('railway risks — one id whatever the project is', () => {
  test('list-variables needs read-variables : read-runtime is covered, and not enough', () => {
    const verdict = decide(...CALLS.listVariables, [project()], missionRisks('read-only'));
    expect(outcome(verdict)).toBe('deny: railway.read-variables');
    if (verdict.outcome !== 'denied') throw new Error('unreachable');
    expect(verdict.covered_risks).toContain('railway.read-runtime');
  });

  test('a stray environment on the resource qualifies nothing : Railway has no service label', () => {
    const labelled: Resource = { ...project(), env: 'prod' };
    expect(
      outcome(decide(...CALLS.redeploy, [labelled], ['railway.read-runtime', 'railway.deploy'])),
    ).toBe('allow');
    expect(outcome(decide(...CALLS.redeploy, [labelled], ['railway[prod].deploy']))).toBe(
      'deny: railway.deploy',
    );
  });

  test('the agent meta-tool needs every write risk it could take, whatever the mission holds', () => {
    expect(run('agent', missionRisks('operator'))).toBe('deny: railway.agent-action');
    expect(run('agent', ['railway.agent-action'])).toBe(
      'deny: railway.bulk-variables-replace, railway.deploy, railway.upsert-variable',
    );
  });
});

// ─── `environmentId` is bound to the project the call is classified on ──────

describe('railway environmentId — must belong to the resolved project', () => {
  const accepted = [...missionRisks('operator'), 'railway.agent-action'];
  const [other] = environmentResources({
    id: OTHER_PROJECT,
    name: 'billing',
    environments: [{ id: OTHER_ENV_ID, name: 'production' }],
    services: [{ id: SERVICE, name: 'api' }],
  }) as [Resource];
  // Not under the project given: the unknown value, whatever other project holds it (P852).
  const foreignEnvironment = `classify-denied: '${OTHER_ENV_ID}' is not a known environment`;

  test('accept-deploy on an environment of a project outside the mission is refused', () => {
    const verdict = decide(
      'railway__accept-deploy',
      { projectId: PROJECT, environmentId: OTHER_ENV_ID },
      [project()],
      accepted,
    );
    expect(outcome(verdict)).toBe(foreignEnvironment);
    // Without projectId, the single project is never taken : the environment names none.
    const alone = decide(
      'railway__accept-deploy',
      { environmentId: OTHER_ENV_ID },
      [project()],
      accepted,
    );
    expect(outcome(alone)).toMatch(/^classify-denied: '[^']+' is not a known environment$/);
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
  ])('%s with an explicit projectId and a foreign environmentId is refused', (tool, extra) => {
    const args = { projectId: PROJECT, environmentId: OTHER_ENV_ID, ...extra };
    expect(outcome(decide(tool, args, [project()], accepted))).toBe(foreignEnvironment);
    // Same refusal when the other project is in the mission : the two ids must agree.
    expect(outcome(decide(tool, args, [project(), other], accepted))).toBe(foreignEnvironment);
  });

  test('a call naming an environment is refused when the project has none discovered', () => {
    // A resource naming its project, but no environment list stored for it.
    const undiscovered: Resource = {
      service: 'railway',
      ref: `${PROJECT}:${ENV_ID}`,
      displayName: 'api/main',
      metadata: { project: { id: PROJECT, name: 'api' }, services: [{ id: SERVICE, name: 'api' }] },
    };
    // P852: no fact of discovery on the project, which may be outside the mission.
    const unknown = /^classify-denied: '[^']+' is not a known environment$/;
    expect(
      outcome(
        decide(
          'railway__accept-deploy',
          { projectId: PROJECT, environmentId: ENV_ID },
          [undiscovered],
          accepted,
        ),
      ),
    ).toMatch(unknown);
    expect(
      outcome(
        decide(
          ...CALLS.redeploy,
          [{ ...undiscovered, metadata: { ...undiscovered.metadata, environments: 'nope' } }],
          accepted,
        ),
      ),
    ).toMatch(unknown);
    // `list-services` fans out to the project's environments : none known, it is refused too.
    expect(outcome(decide(...CALLS.listServices, [undiscovered], accepted))).toMatch(
      /^classify-denied: '[^']+' is not a known project$/,
    );
  });

  test('accept-deploy without a usable environmentId is refused', () => {
    for (const environmentId of [undefined, 42, 'a b']) {
      const verdict = decide('railway__accept-deploy', { environmentId }, [project()], accepted);
      expect(outcome(verdict)).toMatch(/^classify-denied: environmentId: /);
    }
  });

  test('with two projects, accept-deploy is classified on the project owning the environment', () => {
    const resources = [project(), other];
    const classified = railwayPlugin.classify(
      'railway__accept-deploy',
      { environmentId: OTHER_ENV_ID },
      resources,
    );
    if ('denied' in classified) throw new Error(classified.denied);
    const slices = JSON.stringify(classified.slices);
    expect(slices).toContain(OTHER_PROJECT);
    expect(slices).not.toContain(PROJECT);
    expect(
      outcome(
        decide('railway__accept-deploy', { environmentId: OTHER_ENV_ID }, resources, [
          'railway.deploy',
        ]),
      ),
    ).toBe('allow');
  });
});

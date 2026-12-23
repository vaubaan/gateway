/**
 * Unit tests for `partsOfVercel(tool, args, resources)` — the split, on the inputs of the 5.x
 * classifier suite.
 *
 * Each test pins down :
 *   - the parts of a given (tool, args) call : on the team, on the project, or on one of its
 *     environments,
 *   - the four rules the classifier kept and the split keeps (fan-out, delete-all-envs,
 *     bypass-token-mint, plaintext-read),
 *   - the custom REST tools surface (domains, project-settings, env-var CRUD),
 *   - what is refused : a projectId the account does not hold, an unreadable `target`, an
 *     argument the schema does not declare,
 *   - arguments the service never sees do not select the environment (`deploy_to_vercel` is
 *     always on production).
 *
 * The 5.x slices also carried secondary identifiers (a domain, a deployment, an env var key)
 * for the audit only : no rule read them, and parts name the project or its environment alone.
 */
import { describe, expect, test } from 'vitest';

import { type Resource } from '@vaubaan/plugin-sdk';

import { isAccountTool, PROJECT_ID_MISSING } from '../../src/call.ts';
import { ACTION, partsOfVercel } from '../../src/parts.ts';

const team: Resource = { service: 'vercel', ref: 'team_abc', type: 'team', displayName: 'team' };
const resource: Resource = {
  service: 'vercel',
  ref: 'prj_abc',
  type: 'project',
  parent: 'team_abc',
  displayName: 'prj_abc',
};

/** A project tool names its project (never deduced) : `prj_abc` unless the call names its own. */
const onProject = (tool: string, args: Record<string, unknown>) =>
  isAccountTool(tool) || 'projectId' in args ? args : { projectId: 'prj_abc', ...args };

/** The parts of a call, each as `type:resource:action`. */
function split(tool: string, args: Record<string, unknown> = {}) {
  const result = partsOfVercel(tool, onProject(tool, args), [team, resource]);
  if ('declined' in result) {
    throw new Error(`unexpected denial: ${result.declined}`);
  }
  return result.parts.map((p) => `${p.type}:${p.resource}:${p.action}`);
}

const T = (action: string) => `team:team_abc:${action}`;
const P = (...actions: string[]) => actions.map((action) => `project:prj_abc:${action}`);
const E = (env: 'production' | 'preview' | 'development', action: string) =>
  `environment:prj_abc:${env}:${action}`;
const ALL_ENVS_WRITE = [
  E('production', ACTION.envVarWrite),
  E('preview', ACTION.envVarWrite),
  E('development', ACTION.envVarWrite),
  ...P(ACTION.envVarFanOut),
];

describe('partsOfVercel — reads', () => {
  test('search_vercel_documentation → read-public on the team', () => {
    expect(split('vercel__search_vercel_documentation')).toEqual([T(ACTION.readPublic)]);
  });

  test('list_teams → read-account on the team', () => {
    expect(split('vercel__list_teams')).toEqual([T(ACTION.readAccount)]);
  });

  test('list_projects → read-account on the team', () => {
    expect(split('vercel__list_projects')).toEqual([T(ACTION.readAccount)]);
  });

  test('get_project → read-project', () => {
    expect(split('vercel__get_project', { projectId: 'prj_abc' })).toEqual(P(ACTION.readProject));
  });

  test('list_project_domains → read-project', () => {
    expect(split('vercel__list_project_domains', { projectId: 'prj_abc' })).toEqual(
      P(ACTION.readProject),
    );
  });

  test('list_deployments → read-deployment, with read-project', () => {
    expect(split('vercel__list_deployments', { projectId: 'prj_abc' })).toEqual(
      P(ACTION.readDeployment, ACTION.readProject),
    );
  });

  test('get_deployment with idOrUrl → read-deployment, with read-project', () => {
    expect(split('vercel__get_deployment', { idOrUrl: 'dep_xyz', projectId: 'prj_abc' })).toEqual(
      P(ACTION.readDeployment, ACTION.readProject),
    );
  });

  test('get_runtime_logs → read-deployment, with read-project', () => {
    expect(
      split('vercel__get_runtime_logs', { projectId: 'prj_abc', deploymentId: 'dep_xyz' }),
    ).toEqual(P(ACTION.readDeployment, ACTION.readProject));
  });

  test('get_runtime_logs names no environment, whatever its `environment` filter', () => {
    const p = { projectId: 'prj_abc', deploymentId: 'dep_xyz' };
    // A value the upstream schema refuses is forwarded as given : not a denial.
    for (const environment of ['production', 'preview', 'development', 'prod', 42]) {
      expect(split('vercel__get_runtime_logs', { ...p, environment }), String(environment)).toEqual(
        P(ACTION.readDeployment, ACTION.readProject),
      );
    }
  });

  test('list_env_vars (decrypt=false) → read-env-var, with read-project', () => {
    expect(split('vercel__list_env_vars', { projectId: 'prj_abc' })).toEqual(
      P(ACTION.readEnvVar, ACTION.readProject),
    );
  });
});

describe('partsOfVercel — bug-fix #4 : decrypt=true adds the plaintext read', () => {
  test('list_env_vars decrypt=true → read-env-var AND read-env-var-plaintext', () => {
    expect(split('vercel__list_env_vars', { projectId: 'prj_abc', decrypt: true })).toEqual(
      P(ACTION.readEnvVar, ACTION.readEnvVarPlaintext, ACTION.readProject),
    );
  });
});

describe('partsOfVercel — writes (deploy)', () => {
  test('deploy_to_vercel → deploy on production : the upstream tool has no target', () => {
    expect(split('vercel__deploy_to_vercel', { projectId: 'prj_abc' })).toEqual([
      E('production', ACTION.deploy),
    ]);
  });

  test('deploy_to_vercel with a `target` is refused : the tool takes none, and a deploy that reads "preview" would still go to prod', () => {
    for (const target of ['production', 'preview', 'development', 'staging', ['preview'], 42]) {
      expect(
        partsOfVercel('vercel__deploy_to_vercel', { projectId: 'prj_abc', target }, [
          team,
          resource,
        ]),
      ).toEqual({
        declined:
          "target: not an argument of 'vercel__deploy_to_vercel' — nothing reads it, so it is not sent.",
      });
    }
  });
});

describe('partsOfVercel — bug-fix #3 : get_access_to_vercel_url is a credential mint', () => {
  test('gives mint-bypass-token (not read-deployment)', () => {
    for (const url of ['https://dep-foo.vercel.app/admin', 'https://dep-foo.vercel.app/']) {
      expect(split('vercel__get_access_to_vercel_url', { projectId: 'prj_abc', url })).toEqual(
        P(ACTION.mintBypassToken),
      );
    }
  });

  test('a `url` that is not an http(s) URL is denied, as `execute` refuses it', () => {
    expect(
      partsOfVercel('vercel__get_access_to_vercel_url', { projectId: 'prj_abc', url: 'dep-foo' }, [
        team,
        resource,
      ]),
    ).toEqual({ declined: 'url: expected an absolute http(s) URL of a deployment.' });
  });
});

describe('partsOfVercel — bug-fix #1 : upsert_env_var fan-out', () => {
  test('target=[preview] → one environment, no fan-out', () => {
    expect(
      split('vercel__upsert_env_var', {
        projectId: 'prj_abc',
        key: 'API_URL',
        value: 'x',
        target: ['preview'],
      }),
    ).toEqual([E('preview', ACTION.envVarWrite)]);
  });

  test('target=[production] → production alone, no fan-out', () => {
    expect(
      split('vercel__upsert_env_var', {
        projectId: 'prj_abc',
        key: 'STRIPE',
        value: 'x',
        target: ['production'],
      }),
    ).toEqual([E('production', ACTION.envVarWrite)]);
  });

  test('target=[production,preview,development] → the 3 environments + the fan-out', () => {
    expect(
      split('vercel__upsert_env_var', {
        projectId: 'prj_abc',
        key: 'DB_URL',
        value: 'x',
        target: ['production', 'preview', 'development'],
      }),
    ).toEqual(ALL_ENVS_WRITE);
  });

  test('target omitted → defaults to the 3 environments + the fan-out', () => {
    expect(
      split('vercel__upsert_env_var', { projectId: 'prj_abc', key: 'DB_URL', value: 'x' }),
    ).toEqual(ALL_ENVS_WRITE);
  });

  test('target=[] → the 3 environments + the fan-out, as when omitted', () => {
    expect(split('vercel__upsert_env_var', { key: 'K', value: 'x', target: [] })).toEqual(
      ALL_ENVS_WRITE,
    );
  });

  test.each([
    [['preview', 'Production']],
    [['preview', 'prod']],
    [['nope']],
    [['preview', 42]],
    [['preview', null]],
    [[['production']]],
    ['preview'],
    [null],
    [{ 0: 'preview' }],
    [true],
  ])('target=%j → refused, never split on the readable part alone', (target) => {
    expect(
      partsOfVercel(
        'vercel__upsert_env_var',
        { projectId: 'prj_abc', key: 'K', value: 'x', target },
        [team, resource],
      ),
    ).toEqual({
      declined:
        "target: expected an array of 'production', 'preview' or 'development' (omit it for all three)",
    });
  });
});

describe('partsOfVercel — bug-fix #2 : delete_env_var always touches all 3 environments', () => {
  test('delete_env_var with hint=preview → still the 3 environments + the fan-out', () => {
    expect(
      split('vercel__delete_env_var', { projectId: 'prj_abc', id: 'env_xyz', target: 'preview' }),
    ).toEqual(ALL_ENVS_WRITE);
  });

  test('delete_env_var without target hint also fans out', () => {
    expect(split('vercel__delete_env_var', { projectId: 'prj_abc', id: 'env_xyz' })).toEqual(
      ALL_ENVS_WRITE,
    );
  });
});

describe('partsOfVercel — custom REST tools (project settings, domains, protection)', () => {
  test('update_project_settings → project-settings-write', () => {
    expect(
      split('vercel__update_project_settings', { projectId: 'prj_abc', rootDirectory: 'app' }),
    ).toEqual(P(ACTION.projectSettingsWrite));
  });

  test('disconnect_git → project-settings-write (the build pipeline)', () => {
    expect(split('vercel__disconnect_git', { projectId: 'prj_abc' })).toEqual(
      P(ACTION.projectSettingsWrite),
    );
  });

  test('add_project_domain → domain-write, whatever the name', () => {
    for (const name of ['staging', 'www.example.com']) {
      expect(split('vercel__add_project_domain', { projectId: 'prj_abc', name }), name).toEqual(
        P(ACTION.domainWrite),
      );
    }
  });

  test('verify_project_domain → domain-write', () => {
    expect(
      split('vercel__verify_project_domain', { projectId: 'prj_abc', domain: 'staging' }),
    ).toEqual(P(ACTION.domainWrite));
  });

  test('remove_project_domain → domain-write', () => {
    expect(
      split('vercel__remove_project_domain', { projectId: 'prj_abc', domain: 'staging' }),
    ).toEqual(P(ACTION.domainWrite));
  });
});

describe('partsOfVercel — toolbar surface', () => {
  test('list_toolbar_threads → read-deployment, with read-project, under the project', () => {
    expect(split('vercel__list_toolbar_threads', { projectId: 'prj_abc' })).toEqual(
      P(ACTION.readDeployment, ACTION.readProject),
    );
  });

  // The thread-addressed tools are refused : see binding.test.ts.
});

describe('partsOfVercel — one spelling per argument, the one of the schema', () => {
  test('project_id is not an argument : it names no project, and the call that carries it is refused', () => {
    expect(
      partsOfVercel('vercel__get_project', { projectId: 'prj_abc', project_id: 'prj_other' }, [
        team,
        resource,
      ]),
    ).toEqual({
      declined:
        "project_id: not an argument of 'vercel__get_project' — nothing reads it, so it is not sent.",
    });
    // The project is resolved first : the missing `projectId` is what is said.
    expect(
      partsOfVercel('vercel__get_project', { project_id: 'prj_abc' }, [
        team,
        resource,
        { service: 'vercel', ref: 'prj_site', type: 'project', displayName: 'site' },
      ]),
    ).toEqual({
      declined: PROJECT_ID_MISSING,
    });
  });

  test('verify / remove read `domain`, add reads `name`', () => {
    // The other spelling is not read : the domain is missing, and `execute`
    // would refuse the call for the same reason.
    expect(
      partsOfVercel('vercel__verify_project_domain', { projectId: 'prj_abc', name: 'staging' }, [
        team,
        resource,
      ]),
    ).toEqual({ declined: 'domain: missing or malformed domain name' });
    expect(
      partsOfVercel('vercel__add_project_domain', { projectId: 'prj_abc', domain: 'staging' }, [
        team,
        resource,
      ]),
    ).toEqual({
      declined: 'name: missing or malformed domain name',
    });
  });
});

describe('partsOfVercel — denials', () => {
  test('unknown tool → declined', () => {
    expect(partsOfVercel('vercel__bogus', {}, [team, resource])).toEqual({
      declined: "unknown vercel tool 'vercel__bogus'.",
    });
  });

  test('projectId outside the account resources → declined as an unknown project', () => {
    expect(
      partsOfVercel('vercel__get_project', { projectId: 'prj_unbound' }, [team, resource]),
    ).toEqual({
      declined: "'prj_unbound' is not a known project",
      unknown: { type: 'project', ref: 'prj_unbound' },
    });
  });
});

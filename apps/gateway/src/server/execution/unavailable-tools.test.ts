/**
 * A tool the way an account was connected cannot run (`unavailableTools` of
 * its key's alternative, read from the fields kept in clear) leaves
 * `tools/list` when no account of the mission runs it, and a call is refused
 * `tool-unavailable` with the plugin's reason and what runs the tool (spec §4.1).
 * Vercel: a key scoped to one project cannot run what needs Vercel's MCP server.
 */
import vercelPlugin from '@vaubaan/plugin-vercel';
import type { MissionContext } from '@vaubaan/gateway-core';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { toolUnavailableOn } from './resource-stage';
import { callableTools } from './tools';

const registry = createRegistry([vercelPlugin]);
const project = {
  id: 'acc_p',
  service: 'vercel',
  display_name: 'Vercel app',
  public_fields: { project_id: 'prj_abc' },
};
const team = {
  id: 'acc_t',
  service: 'vercel',
  display_name: 'Vercel acme',
  public_fields: { team_id: 'team_abc' },
};

const context = (accounts: readonly object[]): MissionContext =>
  ({
    mission: { id: 'm' },
    accounts,
    resources: [],
    policy: [{ risk_id: 'vercel.read-deployment' }],
  }) as unknown as MissionContext;

const names = (ctx: MissionContext): string[] => callableTools(ctx, registry).map((t) => t.name);

describe('a Vercel account scoped to one project', () => {
  it('lists only what the plugin serves without Vercel’s MCP server', () => {
    const listed = names(context([project]));
    expect(listed).toContain('vercel__web_fetch_vercel_url');
    expect(listed).toContain('vercel__list_deployments');
    expect(listed).toContain('vercel__list_env_vars');
    expect(listed).not.toContain('vercel__get_runtime_logs');
    expect(listed).not.toContain('vercel__get_access_to_vercel_url');
    expect(listed.length).toBeLessThan(vercelPlugin.tools.length);
  });

  it('a team account lists every tool, and lists it again beside a project account', () => {
    expect(names(context([team]))).toHaveLength(vercelPlugin.tools.length);
    expect(names(context([project, team]))).toHaveLength(vercelPlugin.tools.length);
  });

  it('a call is refused tool-unavailable, naming the team account as the way', () => {
    const refusal = toolUnavailableOn(vercelPlugin, project, 'vercel__get_runtime_logs');
    expect(refusal).toMatchObject({
      code: 'tool-unavailable',
      tool: 'vercel__get_runtime_logs',
      account: { id: 'acc_p', name: 'Vercel app' },
    });
    expect(refusal?.hint).toContain('scoped to the team');
    expect(toolUnavailableOn(vercelPlugin, team, 'vercel__get_runtime_logs')).toBeNull();
    expect(toolUnavailableOn(vercelPlugin, project, 'vercel__web_fetch_vercel_url')).toBeNull();
  });
});

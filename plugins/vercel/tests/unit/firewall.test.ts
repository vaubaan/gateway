/**
 * The five firewall (WAF) tools : the actions of the parts each call gives,
 * and the REST request `execute` sends — method, URL with the pinned team and
 * the project, JSON body — plus the "argument required" refusals.
 *
 * No test reaches the network : an unmatched request rejects.
 */
import { describe, expect, test } from 'vitest';
import { executeContextOf, mockFetch } from '@vaubaan/plugin-sdk/testing';

import { vercelPlugin, VERCEL_API_BASE } from '../../src/index.ts';
import { app, ctx, TEAM, text, executeOnProject, partsOnProject } from './fixtures.ts';

const CONFIG_URL = `${VERCEL_API_BASE}/v1/security/firewall/config?teamId=${TEAM}&projectId=prj_abc`;
const ACTIVE_URL = `${VERCEL_API_BASE}/v1/security/firewall/config/active?teamId=${TEAM}&projectId=prj_abc`;

/** The actions of the parts of one call of the single-project mission, every part on `app`. */
function classified(tool: string, args: Record<string, unknown>) {
  const out = partsOnProject(tool, args, [app]);
  if ('declined' in out) throw new Error(`unexpected denial: ${out.declined}`);
  for (const part of out.parts)
    expect(part).toMatchObject({ type: 'project', resource: 'prj_abc' });
  return out.parts.map((part) => part.action);
}

describe('partsOfVercel — firewall tools', () => {
  test('get_firewall_config → firewall-read and the baseline read-project', () => {
    // `vercel.read-project` comes with every project read ; the dedicated `firewall-read` is
    // the one a mission must add to it.
    expect(classified('vercel__get_firewall_config', {})).toEqual([
      'vercel.firewall-read',
      'vercel.read-project',
    ]);
  });

  test('toggle_firewall → firewall-write', () => {
    expect(classified('vercel__toggle_firewall', { enabled: false })).toEqual([
      'vercel.firewall-write',
    ]);
  });

  test('upsert_firewall_rule → firewall-rule-write, on update and on insert', () => {
    expect(classified('vercel__upsert_firewall_rule', { name: 'r', ruleId: 'rule_1' })).toEqual([
      'vercel.firewall-rule-write',
    ]);
    expect(classified('vercel__upsert_firewall_rule', { name: 'r' })).toEqual([
      'vercel.firewall-rule-write',
    ]);
  });

  test('remove_firewall_rule → firewall-rule-write', () => {
    expect(classified('vercel__remove_firewall_rule', { ruleId: 'rule_1' })).toEqual([
      'vercel.firewall-rule-write',
    ]);
  });

  test('manage_ip_blocking → ip-rule-write, on remove and on insert', () => {
    expect(classified('vercel__manage_ip_blocking', { operation: 'remove', id: 'ip_1' })).toEqual([
      'vercel.ip-rule-write',
    ]);
    expect(
      classified('vercel__manage_ip_blocking', { operation: 'insert', ip: '10.0.0.0/8' }),
    ).toEqual(['vercel.ip-rule-write']);
  });

  test('a firewall tool on a project outside the mission is denied', () => {
    expect(partsOnProject('vercel__toggle_firewall', { projectId: 'prj_other' }, [app])).toEqual({
      declined: "'prj_other' is not a known project",
      unknown: { type: 'project', ref: 'prj_other' },
    });
  });
});

describe('executeVercel — request shapes of the firewall tools', () => {
  test('get_firewall_config GETs the active configuration without a body', async () => {
    const fetch = mockFetch([{ method: 'GET', url: ACTIVE_URL, body: { firewallEnabled: true } }]);
    const result = await executeOnProject(ctx(fetch), 'vercel__get_firewall_config', {});
    expect(JSON.parse(text(result))).toEqual({ firewallEnabled: true });
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]!.body).toBeNull();
  });

  test('toggle_firewall PATCHes firewallEnabled ; a non-boolean `enabled` fails first', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: CONFIG_URL, body: { ok: true } }]);
    const result = await executeOnProject(ctx(fetch), 'vercel__toggle_firewall', {
      projectId: 'prj_abc',
      enabled: false,
    });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls[0]!.json).toEqual({ action: 'firewallEnabled', value: false });

    for (const enabled of [undefined, 'false', 0]) {
      const refused = await executeOnProject(ctx(fetch), 'vercel__toggle_firewall', {
        enabled,
      });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toMatch(/enabled \(boolean\) is required/);
    }
    expect(fetch.calls).toHaveLength(1);
  });

  test('upsert_firewall_rule inserts without ruleId and updates with one', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: CONFIG_URL, body: { ok: true } }]);
    const rule = {
      name: 'block-admin',
      description: 'no admin from outside',
      active: true,
      conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/admin' }] }],
      action: { type: 'deny' },
    };
    await executeOnProject(ctx(fetch), 'vercel__upsert_firewall_rule', {
      ...rule,
    });
    expect(fetch.calls[0]!.json).toEqual({ action: 'rules.insert', value: rule });

    await executeOnProject(ctx(fetch), 'vercel__upsert_firewall_rule', {
      ...rule,
      ruleId: 'rule_1',
    });
    expect(fetch.calls[1]!.json).toEqual({ action: 'rules.update', id: 'rule_1', value: rule });

    const refused = await executeOnProject(ctx(fetch), 'vercel__upsert_firewall_rule', {
      active: true,
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/name is required/);
    expect(fetch.calls).toHaveLength(2);
  });

  test('remove_firewall_rule PATCHes rules.remove ; a missing ruleId fails first', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: CONFIG_URL, body: { ok: true } }]);
    await executeOnProject(ctx(fetch), 'vercel__remove_firewall_rule', { ruleId: 'rule_1' });
    expect(fetch.calls[0]!.json).toEqual({ action: 'rules.remove', id: 'rule_1' });

    const refused = await executeOnProject(ctx(fetch), 'vercel__remove_firewall_rule', {});
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/ruleId is required/);
    expect(fetch.calls).toHaveLength(1);
  });

  test('manage_ip_blocking inserts an IP rule or removes one by id ; missing arguments fail first', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: CONFIG_URL, body: { ok: true } }]);
    await executeOnProject(ctx(fetch), 'vercel__manage_ip_blocking', {
      operation: 'insert',
      ip: '10.0.0.0/8',
      hostname: 'app.example.com',
      action: 'deny',
      notes: 'scanner',
    });
    expect(fetch.calls[0]!.json).toEqual({
      action: 'ip.insert',
      value: { hostname: 'app.example.com', ip: '10.0.0.0/8', action: 'deny', notes: 'scanner' },
    });

    await executeOnProject(ctx(fetch), 'vercel__manage_ip_blocking', {
      operation: 'remove',
      id: 'ip_1',
    });
    expect(fetch.calls[1]!.json).toEqual({ action: 'ip.remove', id: 'ip_1' });

    for (const [args, message] of [
      [{ operation: 'insert' }, /ip is required for insert/],
      [{ operation: 'remove' }, /id is required for remove/],
      [{ operation: 'purge' }, /operation must be 'insert' or 'remove'/],
      [{}, /operation must be 'insert' or 'remove'/],
    ] as const) {
      const refused = await executeOnProject(ctx(fetch), 'vercel__manage_ip_blocking', args);
      expect(refused.isError).toBe(true);
      expect(text(refused)).toMatch(message);
    }
    expect(fetch.calls).toHaveLength(2);
  });
});

describe('executeVercel — get_firewall_config on a project without a firewall configuration', () => {
  const notFound = { error: { code: 'not_found', message: 'Config not found' } };

  test('404 "Config not found" answers an absent configuration, not an error (team mode)', async () => {
    const fetch = mockFetch([{ method: 'GET', url: ACTIVE_URL, status: 404, body: notFound }]);
    const result = await executeOnProject(ctx(fetch), 'vercel__get_firewall_config', {});
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(text(result))).toMatchObject({ projectId: 'prj_abc', active: null });
  });

  test('the same in project mode (no teamId)', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${VERCEL_API_BASE}/v1/security/firewall/config/active?projectId=prj_abc`,
        status: 404,
        body: notFound,
      },
    ]);
    const result = await executeOnProject(
      executeContextOf(vercelPlugin, {
        credential: {
          kind: 'api-key',
          fields: { token: 'vcp_secret', project_id: 'prj_abc' },
          metadata: {},
        },
        fetch,
        resources: [app],
      }),
      'vercel__get_firewall_config',
      {},
    );
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(text(result))).toMatchObject({ projectId: 'prj_abc', active: null });
  });

  test('any other 404, or another failure, is still thrown', async () => {
    const other = mockFetch([
      {
        method: 'GET',
        url: ACTIVE_URL,
        status: 404,
        body: { error: { code: 'not_found', message: 'Project not found' } },
      },
    ]);
    await expect(
      executeOnProject(ctx(other), 'vercel__get_firewall_config', {}),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 404 });

    const broken = mockFetch([{ method: 'GET', url: ACTIVE_URL, status: 500, body: notFound }]);
    await expect(
      executeOnProject(ctx(broken), 'vercel__get_firewall_config', {}),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 500 });
  });
});

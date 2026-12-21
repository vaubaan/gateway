/**
 * The `github-org` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the organization is the root, its secrets and variables under it; the use cases replayed on
 * the demo data under the default limits. A wrong split is a security hole (risk model §7).
 */
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ROOT_REF, ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import githubOrgDemo from '../../src/demo.ts';
import githubOrgPlugin, {
  ACTION,
  notInOrganization,
  partsOfGithubOrg,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(githubOrgPlugin, githubOrgDemo);
const parts = (tool: string, args: Record<string, unknown>) =>
  partsOfGithubOrg(tool, args, resources);

describe('github-org in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), githubOrgPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(githubOrgPlugin)).not.toThrow();
  });

  it('tells the agent nothing of what its mission does not reach when it declines a call', () => {
    expect(() => assertDeclinesTellNothing(githubOrgPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(githubOrgPlugin, githubOrgDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(githubOrgPlugin, githubOrgDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists on the organization, the root, since a listing names no item', () => {
    expect(parts(TOOL.listVariables, {})).toEqual({
      parts: [{ type: 'organization', resource: 'nordwind', action: ACTION.listVariables }],
    });
  });

  it('tells naming repositories apart from opening a secret to every one', () => {
    const set = (visibility: string, more: Record<string, unknown> = {}) =>
      parts(TOOL.setSecret, { name: 'NPM_TOKEN', value: 'v', visibility, ...more });
    const secret = (action: string) => ({
      type: 'secret',
      resource: 'secrets:NPM_TOKEN',
      action,
      fields: { name: 'NPM_TOKEN' },
    });
    expect(set('selected', { repositories: ['nordwind/web'] })).toEqual({
      parts: [secret(ACTION.secretWrite), secret(ACTION.secretReach)],
    });
    for (const wide of ['all', 'private']) {
      expect(set(wide)).toEqual({
        parts: [secret(ACTION.secretWrite), secret(ACTION.secretReachWide)],
      });
    }
  });

  it('keeps a secret and a variable of the same name apart, each named for the rules', () => {
    const named = { name: 'REGION' };
    expect(parts(TOOL.deleteSecret, { name: 'REGION' })).toEqual({
      parts: [
        { type: 'secret', resource: 'secrets:REGION', action: ACTION.secretDelete, fields: named },
      ],
    });
    expect(parts(TOOL.deleteVariable, { name: 'REGION' })).toEqual({
      parts: [
        {
          type: 'variable',
          resource: 'variables:REGION',
          action: ACTION.variableDelete,
          fields: named,
        },
      ],
    });
  });

  it("declines on the gateway's constant root: an organization's root is its login", () => {
    const hosted = [
      ...resources.filter((r) => r.type !== 'organization'),
      {
        service: 'github-org',
        ref: ACCOUNT_ROOT_REF,
        displayName: 'nordwind',
        type: 'organization',
      },
    ];
    expect(partsOfGithubOrg(TOOL.listSecrets, {}, hosted)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('declines a repository of another organization, and an account whose root is unknown', () => {
    expect(
      parts(TOOL.setSecretRepositories, { name: 'DEPLOY_KEY', repositories: ['acme/web'] }),
    ).toEqual({ declined: notInOrganization('acme/web', 'nordwind') });
    const noRoot = resources.filter((r) => r.type !== 'organization');
    expect(partsOfGithubOrg(TOOL.listSecrets, {}, noRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });
});

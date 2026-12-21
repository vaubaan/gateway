/**
 * The `github` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the repository as the root, its branches under it, a write one action whatever the
 * branch's name; the use cases replayed on the demo data. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertFieldsDescribeResources,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import githubDemo from '../../src/demo.ts';
import githubPlugin, { ACTION, partsOfGithub, TOOL } from '../../src/index.ts';

const resources = demoResources(githubPlugin, githubDemo);
const repo = { owner: 'ada', repo: 'shop' };
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfGithub(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome;
};

describe('github in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), githubPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(githubPlugin)).not.toThrow();
  });

  it('tells the agent nothing of what its mission does not reach when it declines a call', () => {
    expect(() => assertDeclinesTellNothing(githubPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(githubPlugin, githubDemo);
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(githubPlugin, githubDemo);
    // Risk model §4.6: a busy day of the use cases, ×2 to ×1 by row, rounded up (defaultLimitFrom).
    for (const volume of volumes.filter((v) => v.suggestedLimit !== undefined)) {
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('writes on main and on a feature branch with the same action: the labels tell them apart', () => {
    const write = (branch: string) =>
      parts(TOOL.createOrUpdateFile, { ...repo, branch, path: 'a.ts', content: 'x', message: 'm' })
        .parts;
    expect(write('main')).toEqual([
      { type: 'branch', resource: 'ada/shop:main', action: ACTION.branchWrite },
    ]);
    expect(write('feat/checkout')).toEqual([
      { type: 'branch', resource: 'ada/shop:feat/checkout', action: ACTION.branchWrite },
    ]);
  });

  it('creates a branch on the repository, and names what it creates', () => {
    expect(parts(TOOL.createBranch, { ...repo, branch: 'feat/new' })).toEqual({
      parts: [{ type: 'repository', resource: 'ada/shop', action: ACTION.branchCreate }],
      creates: { type: 'branch', parent: 'ada/shop', name: 'feat/new' },
    });
  });

  it('opens a pull request on the repository, its head and its base', () => {
    expect(
      parts(TOOL.createPullRequest, { ...repo, title: 't', head: 'feat/checkout', base: 'main' })
        .parts,
    ).toEqual([
      { type: 'repository', resource: 'ada/shop', action: ACTION.prWrite },
      { type: 'branch', resource: 'ada/shop:feat/checkout', action: ACTION.createPr },
      { type: 'branch', resource: 'ada/shop:main', action: ACTION.createPr },
    ]);
  });

  it("declines a pull request from a fork's branch: no branch of the repository holds ':'", () => {
    const outcome = partsOfGithub(
      TOOL.createPullRequest,
      { ...repo, title: 't', head: 'octo:feat/x', base: 'main' },
      resources,
    );
    expect('declined' in outcome && outcome.declined).toContain('by no single name');
  });

  it('merges on the base branch only, and a workflow file is an action of its own', () => {
    expect(parts(TOOL.mergePullRequest, { ...repo, pull_number: 1, base: 'main' }).parts).toEqual([
      { type: 'branch', resource: 'ada/shop:main', action: ACTION.branchWrite },
    ]);
    const workflow = parts(TOOL.deleteFile, {
      ...repo,
      branch: 'feat/checkout',
      path: '.github/workflows/ci.yml',
      message: 'm',
      sha: 'd',
    }).parts.map((p) => p.action);
    expect(workflow).toEqual([ACTION.branchWrite, ACTION.workflowWriteViaFile]);
  });

  it('names a branch GitHub accepts but slices could not carry, never "any"', () => {
    expect(parts(TOOL.getFileContents, { ...repo, path: 'a.ts', ref: 'feat/ü' }).parts).toEqual([
      { type: 'branch', resource: 'ada/shop:feat/ü', action: ACTION.readCode },
    ]);
  });
});

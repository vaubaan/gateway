/**
 * The `github-projects` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the project is the root, every
 * call one part on it; the use cases replayed on the demo data under the default limits.
 */
import { describe, expect, it } from 'vitest';

import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import githubProjectsDemo from '../../src/demo.ts';
import githubProjectsPlugin, {
  ACTION,
  EXCLUDED_LIST_PROJECTS,
  EXCLUDED_TOOL,
  MALFORMED_ITEM_ID,
  partsOfGithubProjects,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(githubProjectsPlugin, githubProjectsDemo);
const project = 'nordwind/3';

describe('github-projects in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), githubProjectsPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(githubProjectsPlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(githubProjectsPlugin, {
        noFacts:
          'its one resource, the project, is the account itself and discovery writes no fact on it',
      }),
    ).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(githubProjectsPlugin, githubProjectsDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(githubProjectsPlugin, githubProjectsDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('writes two fields of a card as one part on the project', () => {
    expect(
      partsOfGithubProjects(
        TOOL.updateProjectItem,
        {
          project,
          item_id: '5521',
          fields: [
            { id: 4101, value: 'a' },
            { id: 4102, value: null },
          ],
        },
        resources,
      ),
    ).toEqual({ parts: [{ type: 'project', resource: project, action: ACTION.itemWrite }] });
  });

  it('keeps a removal apart from a change', () => {
    expect(
      partsOfGithubProjects(TOOL.deleteProjectItem, { project, item_id: '5310' }, resources),
    ).toEqual({ parts: [{ type: 'project', resource: project, action: ACTION.itemDelete }] });
  });

  it('declines what its reader refuses: another project, a bad id, the excluded list', () => {
    expect(partsOfGithubProjects(TOOL.getProject, { project: 'nordwind/4' }, resources)).toEqual({
      declined:
        "project: 'nordwind/4' is not this account's project; github_projects__get_project reads it.",
    });
    expect(
      partsOfGithubProjects(TOOL.deleteProjectItem, { project, item_id: '01' }, resources),
    ).toEqual({ declined: MALFORMED_ITEM_ID });
    expect(partsOfGithubProjects(EXCLUDED_TOOL.listProjects, {}, resources)).toEqual({
      declined: EXCLUDED_LIST_PROJECTS,
    });
  });
});

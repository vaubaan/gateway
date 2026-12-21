/**
 * The `miro` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the team as the root, its boards under it; the use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import miroDemo from '../../src/demo.ts';
import miroPlugin, { ACTION, partsOfMiro, TOOL } from '../../src/index.ts';

const resources = demoResources(miroPlugin, miroDemo);
const TEAM = '3458764600000000001';
const BOARD = 'uXjVKq3Lm0A~';
const split = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMiro(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome;
};
const actions = (tool: string, args: Record<string, unknown>) =>
  split(tool, args).parts.map((part) => `${part.type}:${part.resource}:${part.action}`);

describe('miro in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), miroPlugin)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(miroPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(miroPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(miroPlugin, miroDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(miroPlugin, miroDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('creates a board on the team, and names what it creates', () => {
    expect(split(TOOL.boardCreate, { name: 'workshop-q1' })).toEqual({
      parts: [{ type: 'team', resource: TEAM, action: ACTION.boardCreate }],
      creates: { type: 'board', parent: TEAM, name: 'workshop-q1' },
    });
    const withoutRoot = resources.filter((r) => r.type !== 'team');
    expect(partsOfMiro(TOOL.listBoards, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('keeps the 5.x layers: an update of the canvas may delete items and frames', () => {
    expect(actions(TOOL.canvasUpdateFromSvg, { board: BOARD, svg: '<svg/>' })).toEqual([
      `board:${BOARD}:${ACTION.contentWrite}`,
      `board:${BOARD}:${ACTION.itemDelete}`,
      `board:${BOARD}:${ACTION.frameDelete}`,
    ]);
    expect(actions(TOOL.prototypeCreate, { board: BOARD, html_contents: ['<p/>'] })).toEqual([
      `board:${BOARD}:${ACTION.contentWrite}`,
      `board:${BOARD}:${ACTION.bulkCreate}`,
    ]);
  });

  it('never takes the team for a board', () => {
    expect(
      partsOfMiro(TOOL.canvasSearch, { board: TEAM, result_mode: 'overview' }, resources),
    ).toHaveProperty('declined');
  });
});

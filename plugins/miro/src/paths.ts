/**
 * What the `miro` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks boards; Miro has no environment, so the owner labels them by name or by
 * hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const miroPaths: PathsDeclaration = {
  levels: [
    { entity: 'board', word: { one: 'board', other: 'boards' } },
    { entity: 'item', word: { one: 'item', other: 'items' } },
  ],
  grant: ['board'],
  userLabels: [{ level: 'board', pattern: { on: 'name', example: 'workshop-*' }, byHand: true }],
  ruleCanName: ['board'],
};

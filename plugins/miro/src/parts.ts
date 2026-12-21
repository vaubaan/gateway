/**
 * How the `miro` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §4.7, §7.
 * Handbook : docs/handbook/services/miro.md.
 *
 * Pure: no IO, no credential. `readMiroCall` is the one reader, the one `execute` sends from.
 *
 *   list_boards, the two format guides       on the team    miro.read-boards / read-format-guide
 *   board_create                             on the team    miro.board-create, creates a board
 *   reads of items, tables, images, comments on the board   miro.read-board-content
 *   creating items or comments, tables       on the board   miro.content-write
 *   canvas_create_from_svg, prototype_create                 + miro.bulk-create
 *   canvas_update_from_svg                                   + miro.item-delete, frame-delete
 *   board_get_space / board_update_metadata                  miro.read-board-details / -details-write
 *   content_item_list_roles / board_share, board_role_update miro.read-board-access / board-share
 *   create_boardcast                                         miro.boardcast-create
 *
 * The layers are the 5.x ones, kept on purpose: a label that held a bulk creation or a deletion
 * without `content-write` could not use it under 5.x, and must not through the port. An
 * update of the canvas may delete what the new drawing no longer holds, frames included.
 */

import {
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readMiroCall } from './call.ts';
import { BOARD_TYPE, SERVICE_ID, TEAM_TYPE, TOOL, TOOL_PREFIX, UPSTREAM_TOOL } from './identity.ts';
import { miroResourceTypes } from './resource-types.ts';
import { miroTools } from './tools.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readBoards: a('read-boards'),
  readBoardContent: a('read-board-content'),
  readFormatGuide: a('read-format-guide'),
  readBoardDetails: a('read-board-details'),
  readBoardAccess: a('read-board-access'),
  contentWrite: a('content-write'),
  bulkCreate: a('bulk-create'),
  itemDelete: a('item-delete'),
  frameDelete: a('frame-delete'),
  boardCreate: a('board-create'),
  boardDetailsWrite: a('board-details-write'),
  boardShare: a('board-share'),
  boardcastCreate: a('boardcast-create'),
} as const;

/** The actions of each upstream tool, on the team or on the board it names. */
const ON_TEAM: Readonly<Record<string, readonly string[]>> = {
  [UPSTREAM_TOOL.boardCreate]: [ACTION.boardCreate],
  [UPSTREAM_TOOL.canvasComposerSkill]: [ACTION.readFormatGuide],
  [UPSTREAM_TOOL.canvasFormatSkill]: [ACTION.readFormatGuide],
};
const READ = [ACTION.readBoardContent];
const WRITE = [ACTION.contentWrite];
const ON_BOARD: Readonly<Record<string, readonly string[]>> = {
  [UPSTREAM_TOOL.canvasSearch]: READ,
  [UPSTREAM_TOOL.canvasReadAsSvg]: READ,
  [UPSTREAM_TOOL.prototypeRead]: READ,
  [UPSTREAM_TOOL.imageGetData]: READ,
  [UPSTREAM_TOOL.imageGetUrl]: READ,
  [UPSTREAM_TOOL.tableListRows]: READ,
  [UPSTREAM_TOOL.tableUpdateHistory]: READ,
  [UPSTREAM_TOOL.commentListComments]: READ,
  [UPSTREAM_TOOL.canvasCreateFromSvg]: [ACTION.contentWrite, ACTION.bulkCreate],
  [UPSTREAM_TOOL.prototypeCreate]: [ACTION.contentWrite, ACTION.bulkCreate],
  [UPSTREAM_TOOL.imageCreate]: WRITE,
  [UPSTREAM_TOOL.tableCreate]: WRITE,
  [UPSTREAM_TOOL.canvasUpdateFromSvg]: [ACTION.contentWrite, ACTION.itemDelete, ACTION.frameDelete],
  [UPSTREAM_TOOL.tableSyncRows]: WRITE,
  [UPSTREAM_TOOL.tableUpdateView]: WRITE,
  [UPSTREAM_TOOL.commentCreate]: WRITE,
  [UPSTREAM_TOOL.commentReply]: WRITE,
  [UPSTREAM_TOOL.commentResolve]: WRITE,
  [UPSTREAM_TOOL.boardGetSpace]: [ACTION.readBoardDetails],
  [UPSTREAM_TOOL.boardUpdateMetadata]: [ACTION.boardDetailsWrite],
  [UPSTREAM_TOOL.contentItemListRoles]: [ACTION.readBoardAccess],
  [UPSTREAM_TOOL.boardShare]: [ACTION.boardShare],
  [UPSTREAM_TOOL.boardRoleUpdate]: [ACTION.boardShare],
  [UPSTREAM_TOOL.createBoardcast]: [ACTION.boardcastCreate],
};

export function partsOfMiro(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const read = readMiroCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  const call = read.call;
  if (call.kind === 'list-boards' || ON_TEAM[call.upstream]) {
    const root = rootResourceOf(resources, miroResourceTypes);
    if (!root) return { declined: ROOT_UNKNOWN };
    const actions = call.kind === 'list-boards' ? [ACTION.readBoards] : ON_TEAM[call.upstream]!;
    const parts = actions.map((action) => ({ type: TEAM_TYPE, resource: root.ref, action }));
    const name = call.kind === 'forward' ? call.arguments.name : undefined;
    return call.kind === 'forward' && call.upstream === UPSTREAM_TOOL.boardCreate
      ? typeof name === 'string' && name !== ''
        ? { parts, creates: { type: BOARD_TYPE, parent: root.ref, name } }
        : { declined: 'name: required by board_create.' }
      : { parts };
  }
  const actions = ON_BOARD[call.upstream];
  if (actions === undefined || call.board === null) {
    return { declined: `${tool}: an act no action of Miro names` };
  }
  return {
    parts: actions.map((action) => ({ type: BOARD_TYPE, resource: call.board!, action })),
  };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const miroToolActions: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  miroTools.map((t) => {
    if (t.name === TOOL.listBoards) return [t.name, [ACTION.readBoards]];
    const upstream = t.name.slice(TOOL_PREFIX.length);
    return [t.name, ON_TEAM[upstream] ?? ON_BOARD[upstream] ?? []];
  }),
);

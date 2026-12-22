/**
 * The resource tree of the `miro` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the team the person chose when the account was connected; its boards are under
 * it. Listing the mission's boards, Miro's format guides and creating a board sit on the team;
 * everything drawn, read, shared or renamed sits on a board. Items, frames and comments are no
 * type: nobody sorts them by hand.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { BOARD_TYPE, TEAM_TYPE } from './identity.ts';

export const miroResourceTypes: readonly ResourceType[] = [
  {
    id: TEAM_TYPE,
    word: { one: 'team', other: 'teams' },
    narrative:
      'Seeing which boards the mission holds, answered from what discovery found, and Miro’s format guides, which every drawing tool needs. Creating a board is apart: it lands in the team at once, where the account’s rules sort it, and stays until someone deletes it at Miro.',
  },
  {
    id: BOARD_TYPE,
    example: 'workshop-*',
    word: { one: 'board', other: 'boards' },
    parent: TEAM_TYPE,
    narrative:
      'Reading and drawing on a board, seen at once by everyone on it. Many items in one call and a narrated walkthrough are apart; deleting items or frames too, as Miro keeps no restore. Who can open a board is apart, read or changed: sharing reaches furthest, and access taken back does not undo what was read.',
  },
];

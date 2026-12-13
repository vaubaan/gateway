/**
 * The missions repository, one part per aggregate: the mission row and its lifecycle
 * (`lifecycle.ts`), the creator's edit (`edit.ts`), its tokens and members (`holders.ts`),
 * an account's items no longer found cleaned (`gone-items.ts`). They share the statements
 * and mappers of `core.ts` and `rows.ts`; a mission's accounts and the labels it picks are
 * written by `core.writeAccounts`.
 */
import type { RepoContext } from '../context.ts';
import { createMissionCore } from './core.ts';
import { createMissionEdit } from './edit.ts';
import { createMissionHolders } from './holders.ts';
import { createMissionLifecycle } from './lifecycle.ts';
import { createMissionGoneItems } from './gone-items.ts';
import type { MissionsRepo } from './types.ts';

export { LabelNotOfAccountError } from './core.ts';
export { isRiskOfService } from './rows.ts';
export type {
  AddedMember,
  AddMemberInput,
  CreateMissionInput,
  IssuedToken,
  IssueTokenInput,
  MissionEditInput,
  MissionEditResult,
  MissionsRepo,
  MissionTokenKey,
  RemovedMember,
  StoredMissionStatus,
} from './types.ts';

export function createMissionsRepo(ctx: RepoContext): MissionsRepo {
  const core = createMissionCore(ctx);
  return {
    ...createMissionEdit(ctx, core),
    ...createMissionLifecycle(ctx, core),
    ...createMissionHolders(ctx, core),
    ...createMissionGoneItems(ctx),
  };
}

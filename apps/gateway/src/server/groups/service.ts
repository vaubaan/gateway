/**
 * Local groups (spec §0 "Group", §4.2 Administration, §11.2 "Local groups").
 *
 * A group comes from the IdP claims when the IdP provides them, otherwise
 * from a local table kept by the operator. Both live in `groups` /
 * `group_members`, told apart by `groups.source`:
 *
 *   idp     created and filled at sign-in from the claims; read-only here
 *   local   created and filled by the operator, here; a sign-in never touches it
 *
 * A user's groups are the union of the two (`GroupsRepo.groupsOf`): that
 * union is what the administrators' groups are read from. The operator only
 * (v1 assumption) keeps local groups; this service does not authorize, its
 * callers do (`guardMutation(…, 'operator')`), and `actorId` is the audit
 * actor.
 *
 * A group gives nothing on an account or a mission: only people are users of an
 * account (spec §2.2). A membership edit changes no mission's grounds.
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import { findActiveUserByEmail } from '../authority';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { GroupRecord, UserRecord } from '../store/types';
import { GROUP_NAME_MAX_LENGTH, GroupError } from './errors';

export { GROUP_NAME_MAX_LENGTH };
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface GroupView {
  readonly group: GroupRecord;
  readonly members: readonly UserRecord[];
}

export interface MemberRemoval {
  readonly group: GroupRecord;
  readonly user: UserRecord;
}

export interface MemberAddition {
  readonly group: GroupRecord;
  readonly user: UserRecord;
}

export interface GroupServiceDeps {
  readonly store: Pick<Store, 'groups' | 'users'>;
  /**
   * The administrators' groups as designated and their bare names
   * (`reservedGroupNames`): never the name of a local group.
   */
  readonly reservedNames: () => Promise<readonly string[]>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Logger;
}

export class GroupService {
  constructor(private readonly deps: GroupServiceDeps) {}

  /** Every group, local and IdP-sourced, with its current members. */
  async list(): Promise<GroupView[]> {
    const views: GroupView[] = [];
    for (const group of await this.deps.store.groups.list()) {
      views.push({ group, members: await this.deps.store.groups.listMembers(group.id) });
    }
    return views;
  }

  /**
   * Creates a local group. A name designates one group: it is refused when a
   * local or an IdP-sourced group already holds it, and when it is the group
   * of the administrators (membership of that one is granted by the IdP alone).
   */
  async create(actorId: string, rawName: string): Promise<GroupRecord> {
    const name = rawName.trim();
    if (name === '' || name.length > GROUP_NAME_MAX_LENGTH || CONTROL_CHARACTERS.test(name)) {
      throw new GroupError('name-invalid');
    }
    if ((await this.deps.reservedNames()).includes(name)) {
      throw new GroupError('name-reserved');
    }
    const group = await this.deps.store.groups.createLocal(name);
    if (!group) throw new GroupError('name-taken');
    await this.audit(actorId, 'group-created', group, null, { name: group.name, source: 'local' });
    this.deps.logger.info('local group created', { group_id: group.id });
    return group;
  }

  /** Adds a known user (by email) to a local group. Idempotent. */
  async addMember(actorId: string, groupId: string, email: string): Promise<MemberAddition> {
    const group = await this.requireLocal(groupId);
    const lookup = await findActiveUserByEmail(this.deps.store.users, email);
    if (!lookup.found) {
      throw new GroupError(lookup.reason === 'unknown' ? 'user-unknown' : 'user-ambiguous');
    }
    const { user } = lookup;
    // One entry per change: adding a member who is one already writes nothing.
    if (await this.deps.store.groups.addMember(group.id, user.id)) {
      await this.audit(actorId, 'group-member-added', group, null, {
        user_id: user.id,
        email: user.email,
      });
      this.deps.logger.info('local group member added', { group_id: group.id, user_id: user.id });
    }
    return { group, user };
  }

  /** Removes a member from a local group. */
  async removeMember(actorId: string, groupId: string, userId: string): Promise<MemberRemoval> {
    const group = await this.requireLocal(groupId);
    const user = await this.deps.store.users.getById(userId);
    if (!user) throw new GroupError('not-found');
    if (!(await this.deps.store.groups.removeMember(group.id, userId))) {
      throw new GroupError('not-found');
    }
    await this.audit(
      actorId,
      'group-member-removed',
      group,
      { user_id: user.id, email: user.email },
      null,
    );
    this.deps.logger.info('local group member removed', { group_id: group.id, user_id: user.id });
    return { group, user };
  }

  /** A local group, or the refusal: IdP-sourced memberships are replaced at each sign-in. */
  private async requireLocal(groupId: string): Promise<GroupRecord> {
    const group = await this.deps.store.groups.getById(groupId);
    if (!group) throw new GroupError('not-found');
    if (group.source !== 'local') throw new GroupError('not-local');
    return group;
  }

  private async audit(
    actorId: string,
    act: 'group-created' | 'group-member-added' | 'group-member-removed',
    group: GroupRecord,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actorId,
      act,
      object: { type: 'group', id: group.id },
      before,
      after,
    });
  }
}

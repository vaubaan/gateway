/**
 * How a group is named to a person (intent "See my directory's teams by their names"):
 * every state of an Entra ID group, and any other group as it always was.
 */
import { describe, expect, it } from 'vitest';

import { ENTRA_GROUP_NAMES_CONSENT_DOC, ENTRA_GROUP_NAMES_DOC } from '../project-docs';
import { GROUP_NOT_SEEN_DAYS, groupNaming, groupNamingText } from './group-naming';

const ID = '3f2a1c4e-0000-4000-8000-00000000abcd';
const NOW = new Date('2026-12-07T10:00:00.000Z');
const RECENT = '2026-12-01T09:00:00.000Z';

describe('groupNaming — a group as a person reads it', () => {
  it('a name was read: the directory’s name, with the id in the tooltip', () => {
    const naming = groupNaming(
      { name: ID, displayName: 'Platform', nameState: 'read', lastSeenAt: RECENT },
      true,
      NOW,
    );
    expect(naming).toEqual({
      kind: 'read',
      label: 'Platform',
      title: ID,
      note: null,
      help: null,
      notSeen: null,
    });
    expect(groupNamingText(naming)).toBe('Platform');
  });

  it('not readable: the id beside "name not readable", linked to the step that grants GroupMember.Read.All', () => {
    const naming = groupNaming(
      { name: ID, nameState: 'not-readable', lastSeenAt: RECENT },
      true,
      NOW,
    );
    expect(naming).toMatchObject({
      kind: 'not-readable',
      label: ID,
      title: null,
      note: 'name not readable',
      help: ENTRA_GROUP_NAMES_CONSENT_DOC,
    });
    expect(ENTRA_GROUP_NAMES_CONSENT_DOC).toMatch(
      /docs\/handbook\/authentication\.md#let-graph-give-the-names$/,
    );
    expect(groupNamingText(naming)).toBe(`${ID} (name not readable)`);
  });

  it('never read yet: the id with "name not read yet", linked to the handbook section', () => {
    const naming = groupNaming({ name: ID }, true, NOW);
    expect(naming).toMatchObject({
      kind: 'not-read-yet',
      label: ID,
      note: 'name not read yet',
      help: ENTRA_GROUP_NAMES_DOC,
      notSeen: null,
    });
    expect(ENTRA_GROUP_NAMES_DOC).toMatch(
      /docs\/handbook\/authentication\.md#entra-id-group-names$/,
    );
    expect(groupNamingText(naming)).toBe(`${ID} (name not read yet)`);
  });

  it(`not seen in the claim at a member's sign-in for more than ${GROUP_NOT_SEEN_DAYS} days: "not seen at sign-in since <date>"`, () => {
    const naming = groupNaming(
      {
        name: ID,
        displayName: 'Platform',
        nameState: 'read',
        lastSeenAt: '2026-10-20T08:00:00.000Z',
      },
      true,
      NOW,
    );
    expect(naming.notSeen).toBe('not seen at sign-in since 20 Oct');
    expect(groupNamingText(naming)).toBe('Platform (not seen at sign-in since 20 Oct)');
    const lastYear = groupNaming({ name: ID, lastSeenAt: '2025-11-02T08:00:00.000Z' }, true, NOW);
    expect(groupNamingText(lastYear)).toBe(
      `${ID} (name not read yet; not seen at sign-in since 2 Nov 2025)`,
    );
  });

  it(`seen ${GROUP_NOT_SEEN_DAYS} days ago or less says nothing of it`, () => {
    const at = new Date(NOW.getTime() - GROUP_NOT_SEEN_DAYS * 86_400_000).toISOString();
    expect(groupNaming({ name: ID, lastSeenAt: at }, true, NOW).notSeen).toBeNull();
  });

  it('a group that is not of Entra ID, local or of another directory, shows its name as today', () => {
    for (const group of [
      { name: 'reviewers' },
      { name: ID },
      { name: 'dev', lastSeenAt: '2020-01-01T00:00:00.000Z' },
    ]) {
      const naming = groupNaming(group, false, NOW);
      expect(naming).toEqual({
        kind: 'name',
        label: group.name,
        title: null,
        note: null,
        help: null,
        notSeen: null,
      });
      expect(groupNamingText(naming)).toBe(group.name);
    }
  });

  it('an Entra group whose id is shown always says why', () => {
    for (const nameState of [undefined, 'not-readable'] as const) {
      const naming = groupNaming({ name: ID, ...(nameState ? { nameState } : {}) }, true, NOW);
      expect(naming.label).toBe(ID);
      expect(naming.note).not.toBeNull();
      expect(naming.help).not.toBeNull();
    }
  });
});

/**
 * How a group is named to a person (intent "See my directory's teams by their names";
 * handbook authentication, "Entra ID group names"). Pure and browser-safe: every page,
 * dialog and sentence that names a group goes through `groupNaming`, and through
 * `<GroupName>` where a link fits.
 *
 * A group of Microsoft Entra ID is an object id in the claim (its `name`): it shows the
 * name the directory gave at a member's sign-in, else its id with why there is no name.
 * Any other group shows its name, as it always did.
 */
import { formatDay } from '../dates';
import { ENTRA_GROUP_NAMES_CONSENT_DOC, ENTRA_GROUP_NAMES_DOC } from '../project-docs';

/** Past this many days without a member carrying it at sign-in, a group says so. */
export const GROUP_NOT_SEEN_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/** What naming a group reads of it (a `GroupRecord` of the store fits). */
export interface NamedGroup {
  readonly name: string;
  readonly displayName?: string;
  readonly nameState?: 'read' | 'not-readable';
  readonly lastSeenAt?: string;
}

export const GROUP_NAME_NOTES = {
  notReadable: 'name not readable',
  notReadYet: 'name not read yet',
} as const;

export interface GroupNaming {
  /**
   * `name`: not a directory group, its name as it is. `read`: the directory's name.
   * `not-readable`: the directory answered without a name. `not-read-yet`: no member
   * signed in since the gateway reads names.
   */
  readonly kind: 'name' | 'read' | 'not-readable' | 'not-read-yet';
  /** What is shown: the name, or the group's id at the directory. */
  readonly label: string;
  /** The id at the directory, for a tooltip, when the label is the name it was given. */
  readonly title: string | null;
  /** Why the label is an id: `GROUP_NAME_NOTES`. */
  readonly note: string | null;
  /** The handbook step that explains the note. */
  readonly help: string | null;
  /** "not seen at sign-in since 3 Nov", past `GROUP_NOT_SEEN_DAYS`. */
  readonly notSeen: string | null;
}

/**
 * The naming of `group`. `fromEntra`: its sign-in provider is an Entra ID tenant.
 * `now`: the instant the page is rendered at.
 */
export function groupNaming(group: NamedGroup, fromEntra: boolean, now: Date): GroupNaming {
  if (!fromEntra) {
    return { kind: 'name', label: group.name, title: null, note: null, help: null, notSeen: null };
  }
  const notSeen =
    group.lastSeenAt !== undefined &&
    now.getTime() - Date.parse(group.lastSeenAt) > GROUP_NOT_SEEN_DAYS * MS_PER_DAY
      ? `not seen at sign-in since ${formatDay(group.lastSeenAt, { now })}`
      : null;
  if (group.nameState === 'read' && group.displayName) {
    return {
      kind: 'read',
      label: group.displayName,
      title: group.name,
      note: null,
      help: null,
      notSeen,
    };
  }
  const readable = group.nameState !== 'not-readable';
  return {
    kind: readable ? 'not-read-yet' : 'not-readable',
    label: group.name,
    title: null,
    note: readable ? GROUP_NAME_NOTES.notReadYet : GROUP_NAME_NOTES.notReadable,
    help: readable ? ENTRA_GROUP_NAMES_DOC : ENTRA_GROUP_NAMES_CONSENT_DOC,
    notSeen,
  };
}

/**
 * The naming as one line of text, where no link fits (a list's option, a sentence, the
 * activity): "Platform", "1f0c… (name not readable)", "Platform (not seen at sign-in
 * since 3 Nov)".
 */
export function groupNamingText(naming: GroupNaming): string {
  const notes = [naming.note, naming.notSeen].filter((n): n is string => n !== null);
  return notes.length > 0 ? `${naming.label} (${notes.join('; ')})` : naming.label;
}

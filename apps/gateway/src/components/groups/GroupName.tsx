/**
 * A group as a person reads it (`lib/groups/group-naming.ts`): the name the directory
 * gave, its id in the tooltip; else the id with why there is no name, linked to the
 * handbook step that explains it; and how long no member carried it at sign-in.
 *
 * No hook: it renders in server and client components alike.
 */
import { Mono } from '@/components/ui';
import type { GroupNaming } from '@/lib/groups/group-naming';

export function GroupName({
  naming,
  wrap = (label) => label,
}: {
  naming: GroupNaming;
  /** Wraps the label alone, never the notes and their link (a link to the team). */
  wrap?: (label: React.ReactNode) => React.ReactNode;
}) {
  const label =
    naming.kind === 'read' || naming.kind === 'name' ? (
      <span title={naming.title ?? undefined}>{naming.label}</span>
    ) : (
      <Mono>{naming.label}</Mono>
    );
  return (
    <span data-group-naming={naming.kind}>
      {wrap(label)}
      {naming.note !== null && (
        <>
          {' ('}
          {naming.help !== null ? (
            <a href={naming.help} rel="noreferrer noopener" target="_blank">
              {naming.note}
            </a>
          ) : (
            naming.note
          )}
          {')'}
        </>
      )}
      {naming.notSeen !== null && <> ({naming.notSeen})</>}
    </span>
  );
}

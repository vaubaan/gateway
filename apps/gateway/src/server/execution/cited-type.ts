/**
 * What a resource stage keeps of a resource an SDK 5.x call cites: its type as the call gives it.
 */
import type { Slice } from '@vaubaan/shared';

/**
 * The type an SDK 5.x call gives a ref it cites: the name segment of its slice just before it
 * (`repo` before `acme/app`), as the call reads, never what the account lists; `resource` when
 * no segment names it.
 */
export function typeOfCited(slices: readonly Slice[], ref: string): string {
  for (const slice of slices) {
    let word: string | null = null;
    for (const segment of slice.path) {
      if (segment.kind === 'name') word = segment.value;
      const cites =
        (segment.kind === 'ident' && segment.value === ref) ||
        (segment.kind === 'list' && segment.values.includes(ref));
      if (cites) return word ?? 'resource';
    }
  }
  return 'resource';
}

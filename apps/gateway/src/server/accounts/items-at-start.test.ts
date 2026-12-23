/**
 * Which plugins' items the start reads again (`itemsUnderParentOf`): the type a plugin names
 * under its parent (`refUnderParent`), read from its resource types, a correspondent type left
 * out (the calls name its people: Brevo's and Resend's recipients, the calendars' attendees).
 * On the repository's plugins: GitHub's branches, Railway's and Vercel's environments; GitHub
 * Organization's secrets and variables no longer (their 5.x `qualifiedBy` is gone).
 */
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { itemsPendingSentence, itemsUnderParentOf } from './items-at-start';

const plugin = (id: string) => {
  const found = REPOSITORY_PLUGINS.find((p) => p.id === id);
  if (found === undefined) throw new Error(`no plugin ${id}`);
  return found;
};

describe('itemsUnderParentOf', () => {
  it('names the plugins whose listed items are named under their parent, no correspondent type', () => {
    expect(
      Object.fromEntries(
        REPOSITORY_PLUGINS.flatMap((p) => {
          const type = itemsUnderParentOf(p);
          return type ? [[p.id, type.word.other]] : [];
        }),
      ),
    ).toEqual({ github: 'branches', railway: 'environments', vercel: 'environments' });
  });

  it("words Vercel's sentence by its environments, and gives GitHub Organization none", () => {
    const vercel = itemsUnderParentOf(plugin('vercel'));
    expect(
      vercel &&
        itemsPendingSentence(
          { kind: 'reading' },
          { items: vercel.word.other, of: "the account 'Acme'", service: 'Vercel' },
        ),
    ).toMatch(/^The environments of the account 'Acme' are still being read/);
    expect(itemsUnderParentOf(plugin('github-org'))).toBeUndefined();
  });

  it('reads nothing of a plugin without resource types (SDK 5.x)', () => {
    expect(itemsUnderParentOf({})).toBeUndefined();
  });
});

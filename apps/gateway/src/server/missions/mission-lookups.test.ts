import { describe, expect, it } from 'vitest';

import { unlabelledOffer } from './mission-lookups';

const word = (one: string) => ({ one, other: `${one}s` });

describe('the unlabelled items a new card holds (risk model §4.7)', () => {
  it('ticks them in advance for every service that offers them, a top-qualified level or not', () => {
    // GitHub's shape: branches under the account's one repository.
    const github = unlabelledOffer({
      levels: [
        { entity: 'repository', word: word('repository') },
        { entity: 'branch', word: word('branch'), qualifiedBy: 'repository' },
      ],
      grant: ['branch'],
      userLabels: [{ level: 'branch', byHand: true }],
    });
    // Vercel's shape: projects, with no level above them.
    const vercel = unlabelledOffer({
      levels: [{ entity: 'project', word: word('project') }],
      grant: ['project'],
      userLabels: [{ level: 'project', byHand: true }],
    });
    expect(github).toEqual({ unlabelled: { by_default: true } });
    expect(vercel).toEqual({ unlabelled: { by_default: true } });
  });

  it('offers nothing where no granted level takes the owner’s labels', () => {
    expect(
      unlabelledOffer({
        levels: [
          { entity: 'zone', word: word('zone') },
          { entity: 'record', word: word('record') },
        ],
        grant: ['zone'],
        userLabels: [{ level: 'record', byHand: true }],
      }),
    ).toEqual({});
  });
});

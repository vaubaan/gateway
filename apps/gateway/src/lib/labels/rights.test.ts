import { readsLabelsOnPath } from '@vaubaan/plugin-sdk';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { describe, expect, it } from 'vitest';

import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionsOf } from '@/lib/missions/macro-actions';

import {
  DAY_SECONDS,
  linesByAction,
  openedAt,
  rightsSummary,
  type SortingCatalogView,
  withMacroAction,
  withRight,
} from './rights';

const VERCEL: SortingCatalogView = {
  risks: enumerateCatalog(vercelPlugin.catalog),
  macro_actions: macroActionsOf(vercelPlugin.catalog),
  label_on_call: readsLabelsOnPath(vercelPlugin.paths),
};

const deployLines = (rights: Parameters<typeof linesByAction>[0], label: string) =>
  linesByAction(rights, VERCEL, label)
    .find((a) => a.id === 'deploy')
    ?.lines.map(({ right }) => `${right.riskId} ${right.gate}`)
    .filter((line) => line.includes('].deploy'));

describe("a label's rights on the account page", () => {
  it('opened at Careful, every macro-action prefills its lines; production asks first, apart', () => {
    const rights = openedAt([], VERCEL, 'web', 'careful');
    expect(rights.every((r) => r.label === 'web' && r.periodSeconds === DAY_SECONDS)).toBe(true);
    expect(rights.find((r) => r.riskId === 'vercel.read-account')?.gate).toBe('auto');
    // Production first, each environment its own line.
    expect(deployLines(rights, 'web')).toEqual([
      'vercel[prod].deploy approval',
      'vercel[preview].deploy approval',
      'vercel[development].deploy approval',
    ]);
  });

  it('a macro-action at another level replaces its own lines only, and closes alone', () => {
    const careful = openedAt([], VERCEL, 'web', 'careful');
    const trusting = withMacroAction(careful, VERCEL, 'web', 'deploy', 'trusting');
    // At Trusting, preview runs freely; production still asks first.
    expect(deployLines(trusting, 'web')).toEqual([
      'vercel[prod].deploy approval',
      'vercel[preview].deploy auto',
      'vercel[development].deploy auto',
    ]);
    expect(trusting.find((r) => r.riskId === 'vercel.read-account')).toEqual(
      careful.find((r) => r.riskId === 'vercel.read-account'),
    );
    const closed = withMacroAction(trusting, VERCEL, 'web', 'deploy', null);
    expect(deployLines(closed, 'web')).toBeUndefined();
    expect(closed.length).toBeLessThan(trusting.length);
  });

  it("one label's lines never touch another label's", () => {
    const both = openedAt(openedAt([], VERCEL, 'web', 'careful'), VERCEL, '*account', 'careful');
    const changed = withRight(both, 'web', 'vercel[preview].deploy', { gate: 'auto', quota: 7 });
    expect(
      changed.find((r) => r.label === '*account' && r.riskId === 'vercel[preview].deploy'),
    ).toMatchObject({ gate: 'approval' });
    expect(
      changed.find((r) => r.label === 'web' && r.riskId === 'vercel[preview].deploy'),
    ).toMatchObject({ gate: 'auto', quota: 7 });
    const removed = withRight(changed, 'web', 'vercel[preview].deploy', null);
    expect(removed.some((r) => r.label === 'web' && r.riskId === 'vercel[preview].deploy')).toBe(
      false,
    );
    expect(rightsSummary(removed, '*account')).toEqual(rightsSummary(both, '*account'));
    expect(rightsSummary([], 'web')).toEqual({ free: 0, ask: 0 });
  });
});

import { readsLabelsOnPath } from '@vaubaan/plugin-sdk';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { describe, expect, it } from 'vitest';

import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionOfRisk, macroActionsOf } from '@/lib/missions/macro-actions';

import {
  actionLinesOf,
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

describe("a label's rights read per macro-action, as issuance shows them", () => {
  /** The draft lines as a label's stored rights read them. */
  const stored = (rights: ReturnType<typeof openedAt>) =>
    rights.map((r) => ({
      risk_id: r.riskId,
      gate: r.gate,
      quota: r.quota,
      period_seconds: r.periodSeconds,
      rate_limit: { max: r.rateLimit, window_seconds: r.rateWindowSeconds },
    }));

  it('reads the trust level a label was opened at, on each of its actions', () => {
    for (const level of ['careful', 'trusting', 'autonomous'] as const) {
      const lines = actionLinesOf(VERCEL, stored(openedAt([], VERCEL, 'web', level)));
      expect(lines.length).toBeGreaterThan(0);
      expect(new Set(lines.map((l) => l.trust_level))).toEqual(new Set([level]));
    }
  });

  it('reads each action at its own level, and "by hand" (null) once a line is changed', () => {
    const mixed = withMacroAction(
      openedAt([], VERCEL, 'web', 'careful'),
      VERCEL,
      'web',
      'deploy',
      'autonomous',
    );
    const read = actionLinesOf(VERCEL, stored(mixed));
    expect(read.find((l) => l.id === 'deploy')?.trust_level).toBe('autonomous');
    expect(read.filter((l) => l.id !== 'deploy').every((l) => l.trust_level === 'careful')).toBe(
      true,
    );
    const first = mixed.find((r) => r.label === 'web')!;
    const changed = withRight(mixed, 'web', first.riskId, { quota: first.quota + 1 });
    // Only the action holding the changed line reads "by hand"; the others keep their level.
    const byHand = actionLinesOf(VERCEL, stored(changed)).filter((l) => l.trust_level === null);
    expect(byHand).toHaveLength(1);
    const risk = VERCEL.risks.find((r) => r.risk_id === first.riskId)!;
    expect(byHand[0]?.id).toBe(macroActionOfRisk(VERCEL, risk)?.id);
  });

  it('names what asks first, catalog order, and leaves out actions the label has no line of', () => {
    const careful = stored(openedAt([], VERCEL, 'web', 'careful'));
    const read = actionLinesOf(VERCEL, careful);
    const asked = careful.filter((r) => r.gate === 'approval').map((r) => r.risk_id);
    expect(read.flatMap((l) => l.asks_first).sort()).toEqual([...asked].sort());
    expect(actionLinesOf(VERCEL, [])).toEqual([]);
  });
});

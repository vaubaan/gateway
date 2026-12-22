import { vercelPlugin } from '@vaubaan/plugin-vercel';
import type { RiskCatalog } from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionOfRisk, macroActionsOf } from '@/lib/missions/macro-actions';
import { catalogOfPlugin } from '@/server/accounts/actions-catalog';

import {
  actionLinesOf,
  actionRowsOf,
  customLinesOf,
  DAY_SECONDS,
  linesByAction,
  openedAt,
  rightsSummary,
  type SortingCatalogView,
  withBehaviour,
  withMacroAction,
  withRight,
} from './rights';

/**
 * vercel's catalog as 5.x qualified it by environment (SDK 6 refuses service labels, so the
 * plugin no longer does): its two environment risks. No plugin qualifies its risks any more;
 * these lines keep the env code of `rights.ts` covered (production first, Custom). A trust
 * level writes no line of a qualified risk: no label holds its environment.
 */
const PROD_DEPLOY = { reversibility: 'costly', blast: 'env', visibility: 'public' } as const;
type CatalogRisk = RiskCatalog['risks'][number];
const QUALIFIED_BY_ENV: Readonly<Record<string, Pick<CatalogRisk, 'vector_overrides'>>> = {
  'vercel.deploy': { vector_overrides: { prod: PROD_DEPLOY } },
  'vercel.env-var-write': { vector_overrides: { prod: { reversibility: 'costly' } } },
};
const qualifiedCatalog: RiskCatalog = {
  ...vercelPlugin.catalog,
  risks: vercelPlugin.catalog.risks.map((risk) =>
    QUALIFIED_BY_ENV[risk.id] === undefined
      ? risk
      : {
          ...risk,
          acceptable_in_envs: ['preview', 'development', 'prod'],
          ...QUALIFIED_BY_ENV[risk.id],
        },
  ),
};

const VERCEL: SortingCatalogView = {
  risks: enumerateCatalog(qualifiedCatalog),
  macro_actions: macroActionsOf(qualifiedCatalog),
};

/** vercel's catalog as the rules page reads it (`sortingCatalogOf`): its SDK 6 actions. */
const sdk6Catalog = catalogOfPlugin(vercelPlugin);
const VERCEL_SDK6: SortingCatalogView = {
  risks: enumerateCatalog(sdk6Catalog),
  macro_actions: macroActionsOf(sdk6Catalog),
};

const actionLines = (rights: Parameters<typeof linesByAction>[0], label: string, id: string) =>
  linesByAction(rights, VERCEL_SDK6, label)
    .find((a) => a.id === id)
    ?.lines.map(({ right }) => `${right.riskId} ${right.gate}`);

describe("a label's rights on the account page", () => {
  it('opened at Careful, every action prefills its one line; a deploy asks first', () => {
    const rights = openedAt([], VERCEL_SDK6, 'web', 'careful');
    expect(rights.every((r) => r.label === 'web' && r.periodSeconds === DAY_SECONDS)).toBe(true);
    expect(rights.map((r) => r.riskId)).toEqual(VERCEL_SDK6.macro_actions.map((a) => a.id));
    expect(rights.find((r) => r.riskId === 'vercel.read-account')?.gate).toBe('auto');
    expect(actionLines(rights, 'web', 'vercel.deploy')).toEqual(['vercel.deploy approval']);
  });

  it('an action at another level replaces its own line only, and closes alone', () => {
    const careful = openedAt([], VERCEL_SDK6, 'web', 'careful');
    const autonomous = withMacroAction(careful, VERCEL_SDK6, 'web', 'vercel.deploy', 'autonomous');
    // At Autonomous, a deploy runs freely.
    expect(actionLines(autonomous, 'web', 'vercel.deploy')).toEqual(['vercel.deploy auto']);
    expect(autonomous.find((r) => r.riskId === 'vercel.read-account')).toEqual(
      careful.find((r) => r.riskId === 'vercel.read-account'),
    );
    const closed = withMacroAction(autonomous, VERCEL_SDK6, 'web', 'vercel.deploy', null);
    expect(actionLines(closed, 'web', 'vercel.deploy')).toBeUndefined();
    expect(closed.length).toBeLessThan(autonomous.length);
  });

  it("one label's lines never touch another label's", () => {
    const both = openedAt(
      openedAt([], VERCEL_SDK6, 'web', 'careful'),
      VERCEL_SDK6,
      '*root',
      'careful',
    );
    const changed = withRight(both, 'web', 'vercel.deploy', { gate: 'auto', quota: 7 });
    expect(changed.find((r) => r.label === '*root' && r.riskId === 'vercel.deploy')).toMatchObject({
      gate: 'approval',
    });
    expect(changed.find((r) => r.label === 'web' && r.riskId === 'vercel.deploy')).toMatchObject({
      gate: 'auto',
      quota: 7,
    });
    const removed = withRight(changed, 'web', 'vercel.deploy', null);
    expect(removed.some((r) => r.label === 'web' && r.riskId === 'vercel.deploy')).toBe(false);
    expect(rightsSummary(removed, '*root')).toEqual(rightsSummary(both, '*root'));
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

describe("a label's rights card on the account page, one row per group", () => {
  it('lists every group of the catalog, unticked on a closed label', () => {
    const rows = actionRowsOf([], VERCEL, 'web');
    expect(rows.map((r) => r.id)).toEqual(VERCEL.macro_actions.map((a) => a.id));
    expect(rows.every((r) => r.level === null && r.free === 0 && r.ask === 0)).toBe(true);
  });

  it('reads the trust level a group was opened at, and Custom once a line is changed by hand', () => {
    const careful = openedAt([], VERCEL_SDK6, 'web', 'careful');
    const rows = actionRowsOf(careful, VERCEL_SDK6, 'web');
    expect(rows.find((r) => r.id === 'vercel.deploy')?.level).toBe('careful');
    const byHand = withRight(careful, 'web', 'vercel.deploy', { quota: 3 });
    expect(
      actionRowsOf(byHand, VERCEL_SDK6, 'web').find((r) => r.id === 'vercel.deploy')?.level,
    ).toBe('custom');
    const deploy = rows.find((r) => r.id === 'vercel.deploy');
    expect((deploy?.free ?? 0) + (deploy?.ask ?? 0)).toBeGreaterThan(0);
  });

  it('Custom lists every permission of the group, production first, the ones left out as null', () => {
    const lines = customLinesOf([], VERCEL, 'web', 'deploy');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.right === null)).toBe(true);
    const deploys = lines.map((l) => l.risk.risk_id).filter((id) => id.endsWith('].deploy'));
    expect(deploys[0]).toBe('vercel[prod].deploy');
  });

  it('a permission left out runs freely, asks first or is left out again from Custom', () => {
    const risk = customLinesOf([], VERCEL, 'web', 'deploy')[0]!.risk;
    const added = withBehaviour([], VERCEL, 'web', risk, 'auto');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ label: 'web', riskId: risk.risk_id, gate: 'auto' });
    expect(added[0]!.quota).toBeGreaterThan(0);
    expect(added[0]!.periodSeconds).toBe(DAY_SECONDS);
    const asks = withBehaviour(added, VERCEL, 'web', risk, 'approval');
    expect(asks).toEqual([{ ...added[0], gate: 'approval' }]);
    expect(withBehaviour(asks, VERCEL, 'web', risk, null)).toEqual([]);
  });
});

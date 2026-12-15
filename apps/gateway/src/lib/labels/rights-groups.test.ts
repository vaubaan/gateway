import { builtinLabelScope } from '@vaubaan/gateway-core';
import { readsLabelsOnPath } from '@vaubaan/plugin-sdk';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { describe, expect, it } from 'vitest';

import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionsOf } from '@/lib/missions/macro-actions';

import { openedAt, withMacroAction, type SortingCatalogView } from './rights';
import { catalogInScope, granted, groupsOfDraft, scopeOfLabel } from './rights-groups';

const risks = enumerateCatalog(vercelPlugin.catalog);
const scope = builtinLabelScope(vercelPlugin);
const explicit = (entries: ReadonlySet<string>) =>
  risks.filter((r) => entries.has(r.base_id)).map((r) => r.risk_id);
const VERCEL: SortingCatalogView = {
  risks,
  macro_actions: macroActionsOf(vercelPlugin.catalog),
  label_on_call: readsLabelsOnPath(vercelPlugin.paths),
  builtin_scope: { account: explicit(scope.account), open: explicit(scope.open) },
};

describe('the groups of a label on the account page', () => {
  it('lists every group of the catalog for a label of the owner, each with all its permissions', () => {
    const groups = groupsOfDraft([], VERCEL, 'web');
    expect(groups.map((g) => g.id)).toEqual(VERCEL.macro_actions.map((a) => a.id));
    expect(groups.every((g) => g.level === null && g.lines.every((l) => l.gate === null))).toBe(
      true,
    );
  });

  it('shows "account" only the permissions a call naming no project reaches, and fills only those', () => {
    const inScope = new Set(VERCEL.builtin_scope?.account);
    const groups = groupsOfDraft([], VERCEL, '*account');
    const shown = groups.flatMap((g) => g.lines.map((l) => l.riskId));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((id) => inScope.has(id))).toBe(true);
    expect(shown).not.toContain('vercel[prod].deploy');
    // A preset writes no line "account" can never decide.
    const opened = openedAt(
      [],
      catalogInScope(VERCEL, scopeOfLabel(VERCEL, '*account')),
      '*account',
      'careful',
    );
    expect(opened.every((r) => inScope.has(r.riskId))).toBe(true);
    expect(groupsOfDraft(opened, VERCEL, '*account').every((g) => g.level === 'careful')).toBe(
      true,
    );
  });

  it('shows "open" only what the documentation search touches', () => {
    const groups = groupsOfDraft([], VERCEL, '*open');
    expect(groups.flatMap((g) => g.lines.map((l) => l.riskId))).toEqual(['vercel.read-account']);
  });

  it('keeps out of the card a line the migration wrote on "account" that no call can reach', () => {
    const deploy = withMacroAction([], VERCEL, '*account', 'deploy', 'autonomous');
    expect(deploy.some((r) => r.riskId === 'vercel[prod].deploy')).toBe(true);
    const shown = groupsOfDraft(deploy, VERCEL, '*account').flatMap((g) =>
      g.lines.filter((l) => l.gate !== null).map((l) => l.riskId),
    );
    expect(shown).not.toContain('vercel[prod].deploy');
  });

  it('reads, on a mission, only the groups and permissions the label grants', () => {
    const rights = withMacroAction([], VERCEL, 'web', 'deploy', 'careful');
    const read = granted(groupsOfDraft(rights, VERCEL, 'web'));
    expect(read.map((g) => g.id)).toEqual(['deploy']);
    expect(read[0]?.lines.every((l) => l.gate !== null)).toBe(true);
  });
});

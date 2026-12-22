import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { describe, expect, it } from 'vitest';

import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionsOf } from '@/lib/missions/macro-actions';
import { catalogOfPlugin, levelScopeOfActions } from '@/server/accounts/actions-catalog';

import { openedAt, withMacroAction, type SortingCatalogView } from './rights';
import { catalogInScope, granted, groupsOfDraft, scopeOfLabel } from './rights-groups';

/** Vercel's catalog as the rules page reads it (`sortingCatalogOf`): its SDK 6 actions, by type. */
const { actions, resourceTypes } = vercelPlugin;
if (!actions || !resourceTypes) throw new Error('fixture: vercel declares SDK 6 actions');
const catalog = catalogOfPlugin(vercelPlugin);
const VERCEL: SortingCatalogView = {
  risks: enumerateCatalog(catalog),
  macro_actions: macroActionsOf(catalog),
  level_scope: levelScopeOfActions({ actions, resourceTypes }),
};

describe('the groups of a label on the account page', () => {
  it('shows a label of the owner only the groups of its level, each with all its permissions', () => {
    const inScope = new Set(VERCEL.level_scope?.project);
    const groups = groupsOfDraft([], VERCEL, 'web', 'project');
    const shown = groups.flatMap((g) => g.lines.map((l) => l.riskId));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((id) => inScope.has(id))).toBe(true);
    expect(groups.every((g) => g.level === null && g.lines.every((l) => l.gate === null))).toBe(
      true,
    );
  });

  it('shows root only the permissions a call naming no project reaches, and fills only those', () => {
    const inScope = new Set(VERCEL.level_scope?.root);
    const groups = groupsOfDraft([], VERCEL, '*root', 'root');
    const shown = groups.flatMap((g) => g.lines.map((l) => l.riskId));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((id) => inScope.has(id))).toBe(true);
    expect(shown).not.toContain('vercel.deploy');
    // A preset writes no line root can never decide.
    const opened = openedAt(
      [],
      catalogInScope(VERCEL, scopeOfLabel(VERCEL, 'root')),
      '*root',
      'careful',
    );
    expect(opened.every((r) => inScope.has(r.riskId))).toBe(true);
    expect(groupsOfDraft(opened, VERCEL, '*root', 'root').every((g) => g.level === 'careful')).toBe(
      true,
    );
  });

  it("keeps out of root's card a line no call naming nothing can reach", () => {
    const deploy = withMacroAction([], VERCEL, '*root', 'vercel.deploy', 'autonomous');
    expect(deploy.map((r) => r.riskId)).toEqual(['vercel.deploy']);
    const shown = groupsOfDraft(deploy, VERCEL, '*root', 'root').flatMap((g) =>
      g.lines.filter((l) => l.gate !== null).map((l) => l.riskId),
    );
    expect(shown).not.toContain('vercel.deploy');
  });

  it('reads, on a mission, only the groups and permissions the label grants', () => {
    const rights = withMacroAction([], VERCEL, 'web', 'vercel.domain-write', 'careful');
    const read = granted(groupsOfDraft(rights, VERCEL, 'web', 'project'));
    expect(read.map((g) => g.id)).toEqual(['vercel.domain-write']);
    expect(read[0]?.lines.every((l) => l.gate !== null)).toBe(true);
  });
});

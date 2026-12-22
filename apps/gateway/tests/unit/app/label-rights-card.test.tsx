/**
 * A label's card on the account page (`LabelRights`), its head as it reads folded: what it
 * allows, or why it allows nothing. Rendered to static markup, no browser.
 */
import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import stripePlugin from '@vaubaan/plugin-stripe';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LabelRights } from '@/app/(app)/accounts/[id]/labels/label-rights';
import type { SortingCatalogView } from '@/lib/labels/rights';
import { enumerateCatalog } from '@/lib/missions/catalog-view';
import { macroActionsOf } from '@/lib/missions/macro-actions';
import { catalogOfPlugin, levelScopeOfActions } from '@/server/accounts/actions-catalog';

/** A plugin's catalog as the rules page reads it (`sortingCatalogOf`): its SDK 6 actions, by type. */
function catalogOf(plugin: ServicePlugin): SortingCatalogView {
  const { actions, resourceTypes } = plugin;
  if (!actions || !resourceTypes) throw new Error(`fixture: ${plugin.id} declares SDK 6 actions`);
  const catalog = catalogOfPlugin(plugin);
  return {
    risks: enumerateCatalog(catalog),
    macro_actions: macroActionsOf(catalog),
    level_scope: levelScopeOfActions({ actions, resourceTypes }),
  };
}

const summaryOf = (catalog: SortingCatalogView, word: string) => {
  const html = renderToStaticMarkup(
    <LabelRights
      labelKey="*root"
      level="root"
      word={word}
      holds=""
      rights={[]}
      catalog={catalog}
      open={false}
      onToggle={() => undefined}
      onChange={() => undefined}
    />,
  );
  const summary = /data-testid="rights-summary">([\s\S]*?)<span[^>]*aria-hidden/.exec(html)?.[1];
  return summary?.replace(/<[^>]*>/g, '');
};

describe('the head of a root card that allows nothing', () => {
  it('says "nothing to allow here" where the plugin gives root no permission (Stripe), as the mission editor does', () => {
    expect(summaryOf(catalogOf(stripePlugin), 'account')).toBe('nothing to allow here');
  });

  it('says "grants nothing yet" where root has groups its owners have not opened (Vercel)', () => {
    expect(summaryOf(catalogOf(vercelPlugin), 'team')).toBe('grants nothing yet');
  });
});

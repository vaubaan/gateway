import { createRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '@/server/accounts/actions-catalog';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { enumerateCatalog } from '../missions/catalog-view';
import { actionReferencePath, servicePath, typeReferencePath } from './links';
import { serviceCards, riskExplainer } from './reference';

const registry = createRegistry(REPOSITORY_PLUGINS);

describe('links into the service reference', () => {
  it('points an action id at its card on the service’s page, whatever its qualifier', () => {
    expect(actionReferencePath('github.read-code')).toBe(
      '/reference/github#action-github.read-code',
    );
    expect(actionReferencePath('vercel[preview].deploy')).toBe(
      '/reference/vercel#action-vercel.deploy',
    );
    expect(actionReferencePath('cloudflare-dns.read-zone')).toBe(
      '/reference/cloudflare-dns#action-cloudflare-dns.read-zone',
    );
    expect(actionReferencePath('not an action id')).toBeNull();
  });

  it('builds the service and resource type paths', () => {
    expect(servicePath('upstash-redis')).toBe('/reference/upstash-redis');
    expect(typeReferencePath('github', 'branch')).toBe('/reference/github#type-branch');
  });
});

describe('the cards of the shipped plugins', () => {
  it('has one card per plugin of the registry, alphabetical by name', () => {
    const cards = serviceCards(registry);
    expect(cards.map((card) => card.id).sort()).toEqual([...registry.ids].sort());
    const names = cards.map((card) => card.name.toLowerCase());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    for (const card of cards) {
      const plugin = registry.require(card.id).plugin;
      expect(card.counts.actions, card.id).toBe(
        (plugin.actions ?? []).filter((a) => a.deprecated !== true).length,
      );
      expect(card.counts.actions, card.id).toBeGreaterThan(0);
      expect(card.counts.types, card.id).toBe(plugin.resourceTypes?.length ?? 0);
      expect(card.counts.tools, card.id).toBe(plugin.tools.length);
    }
  });

  it('every shipped plugin says in plain words what it connects to', () => {
    for (const { plugin } of registry.all()) {
      expect(plugin.summary, `${plugin.id}: summary`).toMatch(/One account is /);
      expect(plugin.summary, `${plugin.id}: summary`).toMatch(/resource/);
    }
  });

  it('lists no tool that mints a service token: the GitHub App and its mint are gone', () => {
    // ADR one-place-to-authorize-services-token-first: the two risks stay in the catalog, deprecated.
    const github = registry.require('github').plugin;
    expect(github.tools.find((t) => t.name === 'github__mint_install_token')).toBeUndefined();
  });
});

describe('riskExplainer', () => {
  const explain = riskExplainer(registry, catalogOfPlugin);

  it('finds the catalog row of an explicit id', () => {
    // `catalogOfPlugin` gives every action a `.W` pattern: a read action is of kind write.
    expect(explain('github.read-code')).toMatchObject({ kind: 'write', env: null, row: 1 });
    expect(explain('supabase.bulk-row-write')?.vector.blast).toBe('bulk');
    // stripe is SDK 6: its modes are resources, its catalog qualifies no right.
    expect(explain('stripe.catalog-write')).toMatchObject({
      base_id: 'stripe.catalog-write',
      env: null,
    });
    expect(explain('stripe[live].catalog-write')).toBeNull();
  });

  it("words each action as its plugin's actions do, the five labels SDK 6 changed included", () => {
    // Before lot 7 step 4 these were read from the plugins' 5.x risk catalogs.
    expect(
      Object.fromEntries(
        [
          'brevo.read-domains',
          'github-projects.item-add',
          'gmail.read-from',
          'gmail.draft-to',
          'gmail.send-to',
        ].map((id) => [id, explain(id)?.label]),
      ),
    ).toEqual({
      // was: List the sending domains of the mission and their recipient zones
      'brevo.read-domains': 'List the sending domains of the mission',
      // was: Add an issue, a pull request or a draft to the project
      'github-projects.item-add': 'Add a draft to the project',
      // was: Read messages from the correspondents of a label
      'gmail.read-from': 'Read messages from a correspondent',
      // was: Create a draft to the correspondents of a label
      'gmail.draft-to': 'Create a draft to a correspondent',
      // was: Send a message to the correspondents of a label
      'gmail.send-to': 'Send a message to a correspondent',
    });
  });

  it('answers null for an id no plugin declares as an action, a 5.x-only one included', () => {
    // The 5.x catch-all and Gmail's zone permissions are no action: a page shows the bare id.
    expect(explain('fly.uncategorized-write')).toBeNull();
    expect(explain('gmail.send-to-zone-self')).toBeNull();
    expect(explain('github.no-such-risk')).toBeNull();
    expect(explain('stripe[prod].catalog-write')).toBeNull();
    expect(explain('nowhere.read')).toBeNull();
    expect(explain('not a risk id')).toBeNull();
  });
});

describe('the rows of the shipped catalogs (decision tree, 2026-11-13)', () => {
  const rowsById = new Map(
    REPOSITORY_PLUGINS.flatMap((plugin) =>
      enumerateCatalog(catalogOfPlugin(plugin)).map((risk) => [risk.risk_id, risk] as const),
    ),
  );

  // What moved when the tree replaced the tier rule: a moderate cost or a public effect now
  // asks at Careful (row 2), an unbounded cost asks until Autonomous (row 3).
  it.each<[string, 1 | 2 | 3, string | null | undefined]>([
    ['fly.machine-create', 2, 'moderate-cost'],
    ['fly.machine-power', 2, undefined],
    ['fly.volume-create', 2, undefined],
    ['fly.volume-backup-settings', 2, undefined],
    ['fly.volume-snapshot', 2, undefined],
    ['fly.ip-write', 2, undefined],
    ['fly.certificate-write', 2, undefined],
    ['fly.scale', 3, 'unbounded-cost'],
    ['railway.deploy', 3, 'costly-to-undo'],
    ['ssh.exec-service-control', 2, undefined],
    ['stripe.read-catalog', 2, undefined],
    // Row 2 in its 5.x risk catalog; its SDK 6 facts put it in row 3 (lot 7 step 4).
    ['vercel.deploy', 3, undefined],
    ['vercel.fetch-deployment-url', 2, undefined],
    ['vercel.firewall-write', 2, undefined],
    ['vercel.firewall-rule-write', 2, undefined],
    ['vercel.ip-rule-write', 2, undefined],
    // A documentation read, corrected from "irreversible".
    ['context7.query-docs', 1, null],
  ])('%s sits in row %i', (id, row, reason) => {
    const risk = rowsById.get(id);
    expect(risk, id).toBeDefined();
    expect(risk?.row).toBe(row);
    if (reason !== undefined) expect(risk?.row_reason).toBe(reason);
  });

  it('no shipped catalog line carries a severity score or word', () => {
    for (const risk of rowsById.values()) {
      expect(Object.keys(risk)).not.toContain('severity');
      expect(Object.keys(risk)).not.toContain('level');
    }
  });
});

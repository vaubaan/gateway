import { createRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { enumerateCatalog } from '../missions/catalog-view';
import {
  macroActionAnchor,
  macroActionReferencePath,
  servicePath,
  riskAnchor,
  riskReferencePath,
  sectionPath,
} from './links';
import { serviceCards, riskExplainer } from './reference';

const registry = createRegistry(REPOSITORY_PLUGINS);

describe('links into the service reference', () => {
  it('points a risk id at its catalog entry, whatever its service label', () => {
    expect(riskReferencePath('github.read-code')).toBe('/reference/github#risk-github.read-code');
    expect(riskReferencePath('vercel[preview].deploy')).toBe(
      '/reference/vercel#risk-vercel.deploy',
    );
    expect(riskReferencePath('cloudflare-dns.read-zone')).toBe(
      '/reference/cloudflare-dns#risk-cloudflare-dns.read-zone',
    );
    expect(riskReferencePath('not a risk id')).toBeNull();
  });

  it('builds the service, macro-action and section paths', () => {
    expect(servicePath('upstash-redis')).toBe('/reference/upstash-redis');
    expect(macroActionReferencePath('github', 'read')).toBe('/reference/github#macro-read');
    expect(sectionPath('github', 'macro-actions')).toBe('/reference/github#macro-actions');
    expect(riskAnchor('github.read-code')).toBe('risk-github.read-code');
    expect(macroActionAnchor('read')).toBe('macro-read');
  });
});

describe('the cards of the shipped plugins', () => {
  it('has one card per plugin of the registry, alphabetical by name', () => {
    const cards = serviceCards(registry);
    expect(cards.map((card) => card.id).sort()).toEqual([...registry.ids].sort());
    const names = cards.map((card) => card.name.toLowerCase());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    for (const card of cards) {
      expect(card.counts.risks).toBeGreaterThan(0);
      expect(card.counts.macro_actions).toBeGreaterThan(0);
      expect(card.counts.risk_ids).toBeGreaterThanOrEqual(card.counts.risks);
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

  it('says, on a card, the planes of the model', () => {
    const cards = serviceCards(registry);
    expect(cards.find((card) => card.id === 'supabase')).toMatchObject({
      plane_slugs: ['account', 'db', 'storage', 'auth', 'functions'],
    });
    expect(cards.find((card) => card.id === 'github')).toMatchObject({ plane_slugs: ['repo'] });
  });
});

describe('riskExplainer', () => {
  const explain = riskExplainer(registry);

  it('finds the catalog row of an explicit id', () => {
    expect(explain('github.read-code')).toMatchObject({ kind: 'read', env: null });
    expect(explain('supabase.bulk-row-write')?.vector.blast).toBe('bulk');
    // stripe is SDK 6: its modes are resources, its catalog qualifies no right.
    expect(explain('stripe.catalog-write')).toMatchObject({
      base_id: 'stripe.catalog-write',
      env: null,
    });
    expect(explain('stripe[live].catalog-write')).toBeNull();
  });

  it('answers null for an id no catalog declares', () => {
    expect(explain('github.no-such-risk')).toBeNull();
    expect(explain('stripe[prod].catalog-write')).toBeNull();
    expect(explain('nowhere.read')).toBeNull();
    expect(explain('not a risk id')).toBeNull();
  });
});

describe('the rows of the shipped catalogs (decision tree, 2026-11-13)', () => {
  const rowsById = new Map(
    REPOSITORY_PLUGINS.flatMap((plugin) =>
      enumerateCatalog(plugin.catalog).map((risk) => [risk.risk_id, risk] as const),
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
    ['vercel.deploy', 2, undefined],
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

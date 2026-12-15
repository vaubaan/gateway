/**
 * What the built-in labels "account" and "open" decide, read from each plugin of the repo
 * (`builtinLabelScope`). The plugin's own sample calls that name no item at its grant level
 * stay inside the catalog patterns that have no grant-level segment: the rights card of
 * "account" is read from the catalog, and a sample reaching "account" through a pattern that
 * names the level (a list call naming every secret) is listed here on purpose.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { builtinLabelScope, patternReach, sampleReach } from '@vaubaan/gateway-core';
import type { ServicePlugin } from '@vaubaan/plugin-sdk';

const pluginsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../plugins');
const services = readdirSync(pluginsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => d.name)
  .filter((name) => existsSync(join(pluginsDir, name, 'src/index.ts')));

async function pluginOf(service: string): Promise<ServicePlugin> {
  const mod = (await import(pathToFileURL(join(pluginsDir, service, 'src/index.ts')).href)) as {
    default: ServicePlugin;
  };
  return mod.default;
}

/**
 * Samples that reach "account" through patterns that name the grant level: Outlook's event
 * writes on the default calendar, which the call does not name. Listed on purpose: a new one
 * is a classifier that names less than its patterns, to read before it reaches this list.
 */
const BEYOND_PATTERNS: Readonly<Record<string, readonly string[]>> = {
  outlook: [
    'outlook.event-create',
    'outlook.event-change',
    'outlook.notify-guests',
    'outlook.invite-internal',
    'outlook.event-delete',
    'outlook.event-respond',
  ],
};

describe('builtinLabelScope', () => {
  it.each(services)(
    '%s: its samples naming no grant-level item stay inside its "account" patterns',
    async (service) => {
      const plugin = await pluginOf(service);
      const patterns = patternReach(plugin);
      const beyond = [...sampleReach(plugin).account].filter((id) => !patterns.has(id));
      expect(beyond).toEqual(BEYOND_PATTERNS[service] ?? []);
      const scope = builtinLabelScope(plugin);
      for (const id of sampleReach(plugin).account) expect(scope.account.has(id)).toBe(true);
    },
  );

  it('GitHub: branch writes are never decided on "account", releases are', async () => {
    const scope = builtinLabelScope(await pluginOf('github'));
    expect(scope.account.has('github.feature-branch-write')).toBe(false);
    expect(scope.account.has('github.merge-protected')).toBe(false);
    expect(scope.account.has('github.create-release')).toBe(true);
    expect(scope.open.size).toBe(0);
  });

  it('Stripe: every write names its mode, so "account" decides no write but the catch-all', async () => {
    const plugin = await pluginOf('stripe');
    const account = builtinLabelScope(plugin).account;
    const writes = plugin.catalog.risks.filter((r) =>
      (typeof r.matches === 'string' ? [r.matches] : r.matches).every((m) => m.endsWith('.W')),
    );
    expect(writes.filter((r) => account.has(r.id)).map((r) => r.id)).toEqual([
      'stripe.uncategorized-write',
    ]);
  });

  it('Vercel: "open" decides what the documentation search touches, and only that', async () => {
    const scope = builtinLabelScope(await pluginOf('vercel'));
    expect([...scope.open]).toEqual(['vercel.read-account']);
  });
});

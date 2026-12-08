import { STARTUP_ACTOR_ID } from '@vaubaan/gateway-core';
import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging';
import type { ConnectionInstallResult } from '../plugins/install-service';
import type { PluginVersionRecord } from '../store/repositories/plugin-versions';
import { replaceOutgrownPlugins } from './outgrown-plugins';

const logger = createLogger({ level: 'error', redact: (s) => s, write: () => undefined });
const NAMES: Record<string, string> = { notion: 'Notion', linear: 'Linear' };
const nameOf = (id: string): string => NAMES[id] ?? id;

/** An install service whose answer per plugin the test gives; it records who asked. */
function installAnswering(answers: Record<string, ConnectionInstallResult>) {
  const asked: { id: string; userId: string }[] = [];
  return {
    asked,
    install: {
      async installForConnection(id: string, actor: { userId: string }) {
        asked.push({ id, userId: actor.userId });
        const answer = answers[id];
        if (answer === undefined) throw new Error(`no answer for ${id}`);
        return answer;
      },
    },
  };
}

const installed = (pluginId: string, version: string): PluginVersionRecord =>
  ({ pluginId, version, digest: `${pluginId}-${version}`, state: 'active' }) as PluginVersionRecord;

describe('replaceOutgrownPlugins', () => {
  it('replaces an installed plugin refused for its SDK range by the catalog version this release knows, installed as the start, and says from which version to which', async () => {
    const { asked, install } = installAnswering({
      notion: { ok: true, installed: installed('notion', '0.3.0') },
    });
    const report = await replaceOutgrownPlugins({
      install,
      installed: [{ id: 'notion', version: '0.2.0', sdkRange: '^2.0.0', outgrown: 'sdk-range' }],
      pinned: [],
      nameOf,
      logger,
    });
    expect(asked).toEqual([{ id: 'notion', userId: STARTUP_ACTOR_ID }]);
    expect(report.replaced).toEqual([
      { id: 'notion', name: 'Notion', from: '0.2.0', to: '0.3.0', outgrown: 'sdk-range' },
    ]);
    expect(report.notServed.size).toBe(0);
  });

  it.each([
    ['catalog-unreachable', 'catalog unreachable'],
    ['not-in-catalog', 'not in the catalog'],
    ['signature-invalid', 'catalog signature refused'],
    ['not-the-catalog-version', 'catalog signature refused'],
    ['sdk-out-of-range', "the catalog's version is too old as well"],
    ['did-not-load', "the catalog's version does not load either"],
  ] as const)(
    'leaves the plugin unserved, naming it and why, when the catalog answers %s',
    async (code, why) => {
      const { install } = installAnswering({ linear: { ok: false, code, message: 'detail' } });
      const report = await replaceOutgrownPlugins({
        install,
        installed: [{ id: 'linear', version: '2.0.0', sdkRange: '^2.0.0', outgrown: 'sdk-range' }],
        pinned: [],
        nameOf,
        logger,
      });
      expect(report.replaced).toEqual([]);
      expect(report.notServed.get('linear')).toBe(
        `The Linear plugin 2.0.0 is not loaded: SDK too old, ${why}. An administrator installs a version for this gateway from Administration › Plugins.`,
      );
    },
  );

  it('replaces an installed build made before labels the same way, and names that cause when the catalog cannot give one', async () => {
    const { asked, install } = installAnswering({
      notion: { ok: true, installed: installed('notion', '0.7.0') },
      linear: { ok: false, code: 'catalog-unreachable', message: 'offline' },
    });
    const report = await replaceOutgrownPlugins({
      install,
      installed: [
        { id: 'linear', version: '0.6.0', sdkRange: '^3.0.0', outgrown: 'before-labels' },
        { id: 'notion', version: '0.6.0', sdkRange: '^3.0.0', outgrown: 'before-labels' },
      ],
      pinned: [],
      nameOf,
      logger,
    });
    expect(asked.map((a) => a.id)).toEqual(['linear', 'notion']);
    expect(report.replaced).toEqual([
      { id: 'notion', name: 'Notion', from: '0.6.0', to: '0.7.0', outgrown: 'before-labels' },
    ]);
    expect(report.notServed.get('linear')).toBe(
      'The Linear plugin 0.6.0 is not loaded: built before labels, catalog unreachable. An administrator installs a version for this gateway from Administration › Plugins.',
    );
  });

  it('never replaces a pin built before labels: unpin or update', async () => {
    const { asked, install } = installAnswering({});
    const report = await replaceOutgrownPlugins({
      install,
      installed: [],
      pinned: [
        {
          id: 'notion',
          version: '0.6.0',
          sdkRange: '^3.0.0',
          outgrown: 'before-labels',
          path: '/plugins/notion',
        },
      ],
      nameOf,
      logger,
    });
    expect(asked).toEqual([]);
    expect(report.notServed.get('notion')).toBe(
      'The Notion plugin is pinned at 0.6.0, built before labels: unpin or update.',
    );
  });

  it('never replaces a pin the gateway refuses, even when a version of it is installed too', async () => {
    const { asked, install } = installAnswering({});
    const report = await replaceOutgrownPlugins({
      install,
      installed: [{ id: 'notion', version: '0.2.0', sdkRange: '^2.0.0', outgrown: 'sdk-range' }],
      pinned: [
        {
          id: 'notion',
          version: '0.1.0',
          sdkRange: '^1.0.0',
          outgrown: 'sdk-range',
          path: '/plugins/notion',
        },
      ],
      nameOf,
      logger,
    });
    expect(asked).toEqual([]);
    expect(report.replaced).toEqual([]);
    expect(report.notServed.get('notion')).toBe(
      'The Notion plugin is pinned at 0.1.0, which this gateway no longer loads: unpin or update.',
    );
  });
});

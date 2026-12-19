import { STARTUP_ACTOR_ID } from '@vaubaan/gateway-core';
import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging';
import type { OutgrownCause, OutgrownVersion } from '../plugins';
import type { ConnectionInstallResult, ReplacedVersion } from '../plugins/install-service';
import type {
  PluginStartOutcome,
  PluginVersionRecord,
} from '../store/repositories/plugin-versions';
import { replaceOutgrownPlugins } from './outgrown-plugins';

const logger = createLogger({ level: 'error', redact: (s) => s, write: () => undefined });
const NAMES: Record<string, string> = { notion: 'Notion', linear: 'Linear' };
const nameOf = (id: string): string => NAMES[id] ?? id;

/** An install service whose answer per plugin the test gives; it records who asked. */
function installAnswering(answers: Record<string, ConnectionInstallResult>) {
  const asked: { id: string; userId: string; replacing?: ReplacedVersion }[] = [];
  return {
    asked,
    install: {
      async installForConnection(
        id: string,
        actor: { userId: string },
        replacing?: ReplacedVersion,
      ) {
        asked.push({ id, userId: actor.userId, ...(replacing ? { replacing } : {}) });
        const answer = answers[id];
        if (answer === undefined) throw new Error(`no answer for ${id}`);
        return answer;
      },
    },
  };
}

/** An installed version this gateway outgrew, as `loadInstalled` reports it. */
const outgrownVersion = (
  id: string,
  version: string,
  sdkRange: string,
  outgrown: OutgrownCause,
): OutgrownVersion => ({
  id,
  version,
  digest: `${id}-${version}`,
  sdkRange,
  outgrown,
  failure: `@vaubaan/plugin-${id} ${version} was built for @vaubaan/plugin-sdk ${sdkRange}: pin a build of the plugin for this gateway, or remove the directory`,
});

/** The store's `recordStart`, recording what it is told. */
function versionsRecording() {
  const recorded: PluginStartOutcome[] = [];
  return {
    recorded,
    versions: {
      async recordStart(outcomes: readonly PluginStartOutcome[]) {
        recorded.push(...outcomes);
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
      versions: versionsRecording().versions,
      installed: [outgrownVersion('notion', '0.2.0', '^2.0.0', 'sdk-range')],
      pinned: [],
      nameOf,
      logger,
    });
    expect(asked).toEqual([
      {
        id: 'notion',
        userId: STARTUP_ACTOR_ID,
        replacing: { version: '0.2.0', digest: 'notion-0.2.0' },
      },
    ]);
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
        versions: versionsRecording().versions,
        installed: [outgrownVersion('linear', '2.0.0', '^2.0.0', 'sdk-range')],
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
      versions: versionsRecording().versions,
      installed: [
        outgrownVersion('linear', '0.6.0', '^3.0.0', 'before-labels'),
        outgrownVersion('notion', '0.6.0', '^3.0.0', 'before-labels'),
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

  it('handles an installed version this SDK refuses, though its range fits, like an outgrown one: replaced when the catalog gives one, else set aside with the SDK’s complaint', async () => {
    const complaint =
      "plugin 'linear': paths.presets[0].rules[0].level: expected the resource type its label holds, one of domain, list";
    const { asked, install } = installAnswering({
      notion: { ok: true, installed: installed('notion', '1.1.0') },
      linear: { ok: false, code: 'did-not-load', message: 'refused again' },
    });
    const { recorded, versions } = versionsRecording();
    const report = await replaceOutgrownPlugins({
      install,
      versions,
      installed: [
        { ...outgrownVersion('linear', '1.0.0', '^5.0.0', 'refused'), complaint },
        outgrownVersion('notion', '1.0.0', '^5.0.0', 'refused'),
      ],
      pinned: [],
      nameOf,
      logger,
    });
    expect(asked.map((a) => a.id)).toEqual(['linear', 'notion']);
    expect(report.replaced).toEqual([
      { id: 'notion', name: 'Notion', from: '1.0.0', to: '1.1.0', outgrown: 'refused' },
    ]);
    expect(report.notServed.get('linear')).toBe(
      `The Linear plugin 1.0.0 is not loaded: refused by this gateway's SDK (${complaint}), the catalog's version does not load either. An administrator installs a version for this gateway from Administration › Plugins.`,
    );
    expect(recorded).toContainEqual({
      digest: 'linear-1.0.0',
      outcome: 'failed',
      failure: `Refused by this gateway's plugin SDK (${complaint}), and the catalog could not replace it at start (the catalog's version does not load either): an administrator installs a version built for this gateway, from the catalog or as an upload.`,
    });
  });

  it('never replaces a pin this SDK refuses: unpin or update, with the SDK’s complaint', async () => {
    const { asked, install } = installAnswering({});
    const report = await replaceOutgrownPlugins({
      install,
      versions: versionsRecording().versions,
      installed: [],
      pinned: [
        {
          id: 'notion',
          version: '1.0.0',
          sdkRange: '^5.0.0',
          outgrown: 'refused',
          complaint: "plugin 'notion': displayName: expected a non-empty string",
          path: '/plugins/notion',
        },
      ],
      nameOf,
      logger,
    });
    expect(asked).toEqual([]);
    expect(report.notServed.get('notion')).toBe(
      "The Notion plugin is pinned at 1.0.0, which this gateway refuses (plugin 'notion': displayName: expected a non-empty string): unpin or update.",
    );
  });

  it('never replaces a pin built before labels: unpin or update', async () => {
    const { asked, install } = installAnswering({});
    const report = await replaceOutgrownPlugins({
      install,
      versions: versionsRecording().versions,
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
      versions: versionsRecording().versions,
      installed: [outgrownVersion('notion', '0.2.0', '^2.0.0', 'sdk-range')],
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

  /** A logger keeping each line's level and message. */
  function loggerKeeping() {
    const lines: { level: string; msg: string }[] = [];
    const kept = createLogger({
      level: 'info',
      redact: (text) => text,
      write: (_level, line) => {
        const { level, msg } = JSON.parse(line) as { level: string; msg: string };
        lines.push({ level, msg });
      },
    });
    return { lines, logger: kept };
  }

  it('keeps the replaced version as a previous one, never as one that did not load, and logs it at info with no error line', async () => {
    const { install } = installAnswering({
      notion: { ok: true, installed: installed('notion', '0.3.0') },
    });
    const { recorded, versions } = versionsRecording();
    const kept = loggerKeeping();
    await replaceOutgrownPlugins({
      install,
      versions,
      installed: [outgrownVersion('notion', '0.2.0', '^2.0.0', 'sdk-range')],
      pinned: [],
      nameOf,
      logger: kept.logger,
    });
    expect(recorded).toEqual([{ digest: 'notion-0.2.0', outcome: 'replaced' }]);
    expect(kept.lines).toEqual([
      {
        level: 'info',
        msg: 'plugin notion 0.2.0 was built for ^2.0.0: replaced by 0.3.0 from the catalog',
      },
    ]);
  });

  it('says on a version the catalog could not replace why, and what an administrator does, and logs it at error', async () => {
    const { install } = installAnswering({
      linear: { ok: false, code: 'catalog-unreachable', message: 'offline' },
    });
    const { recorded, versions } = versionsRecording();
    const kept = loggerKeeping();
    await replaceOutgrownPlugins({
      install,
      versions,
      installed: [outgrownVersion('linear', '0.6.0', '^3.0.0', 'before-labels')],
      pinned: [],
      nameOf,
      logger: kept.logger,
    });
    expect(recorded).toEqual([
      {
        digest: 'linear-0.6.0',
        outcome: 'failed',
        failure:
          'Built before labels, and the catalog could not replace it at start (catalog unreachable): an administrator installs a version built for this gateway, from the catalog or as an upload.',
      },
    ]);
    expect(kept.lines.map((line) => line.level)).toEqual(['error']);
  });

  it('keeps the loader’s refusal and its error line for an installed version a refused pin shadows', async () => {
    const { install } = installAnswering({});
    const { recorded, versions } = versionsRecording();
    const kept = loggerKeeping();
    await replaceOutgrownPlugins({
      install,
      versions,
      installed: [outgrownVersion('notion', '0.2.0', '^2.0.0', 'sdk-range')],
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
      logger: kept.logger,
    });
    expect(recorded).toEqual([]);
    expect(kept.lines).toEqual([
      { level: 'error', msg: 'plugin notion 0.2.0 no longer loads; it is left out' },
    ]);
  });
});

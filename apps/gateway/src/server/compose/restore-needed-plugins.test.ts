import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging';
import type { ConnectionInstallResult } from '../plugins/install-service';
import type { PluginVersionRecord } from '../store/repositories/plugin-versions';
import { notLoadedAtRestore, restoreNeededPlugins } from './wire-plugins';

const logger = createLogger({ level: 'error', redact: (s) => s, write: () => undefined });

/** An install service whose answer per plugin the test gives. */
const installAnswering = (answers: Record<string, ConnectionInstallResult>) => ({
  async installForConnection(id: string) {
    const answer = answers[id];
    if (answer === undefined) throw new Error(`no answer for ${id}`);
    return answer;
  },
});

describe('restoreNeededPlugins', () => {
  it('sets aside a service whose plugin the catalog gave but this gateway refuses, and leaves the rest to the boot check', async () => {
    const setAside = await restoreNeededPlugins(
      installAnswering({
        brevo: { ok: false, code: 'did-not-load', message: 'refused by the SDK' },
        notion: { ok: true, installed: { version: '1.0.0' } as PluginVersionRecord },
        linear: { ok: false, code: 'catalog-unreachable', message: 'offline' },
      }),
      [
        { service: 'brevo', accounts: 2, cause: 'missing' },
        { service: 'notion', accounts: 1, cause: 'missing' },
        { service: 'linear', accounts: 1, cause: 'missing' },
        { service: 'resend', accounts: 1, cause: 'disabled' },
      ],
      logger,
      (id) => (id === 'brevo' ? 'Brevo' : id),
    );
    expect([...setAside]).toEqual([['brevo', notLoadedAtRestore('Brevo')]]);
    expect(notLoadedAtRestore('Brevo')).toBe(
      'The Brevo plugin is not loaded: the version this release knows does not load on this gateway. An administrator installs a version for this gateway from Administration › Plugins.',
    );
  });
});

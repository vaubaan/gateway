import { createHash } from 'node:crypto';

import { packArchive } from '@vaubaan/plugin-sdk/archive';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { beforeAll, describe, expect, it } from 'vitest';

import { acmeBuild, acmeFiles, REFUSED_COMPLAINT } from '../../../tests/support/plugins/acme-build';
import { checkCatalogPins } from './check-pins';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const signedByTheCatalog = () => ({ level: 'vaubaan' as const });

describe('checkCatalogPins', () => {
  let loads: Uint8Array;
  let refused: Uint8Array;

  beforeAll(async () => {
    loads = packArchive(acmeFiles('1.1.0', await acmeBuild('1.1.0', false)));
    refused = packArchive(acmeFiles('1.0.0', await acmeBuild('1.0.0', true)));
  }, 60_000);

  /** A catalog serving `archives` by URL path, 404 for any other. */
  const catalogServing = (archives: Record<string, Uint8Array>): typeof fetch =>
    (async (url: URL | string) => {
      const bytes = archives[new URL(String(url)).pathname];
      return bytes === undefined
        ? new Response('Not Found', { status: 404 })
        : new Response(Buffer.from(bytes));
    }) as typeof fetch;

  it('loads each pinned version with this SDK, and says why one would be refused', async () => {
    const checks = await checkCatalogPins(
      new Map([['acme', { version: '1.0.0', sha256: sha256(refused) }]]),
      {
        sdkVersion: SDK_VERSION,
        fetch: catalogServing({ '/acme-v1.0.0/acme-v1.0.0.tgz': refused }),
        base: new URL('https://catalog.example/'),
        trust: signedByTheCatalog,
      },
    );
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ id: 'acme', version: '1.0.0' });
    expect(checks[0]?.problem).toBe(
      `@vaubaan/plugin-acme 1.0.0 is refused by this gateway's plugin SDK ${SDK_VERSION}: ${REFUSED_COMPLAINT}: install a build of the plugin for this gateway, or remove the directory`,
    );
    expect(checks[0]?.problem).not.toContain('vaubaan-check-pins-');
  }, 60_000);

  it('passes a version that loads, and refuses one not published, one whose sha256 differs, one not signed by the catalog', async () => {
    const fetch = catalogServing({
      '/acme-v1.1.0/acme-v1.1.0.tgz': loads,
    });
    const base = new URL('https://catalog.example/');
    const ok = await checkCatalogPins(
      new Map([['acme', { version: '1.1.0', sha256: sha256(loads) }]]),
      {
        sdkVersion: SDK_VERSION,
        fetch,
        base,
        trust: signedByTheCatalog,
      },
    );
    expect(ok).toEqual([{ id: 'acme', version: '1.1.0', problem: null }]);

    const missing = await checkCatalogPins(
      new Map([['acme', { version: '1.2.0', sha256: sha256(loads) }]]),
      {
        sdkVersion: SDK_VERSION,
        fetch,
        base,
        trust: signedByTheCatalog,
      },
    );
    expect(missing[0]?.problem).toBe('the catalog has published no archive of acme 1.2.0 yet');

    const otherBytes = await checkCatalogPins(
      new Map([['acme', { version: '1.1.0', sha256: '0'.repeat(64) }]]),
      {
        sdkVersion: SDK_VERSION,
        fetch,
        base,
        trust: signedByTheCatalog,
      },
    );
    expect(otherBytes[0]?.problem).toContain('this release pins 0000');

    const unsigned = await checkCatalogPins(
      new Map([['acme', { version: '1.1.0', sha256: sha256(loads) }]]),
      {
        sdkVersion: SDK_VERSION,
        fetch,
        base,
      },
    );
    expect(unsigned[0]?.problem).toBe('the archive is not signed by the catalog (unsigned)');
  }, 60_000);
});

/**
 * The pre-tag check of a release's catalog pins (`npm run release:check-pins`; workflow
 * "Release", handbook plugin-loading): every version `catalog-versions.json` pins is
 * downloaded as a gateway would (`fetchCatalogArchive`, its sha256 checked), read as an
 * archive, its catalog signature checked, and loaded with this release's SDK by the loader a
 * start uses (`readPluginDirectory`). A version this release would refuse — Brevo 1.0.0 under
 * 2.0.0-alpha.52, whose SDK 5.1 refused its definition — fails the check before the tag, never
 * on a client's gateway. Nothing is installed: each archive is unpacked in a temporary folder,
 * deleted after.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { readArchive } from '@vaubaan/plugin-sdk/archive';

import { ConfigError } from '../config';
import { fetchCatalogArchive, type KnownCatalogVersion } from './catalog';
import { readPluginDirectory } from './loader';
import { trustOf, type TrustVerdict } from './trust';

export interface PinCheck {
  readonly id: string;
  readonly version: string;
  /** `null` when the version loads; else why this release would not run it. */
  readonly problem: string | null;
}

export interface PinCheckOptions {
  readonly sdkVersion: string;
  readonly fetch: typeof fetch;
  readonly base?: URL;
  /** Tests: who signed the files; default the catalog's identity, no administrator key. */
  readonly trust?: (files: ReadonlyMap<string, Uint8Array>) => TrustVerdict;
}

/** Each pinned version, in id order, and what this release makes of it. */
export async function checkCatalogPins(
  known: ReadonlyMap<string, Pick<KnownCatalogVersion, 'version' | 'sha256'>>,
  options: PinCheckOptions,
): Promise<PinCheck[]> {
  const trust = options.trust ?? ((files) => trustOf(files, { trustedKeys: [] }));
  const checks: PinCheck[] = [];
  for (const id of [...known.keys()].sort()) {
    const { version, sha256 } = known.get(id) as Pick<KnownCatalogVersion, 'version' | 'sha256'>;
    checks.push({ id, version, problem: await problemOf(id, version, sha256, trust, options) });
  }
  return checks;
}

async function problemOf(
  id: string,
  version: string,
  sha256: string,
  trust: (files: ReadonlyMap<string, Uint8Array>) => TrustVerdict,
  options: PinCheckOptions,
): Promise<string | null> {
  const fetched = await fetchCatalogArchive(id, version, {
    fetch: options.fetch,
    sha256,
    ...(options.base !== undefined ? { base: options.base } : {}),
  });
  if (!fetched.ok) return fetched.message;
  let files: ReadonlyMap<string, Uint8Array>;
  try {
    ({ files } = readArchive(fetched.bytes));
  } catch (err) {
    return `the archive is not one: ${err instanceof Error ? err.message : 'unreadable'}`;
  }
  const verdict = trust(files);
  if (verdict.level !== 'vaubaan') {
    return `the archive is not signed by the catalog (${verdict.level === 'invalid' ? verdict.reason : verdict.level})`;
  }
  const scratch = mkdtempSync(join(tmpdir(), 'vaubaan-check-pins-'));
  const folder = join(scratch, id);
  try {
    for (const [path, bytes] of files) {
      const target = join(folder, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    const loaded = await readPluginDirectory(folder, { sdkVersion: options.sdkVersion });
    if (loaded.id !== id || loaded.version !== version) {
      return `the archive holds ${loaded.id} ${loaded.version}`;
    }
    return null;
  } catch (err) {
    if (err instanceof ConfigError) {
      // The loader's own sentence, without the folder it was unpacked in.
      return err.issues.map((issue) => issue.message.replace(`${folder}: `, '')).join('; ');
    }
    throw err;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

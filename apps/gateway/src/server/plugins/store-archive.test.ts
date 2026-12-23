/**
 * What an uploaded archive must carry beside its entry (`storeArchive`): its `actions.yaml`,
 * for the plugin it says it is. The action ids it declares are what the store accepts while
 * the version is kept, and what the activation page compares with the running version.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { ARCHIVE_MANIFEST_FILE, manifestOfFiles, packArchive } from '@vaubaan/plugin-sdk/archive';
import { afterEach, describe, expect, it } from 'vitest';

import { InstallRefusal, storeArchive } from './installed';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const ACTIONS = [
  'service: acme',
  'actions:',
  '  - id: acme.read-things',
  '  - id: acme.legacy-export',
  '    deprecated: true',
].join('\n');

function archive(actions: string | null): Uint8Array {
  const files = new Map<string, Uint8Array>([
    ['index.js', encode('export default {};')],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: '@vaubaan/plugin-acme',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
        }),
      ),
    ],
    ...(actions === null ? [] : [['actions.yaml', encode(actions)] as const]),
  ]);
  files.set(ARCHIVE_MANIFEST_FILE, encode(JSON.stringify(manifestOfFiles(files, 'acme', '1.0.0'))));
  return packArchive(files);
}

async function refusal(bytes: Uint8Array, dir: string): Promise<InstallRefusal> {
  try {
    await storeArchive(dir, bytes, { sdkVersion: SDK_VERSION });
  } catch (err) {
    if (err instanceof InstallRefusal) return err;
    throw err;
  }
  throw new Error('expected an InstallRefusal');
}

describe('storeArchive reads the actions an archive carries', () => {
  const dirs: string[] = [];
  const fresh = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'vaubaan-store-archive-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the action ids of its actions.yaml', async () => {
    const stored = await storeArchive(fresh(), archive(ACTIONS), { sdkVersion: SDK_VERSION });
    expect(stored.riskIds).toEqual(['acme.read-things', 'acme.legacy-export']);
  });

  it('refuses an archive without actions.yaml, or whose actions are for another plugin', async () => {
    expect(await refusal(archive(null), fresh())).toMatchObject({
      code: 'catalog-invalid',
      message: 'no actions.yaml in the archive',
    });
    expect(await refusal(archive(ACTIONS.replace(/acme/g, 'other')), fresh())).toMatchObject({
      code: 'id-mismatch',
      message: "the actions are for 'other', the archive for 'acme'",
    });
    expect(await refusal(archive('service: acme\nactions:\n  - id: Bad\n'), fresh())).toMatchObject(
      { code: 'catalog-invalid' },
    );
  });
});

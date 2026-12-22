/**
 * Builds of the SDK 6 Acme (`../compose/acme-sdk6.ts`; the SDK's 5.x `acme` fixture fails the
 * trial check since step 17a) as a plugin folder holds them: the entry bundled with its own SDK
 * copy, its package.json, the SDK fixture's catalog file and its manifest. `refused` exports it, after its
 * own `definePlugin` accepted it, with an empty display name, which the gateway's registry
 * refuses: a version whose range fits and whose definition this SDK refuses (Brevo 1.0.0 under
 * 2.0.0-alpha.52).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { ARCHIVE_MANIFEST_FILE, manifestOfFiles } from '@vaubaan/plugin-sdk/archive';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ACME = join(REPO, 'packages/plugin-sdk/tests/fixtures/acme');
/** The SDK 6 Acme: a plugin with no parts() fails its trial (step 17a of lot 7). */
const ACME_SDK6 = join(REPO, 'apps/gateway/tests/support/compose/acme-sdk6.ts');

/** "plugin 'acme': …": what the registry says of a `refused` build. */
export const REFUSED_COMPLAINT = "plugin 'acme': displayName: expected a non-empty string";

/** acme at `version` through its own `definePlugin`; `refused`: then an empty display name. */
export async function acmeBuild(version: string, refused: boolean): Promise<string> {
  const result = await build({
    stdin: {
      contents: [
        `import { acmePlugin } from ${JSON.stringify(ACME_SDK6)};`,
        `import { definePlugin } from '@vaubaan/plugin-sdk';`,
        `const plugin = definePlugin({ ...acmePlugin(), version: ${JSON.stringify(version)} });`,
        refused ? `export default { ...plugin, displayName: '' };` : `export default plugin;`,
      ].join('\n'),
      resolveDir: REPO,
      loader: 'ts',
      sourcefile: 'acme-entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    logLevel: 'silent',
  });
  const [out] = result.outputFiles;
  if (!out) throw new Error('esbuild wrote nothing');
  return out.text;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The files of acme `version` with `code` as its entry, and their manifest. */
export function acmeFiles(version: string, code: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>([
    ['index.js', encode(code)],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: '@vaubaan/plugin-acme',
          version,
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
          license: 'UNLICENSED',
        }),
      ),
    ],
    ['risk-catalog.yaml', readFileSync(join(ACME, 'risk-catalog.yaml'))],
  ]);
  files.set(ARCHIVE_MANIFEST_FILE, encode(JSON.stringify(manifestOfFiles(files, 'acme', version))));
  return files;
}

/**
 * Structural test (P852, option B; lot 7 W1c): no text an agent reads names a refusal code the
 * gateway no longer answers. Such a code (`RECORDED_ONLY_REFUSAL_CODES`) lives on only in the
 * records written before, for a person reading the Activity; an agent told it may receive one
 * would wait for an answer that never comes.
 *
 * The agent reads the kit and the instructions (`missions/bootstrap-kit.ts`), the refusals with
 * their hints and the catalog (`server/execution/`, `gateway-core`), and the plugins' texts, tool
 * descriptions first (`plugins/<id>/src`, the SDK's shared refusals, the scaffold an author's
 * agent reads). Every file git tracks there is scanned whole, tests aside.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RECORDED_ONLY_REFUSAL_CODES } from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

/** Where the texts an agent reads are written. */
const AGENT_TEXT_ROOTS = [
  'apps/gateway/src/server/missions/bootstrap-kit.ts',
  'apps/gateway/src/server/execution',
  'packages/gateway-core/src',
  'packages/plugin-sdk/src',
  'packages/plugin-cli/scaffold',
  'plugins',
];

function agentTextFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', ...AGENT_TEXT_ROOTS], {
    cwd: REPO,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((f) => /\.(ts|md|ya?ml|json)$/.test(f))
    .filter((f) => !/\.test\.ts$/.test(f) && !f.includes('/tests/'))
    .filter((f) => !f.startsWith('plugins/') || /^plugins\/[^/]+\/(src|skills)\//.test(f));
}

/** The files that name a code no longer answered, with each code they name. */
function deadCodesNamed(files: readonly string[], read: (file: string) => string): string[] {
  const found: string[] = [];
  for (const file of files) {
    const text = read(file);
    for (const code of RECORDED_ONLY_REFUSAL_CODES) {
      if (text.includes(code)) found.push(`${file}: ${code}`);
    }
  }
  return found;
}

describe('no text an agent reads names a refusal code the gateway no longer answers', () => {
  const files = agentTextFiles();

  it('scans the kit, the refusals and their hints, the catalog and every plugin source', () => {
    expect(files).toContain('apps/gateway/src/server/missions/bootstrap-kit.ts');
    expect(files).toContain('packages/gateway-core/src/errors.ts');
    expect(files).toContain('apps/gateway/src/server/execution/tools.ts');
    expect(files).toContain('plugins/gmail/src/tools.ts');
    expect(files).toContain('plugins/vaubaan/src/tools.ts');
    expect(files.length).toBeGreaterThan(300);
  });

  it('no such text names a code of RECORDED_ONLY_REFUSAL_CODES', () => {
    expect(deadCodesNamed(files, (f) => readFileSync(resolve(REPO, f), 'utf8'))).toEqual([]);
  });

  it('would catch a kit line that names one', () => {
    const line = `refused \`${RECORDED_ONLY_REFUSAL_CODES[0]}\` when no rule sorts it`;
    expect(deadCodesNamed(['kit.ts'], () => line)).toEqual([
      `kit.ts: ${RECORDED_ONLY_REFUSAL_CODES[0]}`,
    ]);
  });
});

/**
 * Structural: the invariants ESLint holds (`eslint.config.js`), proven where the
 * index can find them. A lint rule is quiet when its `files` stop matching or a
 * later block replaces it, so each check here asks ESLint for the configuration
 * of a real path, then runs that very rule on a planted offence and on what is
 * allowed beside it.
 *
 *   - named-package-barrels: no `export *` in the barrels of the shared packages;
 *   - module-mocks-isolated: `vi.mock` / `vi.doMock` only under
 *     `apps/<app>/tests/unit/app/` (the `isolated` project of vitest.config.ts);
 *   - client-imports-no-server-value: the pure rules of `src/lib` import no value
 *     from `src/server` (the `'use client'` half is `client-imports.test.ts`).
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const eslint = new ESLint({ cwd: REPO });

/** The rules `eslint.config.js` gives `file` that report `code`, by rule name. */
async function reported(file: string, ruleName: string, code: string): Promise<string[]> {
  const config = (await eslint.calculateConfigForFile(join(REPO, file))) as Linter.Config;
  const rule = config.rules?.[ruleName];
  if (rule === undefined) return [`no ${ruleName} for ${file}`];
  const linter = new Linter({ configType: 'flat', cwd: REPO });
  const messages = linter.verify(
    code,
    [
      {
        files: ['**/*.{ts,tsx,mjs}'],
        languageOptions: { parser: tseslint.parser, sourceType: 'module' },
        plugins: { '@typescript-eslint': tseslint.plugin },
        rules: { [ruleName]: rule },
      },
    ],
    { filename: join(REPO, file) },
  );
  return messages.map((message) => message.ruleId ?? message.message);
}

/** Loading the config and the parser is past the 5 s default on a loaded machine. */
const LINT_TIMEOUT_MS = 30_000;

describe('the invariants ESLint holds', { timeout: LINT_TIMEOUT_MS }, () => {
  it.each([
    'packages/shared/src/index.ts',
    'packages/gateway-core/src/index.ts',
    'packages/policy-engine/src/index.ts',
    'packages/telemetry/src/index.ts',
  ])('%s names every export, none with export *', async (barrel) => {
    expect(await reported(barrel, 'no-restricted-syntax', `export * from './x';`)).toEqual([
      'no-restricted-syntax',
    ]);
    expect(
      await reported(barrel, 'no-restricted-syntax', `export { a, type B } from './x';`),
    ).toEqual([]);
  });

  it('replaces a module only in a file of the isolated project', async () => {
    const mocks = `import { vi } from 'vitest';\nvi.mock('a');\nvi.doMock('b');\n`;
    for (const file of [
      'apps/gateway/tests/integration/planted.test.ts',
      'apps/gateway/tests/unit/server/planted.test.ts',
      'apps/gateway/src/server/planted.test.ts',
      'packages/shared/tests/planted.test.ts',
      'plugins/github/tests/unit/planted.test.ts',
      'scripts/planted.test.mjs',
    ]) {
      expect(await reported(file, 'no-restricted-properties', mocks), file).toEqual([
        'no-restricted-properties',
        'no-restricted-properties',
      ]);
    }
    expect(
      await reported(
        'apps/gateway/tests/unit/app/planted.test.ts',
        'no-restricted-properties',
        mocks,
      ),
    ).toEqual(['no no-restricted-properties for apps/gateway/tests/unit/app/planted.test.ts']);
  });

  it('the pure rules of src/lib import no value from src/server', async () => {
    const rule = '@typescript-eslint/no-restricted-imports';
    for (const dir of ['authority', 'missions', 'services', 'shares']) {
      const file = `apps/gateway/src/lib/${dir}/planted.ts`;
      expect(
        await reported(
          file,
          rule,
          `import { a } from '@/server/store';\nimport { b } from '../../server/budget';\n`,
        ),
        file,
      ).toEqual([rule, rule]);
      expect(
        await reported(
          file,
          rule,
          `import type { A } from '@/server/store';\nimport { type B } from '../../server/budget';\nimport { c } from '../missions/model';\n`,
        ),
        file,
      ).toEqual([]);
    }
  });
});

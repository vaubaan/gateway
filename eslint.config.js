// Flat ESLint config (ESLint 9). Applies to JS/TS across the monorepo.
// Strict TS rules per CLAUDE.md: noImplicitAny, strictNullChecks, no-floating-promises.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/** An SDK error recognised by `instanceof`, outside the SDK: see the block that uses it. */
const SDK_ERROR_BY_INSTANCEOF = {
  selector:
    "BinaryExpression[operator='instanceof'][right.name=/^(UpstreamAuthError|CredentialRefusal|UpstreamHttpError|UpstreamProtocolError|UpstreamAnswerTooLarge|UpstreamRefusalError|UpstreamFailureError|ExecutorRefusal|GitProtocolError|PktLineError|ServiceConnectionError)$/]",
  message:
    'An SDK error is recognised by its guard (isUpstreamAuthError…), never by instanceof: a pinned plugin carries its own copy of the SDK (docs/handbook/plugin-sdk.md).',
};

/** `export * from …` in a package barrel: see the block that uses it. */
const EXPORT_ALL = {
  selector: 'ExportAllDeclaration',
  message:
    'A package barrel names every export (no export *): a change of the package contract is then a visible line.',
};

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      '**/dist/**',
      '**/.next/**',
      // Parallel-agent worktrees are independent git checkouts (gitignored) —
      // don't lint them as part of the main project.
      '.claude/worktrees/**',
      // Local agent reports and scratch files (gitignored).
      '.vaubaan/**',
      '**/out/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/.turbo/**',
      '**/.cache/**',
      // Test cases of the Semgrep rules: written to break them (scripts/sast.sh).
      '.semgrep/**',
      '.build/**',
      // Config files don't go through type-aware linting (no tsconfig include).
      'eslint.config.js',
      '**/postcss.config.mjs',
      '**/next.config.ts',
      '**/playwright.config.ts',
      'vitest.config.ts',
      // Next.js generates this file; the triple-slash reference is required.
      '**/next-env.d.ts',
      // fumadocs-mdx generates the site's collections (apps/website, `npm run generate`).
      'apps/website/.source/**',
      'apps/website/source.config.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.config.{js,cjs,mjs,ts}', '*.config.*.{js,cjs,mjs,ts}'],
          defaultProject: 'tsconfig.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        {
          // React event handlers (onSubmit, onClick) routinely receive async fns;
          // the void return is fine here. Keep argument/return checks elsewhere.
          checksVoidReturn: { attributes: false },
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // `async fn() { return value }` is fine when implementing a Promise-returning
      // contract (interface or override). The rule is stylistic and creates friction.
      '@typescript-eslint/require-await': 'off',
      // The policy engine deliberately String-coerces unknown values; the rule
      // would force us to special-case objects that we never expect.
      '@typescript-eslint/no-base-to-string': 'off',
      // Many test mocks pass methods as properties; for unit-test ergonomics we
      // accept the trade-off. Production callsites are reviewed independently.
      '@typescript-eslint/unbound-method': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  // A plugin imports the SDK and nothing else of the gateway, its tests included
  // (ADR plugin-contract-and-credential-spec): what a test needs of the policy
  // engine comes from `@vaubaan/plugin-sdk/testing`.
  {
    files: ['plugins/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@vaubaan/*', '!@vaubaan/plugin-sdk', '!@vaubaan/plugin-sdk/*'],
              message:
                'A plugin imports @vaubaan/plugin-sdk (and /testing, /git) and nothing else of the gateway: see plugins/README.md.',
            },
            {
              group: ['**/apps/**', '**/packages/**'],
              message:
                'A plugin never reaches into the gateway by path: import @vaubaan/plugin-sdk.',
            },
          ],
        },
      ],
    },
  },
  // The host identifies an SDK error by its brand, never by `instanceof` (ADR
  // plugins-bundled-or-pinned-by-the-operator): a pinned plugin carries its own copy of the
  // SDK, so its errors are instances of another class. The SDK itself, and `@vaubaan/shared`
  // where three of the classes live, test their own instances.
  {
    files: ['apps/**/*.{ts,tsx}', 'packages/**/*.ts'],
    ignores: ['packages/plugin-sdk/**', 'packages/shared/src/**'],
    rules: { 'no-restricted-syntax': ['error', SDK_ERROR_BY_INSTANCEOF] },
  },
  // The barrels of the shared packages name their public API (packages audit 2026-10-31, F5;
  // structural invariant named-package-barrels): an `export *` makes every helper of a module
  // public the day it is written. A later `no-restricted-syntax` replaces an earlier one, so
  // the barrels the block above covers keep its selector too.
  {
    files: [
      'packages/gateway-core/src/index.ts',
      'packages/policy-engine/src/index.ts',
      'packages/telemetry/src/index.ts',
    ],
    rules: { 'no-restricted-syntax': ['error', SDK_ERROR_BY_INSTANCEOF, EXPORT_ALL] },
  },
  {
    files: ['packages/shared/src/index.ts'],
    rules: { 'no-restricted-syntax': ['error', EXPORT_ALL] },
  },
  // A test file that replaces a module runs in the `isolated` project of vitest.config.ts
  // (ISOLATED_TESTS, `apps/<app>/tests/unit/app/`); anywhere else the mock applies or not by
  // the order the files ran in (structural invariant module-mocks-isolated).
  {
    files: ['**/*.test.{ts,tsx,mjs}'],
    ignores: ['apps/*/tests/unit/app/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['mock', 'doMock'].map((property) => ({
          object: 'vi',
          property,
          message:
            'A module mock runs only in the isolated project: move the file under apps/<app>/tests/unit/app/, or pass the fake through its dependencies.',
        })),
      ],
    },
  },
  // The pure rules the forms run in the browser import no value from src/server: one
  // careless import would carry the store into the bundle (packages audit 2026-10-31, F6;
  // structural invariant client-imports-no-server-value). Types are erased at build.
  {
    files: ['apps/gateway/src/lib/{authority,missions,services}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/server', '@/server/**', '**/server', '**/server/**'],
              allowTypeImports: true,
              message:
                'A pure rule of src/lib imports no value from src/server (types only): it runs in the browser.',
            },
          ],
        },
      ],
    },
  },
  // CLI-ish ops scripts log to stdout by design; console is OK.
  {
    files: [
      'scripts/**/*.ts',
      'scripts/**/*.mjs',
      'apps/desktop/scripts/*.mjs',
      'deploy/dev/*.mjs',
    ],
    rules: {
      'no-console': 'off',
      // .mjs files run via tsconfig allowDefaultProject without strict
      // type-aware inference for Node stdlib return types (readdirSync
      // is inferred as any[]). The narrowing happens at runtime; ops
      // scripts don't carry the same type budget as production code.
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
    },
  },
  // The service worker of notifications (`apps/gateway/public/sw.js`) is served as is: plain
  // JavaScript in a worker scope, outside every tsconfig, linted without type information.
  {
    files: ['apps/gateway/public/**/*.js'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: { ...globals.serviceworker },
    },
  },
  // The desktop app's start page (`apps/desktop/ui/`), bundled into the shell: plain browser
  // JavaScript outside every tsconfig, linted without type information.
  {
    files: ['apps/desktop/ui/**/*.js'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: { ...globals.browser },
    },
  },
  prettier,
);

/**
 * Entry of `apps/gateway/migration-dry-run.mjs` in the image (bundled by
 * `scripts/build-commands.mjs`). Everything is in `cli.ts`; this file only binds it to the
 * process. Whatever escapes is reported by one fixed line, never a stack.
 */
import { runMigrationDryRunCli, UNEXPECTED_FAILURE } from './cli';
import { imagePluginsAtStart } from './plugins-at-start';

try {
  process.exitCode = await runMigrationDryRunCli(
    process.argv.slice(2),
    {
      stdout: (text) => process.stdout.write(text),
      stderr: (text) => process.stderr.write(text),
      uid: typeof process.getuid === 'function' ? process.getuid() : null,
    },
    { plugins: (config) => imagePluginsAtStart(config) },
  );
} catch {
  // expected: runMigrationDryRunCli already answers its own failures; this is the last guard, message withheld
  process.stderr.write(UNEXPECTED_FAILURE);
  process.exitCode = 1;
}

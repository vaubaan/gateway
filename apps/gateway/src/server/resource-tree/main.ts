/**
 * Entry of `apps/gateway/resource-tree.mjs` in the image (bundled by
 * `scripts/build-commands.mjs`). Everything is in `dry-run.ts`; this file only binds it to
 * the process. Whatever escapes is reported by one fixed line, never a stack.
 */
import { runResourceTreeCli, UNEXPECTED_FAILURE } from './dry-run';

try {
  process.exitCode = await runResourceTreeCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
  });
} catch {
  // expected: runResourceTreeCli already answers its own failures; this is the last guard, message withheld
  process.stderr.write(UNEXPECTED_FAILURE);
  process.exitCode = 1;
}

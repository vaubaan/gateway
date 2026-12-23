/**
 * Structural test (spec §10, "Structural": "every plugin declares one root, one parent per other
 * type, each action on exactly one type; its test kit replays its use cases on its demo data"):
 * the second half, held over every plugin the image ships. `definePlugin` already refuses, at
 * import, a declaration with no root, two roots, an unknown parent or an action on no declared
 * type (`plugin-contract.test.ts` imports every package); the replay of the use cases on the demo
 * data is a call each plugin's own tests make (`assertUseCases` of the SDK test kit), so a plugin
 * whose tests stop making it would lose the proof silently.
 *
 * Read with the TypeScript parser over every test file of each shipped plugin: a call of
 * `assertUseCases`, not a mention in a comment or a string.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { eachNode, parsed, PLUGINS } from './plugin-sources';

const REPLAY = 'assertUseCases';

function testFilesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return testFilesUnder(path);
    return name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Whether the source calls `assertUseCases` (as a name or a member). */
function callsReplay(source: ts.SourceFile): boolean {
  let found = false;
  eachNode(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    const name = ts.isIdentifier(callee)
      ? callee.text
      : ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : null;
    if (name === REPLAY) found = true;
  });
  return found;
}

describe('every shipped plugin replays its use cases on its demo data', () => {
  it('the check reads a call, and not a mention in a comment or a string', () => {
    const called = ts.createSourceFile(
      'a.test.ts',
      `assertUseCases(plugin, demo);`,
      ts.ScriptTarget.Latest,
    );
    const kit = ts.createSourceFile(
      'b.test.ts',
      `testing.assertUseCases(plugin, demo);`,
      ts.ScriptTarget.Latest,
    );
    const mentioned = ts.createSourceFile(
      'c.test.ts',
      `// assertUseCases(plugin, demo)\nconst name = 'assertUseCases(plugin, demo)';`,
      ts.ScriptTarget.Latest,
    );
    expect([callsReplay(called), callsReplay(kit), callsReplay(mentioned)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('calls assertUseCases in its own tests', () => {
    expect(REPOSITORY_PLUGINS.length, 'the image ships no plugin').toBeGreaterThan(0);
    const offenders = REPOSITORY_PLUGINS.filter(
      ({ id }) =>
        !testFilesUnder(join(PLUGINS, id, 'tests')).some((file) => callsReplay(parsed(file))),
    ).map(({ id }) => id);
    expect(offenders, 'shipped plugins whose tests replay no use case').toEqual([]);
  });
});

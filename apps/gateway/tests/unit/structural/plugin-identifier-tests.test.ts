/**
 * Structural test (ADR plugin-identifiers-one-grammar-for-classify-and-execute):
 * every plugin under `plugins/` — shipped, or the template a contributor
 * copies — has a test file that feeds hostile identifiers to **both** its
 * split (`parts()`, SDK 6) and its executor.
 *
 * "What is executed is what was split" is a property of each plugin and
 * is proven in each plugin's own tests. This file only holds that no plugin
 * is without that proof: a plugin added tomorrow fails here until it has one.
 * The directory is read, not listed; and every plugin the image ships must be
 * one of the directories found.
 *
 * What counts as such a test file is read with the TypeScript parser, not
 * matched as text: the hostile values are string literals of the code, the
 * split and the executor are **called** (an import, a comment or the word
 * "executed" in a title is not a call), and at least one test of the file runs
 * (not `skip`, not `todo`). It remains a statement about the shape of the
 * file: that the calls are handed the hostile values is what the plugin's own
 * assertions say, read one by one in `manifest.ts`.
 *
 * The behaviour itself is proven by the SDK kit: `assertIdentifiersRefused`
 * runs the plugin's own `parts()` and `execute` on every string argument of
 * its samples, with the hostile values, and holds that a declined value sends
 * nothing and an accepted one is named exactly (`packages/plugin-sdk`,
 * `testing/identifiers.ts`). Here, every plugin must call it in a test that
 * runs: a plugin added tomorrow cannot leave it out.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const PLUGINS = join(REPO, 'plugins');

/** The dot segment, and at least one encoded or separator form: the values the defect lived on. */
const DOT_SEGMENT = /^\.\.$/;
const OTHER_HOSTILE = /%2e%2e|%2f|\.\.\/|\/\.\./i;
const RUNNERS = new Set(['it', 'test']);
/** The SDK kit's behavioural proof (`@vaubaan/plugin-sdk/testing`). */
const IDENTIFIER_PROOF = 'assertIdentifiersRefused';
const NEVER_RUNS = new Set(['skip', 'todo']);
/** A call of the split: `plugin.parts(…)`, `partsOf(…)`, `splitCall(…)`. */
const SPLIT = /^(parts|split)/i;
/**
 * The two rules that parse every plugin's tests: about a second alone, several under
 * coverage instrumentation and a full suite's load (ci.yml, job `coverage`).
 */
const PARSES_EVERY_PLUGIN = 30_000;

interface FileShape {
  /** String literals of the code (comments are not part of the tree). */
  readonly literals: string[];
  /** Names of what is called: `plugin.parts(…)`, `plugin.execute(…)`. */
  readonly called: Set<string>;
  /** Tests that run: `it(…)`, `it.each(…)(…)`, not `it.skip` nor `it.todo`. */
  readonly runningTests: number;
}

function shapeOf(code: string, path = 'plugin.test.ts'): FileShape {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.ES2022, false);
  const literals: string[] = [];
  const called = new Set<string>();
  let runningTests = 0;
  /** `it`, `it.each`, `it.skip`, `it.each(table)`: the runner and what was chained on it. */
  const runnerOf = (node: ts.Expression): { root: string; chain: string[] } | null => {
    if (ts.isIdentifier(node)) return { root: node.text, chain: [] };
    if (ts.isPropertyAccessExpression(node)) {
      const inner = runnerOf(node.expression);
      return inner && { root: inner.root, chain: [...inner.chain, node.name.text] };
    }
    if (ts.isCallExpression(node)) return runnerOf(node.expression);
    return null;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) literals.push(node.text);
    if (ts.isTemplateExpression(node)) literals.push(node.getText(source));
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee)) called.add(callee.text);
      if (ts.isPropertyAccessExpression(callee)) called.add(callee.name.text);
      const runner = runnerOf(callee);
      const hasBody = node.arguments.some(
        (argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
      );
      if (
        runner &&
        RUNNERS.has(runner.root) &&
        hasBody &&
        !runner.chain.some((name) => NEVER_RUNS.has(name))
      ) {
        runningTests += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { literals, called, runningTests };
}

/** True when the file feeds hostile identifiers to a split and to an executor. */
function provesBothSides(shape: FileShape): boolean {
  const calls = [...shape.called];
  return (
    shape.runningTests > 0 &&
    shape.literals.some((literal) => DOT_SEGMENT.test(literal)) &&
    shape.literals.some((literal) => OTHER_HOSTILE.test(literal)) &&
    calls.some((name) => SPLIT.test(name)) &&
    calls.some((name) => /^execut/i.test(name))
  );
}

const pluginDirs = readdirSync(PLUGINS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(PLUGINS, entry.name, 'package.json')))
  .map((entry) => entry.name)
  .sort();

/**
 * Each plugin unit test file, read once and parsed at most once for both rules below.
 * Parsing is the cost of this file, about ten times slower under coverage
 * instrumentation (ci.yml, job `coverage`), where parsing all of them twice reached the
 * 5 s limit. A file whose text lacks a word a rule needs is not parsed for that rule:
 * the tree cannot call a name its text does not hold, so skipping it never finds a proof
 * that is not there. A rule stops at a plugin's first proof, looked for first in the files
 * that call the kit, where it usually is.
 */
const filesOf = new Map<string, { name: string; code: string; shape?: FileShape }[]>();
function unitTestFilesOf(plugin: string) {
  let files = filesOf.get(plugin);
  if (!files) {
    const dir = join(PLUGINS, plugin, 'tests/unit');
    files = existsSync(dir)
      ? readdirSync(dir)
          .filter((name) => /\.test\.ts$/.test(name))
          .map((name) => ({ name, code: readFileSync(join(dir, name), 'utf8') }))
          .sort(
            (a, b) =>
              Number(b.code.includes(IDENTIFIER_PROOF)) - Number(a.code.includes(IDENTIFIER_PROOF)),
          )
      : [];
    filesOf.set(plugin, files);
  }
  return files;
}
function parsed(file: { name: string; code: string; shape?: FileShape }): FileShape {
  file.shape ??= shapeOf(file.code, file.name);
  return file.shape;
}

/** True when a running test of one of the plugin's unit test files calls the SDK's identifier proof. */
function hasKitProof(plugin: string): boolean {
  return unitTestFilesOf(plugin)
    .filter(({ code }) => code.includes(IDENTIFIER_PROOF))
    .some((file) => {
      const shape = parsed(file);
      return shape.runningTests > 0 && shape.called.has(IDENTIFIER_PROOF);
    });
}

/** True when one of the plugin's unit test files exercises hostile identifiers on both sides. */
function hasIdentifierTest(plugin: string): boolean {
  return unitTestFilesOf(plugin)
    .filter(({ code }) => /parts|split/i.test(code) && /execut/i.test(code))
    .some((file) => provesBothSides(parsed(file)));
}

describe('every plugin proves that what it executes is what it split', () => {
  it('finds the plugins, the template among them, and every shipped one', () => {
    expect(pluginDirs).toContain('_template');
    expect(pluginDirs.length).toBeGreaterThanOrEqual(REPOSITORY_PLUGINS.length + 1);
    const manifests = new Set(
      pluginDirs.map(
        (dir) =>
          (
            JSON.parse(readFileSync(join(PLUGINS, dir, 'package.json'), 'utf8')) as {
              name?: string;
            }
          ).name,
      ),
    );
    // Each shipped plugin is one of these directories: none is tested by omission.
    for (const plugin of REPOSITORY_PLUGINS) {
      expect(
        manifests.has(`@vaubaan/plugin-${plugin.id}`),
        `no directory under plugins/ is the package of '${plugin.id}'`,
      ).toBe(true);
    }
  });

  it('does not take an import, a comment or a skipped test for a proof', () => {
    const real = `
      import { plugin, executeWidget } from '../src';
      it.each(['..', '%2e%2e', 'a/../b'])('refuses %s', async (id) => {
        expect(plugin.parts('get', { id }, [])).toHaveProperty('declined');
        expect((await executeWidget(ctx, 'get', { id })).isError).toBe(true);
      });`;
    expect(provesBothSides(shapeOf(real))).toBe(true);

    // The words are there; nothing is called.
    const wordsOnly = `
      import { partsOfWidget, executeWidget } from '../src';
      // feeds '..' and '%2e%2e' to parts and to execute
      const table = ['..', '../x'];
      it('is executed as split', () => { expect(table).toHaveLength(2); });`;
    expect(provesBothSides(shapeOf(wordsOnly))).toBe(false);

    // Called, in a test that never runs.
    expect(provesBothSides(shapeOf(real.replace('it.each', 'it.skip.each')))).toBe(false);
    expect(
      provesBothSides(
        shapeOf(`it.todo('refuses ..'); const x = ['..', '../x']; parts(x); execute(x);`),
      ),
    ).toBe(false);
    // One side only.
    expect(provesBothSides(shapeOf(real.replace(/executeWidget\(ctx/, 'runWidget(ctx')))).toBe(
      false,
    );
    // The 5.x classifier is not the split.
    expect(provesBothSides(shapeOf(real.replace('plugin.parts(', 'plugin.classify(')))).toBe(false);
  });

  it(
    'every plugin has a test feeding hostile identifiers to its split and to execute',
    () => {
      expect(pluginDirs.length).toBeGreaterThan(0);
      const without = pluginDirs.filter((plugin) => !hasIdentifierTest(plugin));
      expect(
        without,
        'plugins with no unit test feeding hostile identifiers to both sides',
      ).toEqual([]);
    },
    PARSES_EVERY_PLUGIN,
  );

  it(
    'every plugin runs the identifier proof of the SDK kit',
    () => {
      expect(pluginDirs.length).toBeGreaterThan(0);
      const without = pluginDirs.filter((plugin) => !hasKitProof(plugin));
      expect(without, `plugins with no running test that calls ${IDENTIFIER_PROOF}`).toEqual([]);
    },
    PARSES_EVERY_PLUGIN,
  );

  it('does not take an import of the kit, or a skipped test, for a run of it', () => {
    const calls = (code: string) => {
      const shape = shapeOf(code);
      return shape.runningTests > 0 && shape.called.has(IDENTIFIER_PROOF);
    };
    const real = `
      import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';
      test('hostile identifiers', async () => { await assertIdentifiersRefused(plugin, SAMPLES, { context }); });`;
    expect(calls(real)).toBe(true);
    expect(calls(real.replace('await assertIdentifiersRefused(', 'await somethingElse('))).toBe(
      false,
    );
    expect(calls(real.replace("test('", "test.skip('"))).toBe(false);
  });
});

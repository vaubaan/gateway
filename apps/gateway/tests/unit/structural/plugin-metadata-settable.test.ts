/**
 * Structural test: every key of `Resource.metadata` a plugin reads has a way to be set. A key
 * is settable when it is one of the plugin's account settings (`accountSettings`, the account
 * page's Settings section) or when the plugin's own code writes it into a resource's metadata
 * (its discovery; a list it writes there, even empty, is also editable on the resource).
 *
 * Why: a key the classifier reads that nothing fills reads as empty, and an empty list fails
 * silently. Gmail's `sensitive_labels` stayed so from the v5 rewrite (2026-10) to 2026-12-16:
 * the classifier read it, no screen could fill it, so its permission never applied.
 *
 * Read from the source with the TypeScript parser: the keys read are the entries of an
 * exported `*_METADATA_KEYS` list and every property read on a `.metadata` (directly or
 * through a local bound to it); the keys written are the properties of an object literal the
 * plugin's code (not its `examples.ts`) gives as `metadata: { … }` or `const metadata = { … }`,
 * and the assignments `metadata.<key> = …`.
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { parsed, PLUGIN_FOLDERS, serviceIdOf, sourceFilesOf } from './plugin-sources';

/** Every node under `root`, itself included, depth first. */
function walk(root: ts.Node, visit: (node: ts.Node) => void): void {
  visit(root);
  ts.forEachChild(root, (child) => walk(child, visit));
}

const isMetadata = (node: ts.Expression): boolean =>
  (ts.isPropertyAccessExpression(node) && node.name.text === 'metadata') ||
  (ts.isIdentifier(node) && node.text === 'metadata');

/** A local bound to a resource's metadata: `const raw = resource.metadata ?? {}`. */
function metadataAlias(node: ts.Node): string | null {
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
    return null;
  }
  let init: ts.Expression = node.initializer;
  if (
    ts.isBinaryExpression(init) &&
    init.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    init = init.left;
  }
  return isMetadata(init) ? node.name.text : null;
}

function keysListed(node: ts.Node): string[] {
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return [];
  if (!node.name.text.endsWith('_METADATA_KEYS') || !node.initializer) return [];
  let init: ts.Expression = node.initializer;
  if (ts.isAsExpression(init)) init = init.expression;
  if (!ts.isArrayLiteralExpression(init)) return [];
  return init.elements.filter(ts.isStringLiteral).map((element) => element.text);
}

/** The block a local is visible in: its nearest enclosing block, or the file. */
function scopeOf(node: ts.Node): ts.Node {
  let at: ts.Node = node.parent;
  while (!ts.isBlock(at) && !ts.isSourceFile(at)) at = at.parent;
  return at;
}

/** The metadata keys a plugin folder reads, and the ones its code writes. */
function metadataKeysOf(folder: string): { read: Set<string>; written: Set<string> } {
  const read = new Set<string>();
  const written = new Set<string>();
  for (const path of sourceFilesOf(folder)) {
    const source = parsed(path);
    const readsOn = (scope: ts.Node, fromMetadata: (target: ts.Expression) => boolean): void => {
      walk(scope, (node) => {
        if (ts.isPropertyAccessExpression(node) && fromMetadata(node.expression)) {
          read.add(node.name.text);
        }
        if (
          ts.isElementAccessExpression(node) &&
          fromMetadata(node.expression) &&
          ts.isStringLiteral(node.argumentExpression)
        ) {
          read.add(node.argumentExpression.text);
        }
      });
    };
    readsOn(source, isMetadata);
    walk(source, (node) => {
      for (const key of keysListed(node)) read.add(key);
      const alias = metadataAlias(node);
      if (alias) {
        readsOn(scopeOf(node), (target) => ts.isIdentifier(target) && target.text === alias);
      }
    });
    if (path.endsWith('/examples.ts')) continue;

    /** Every property of the object literals in `value` (its spreads included). */
    const writeAll = (value: ts.Node): void => {
      walk(value, (node) => {
        if (
          (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
          (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
        ) {
          written.add(node.name.text);
        }
      });
    };
    walk(source, (node) => {
      // `metadata: { … }` in a resource, or `const metadata = { … }`.
      if (
        (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'metadata' &&
        node.initializer &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        writeAll(node.initializer);
      }
      // `metadata.account_id = …`
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        isMetadata(node.left.expression)
      ) {
        written.add(node.left.name.text);
      }
    });
  }
  return { read, written };
}

/** `<service>: <key>` for every key a plugin reads that nothing can set. */
function unsettableKeys(): string[] {
  const unsettable: string[] = [];
  for (const folder of PLUGIN_FOLDERS) {
    const id = serviceIdOf(folder);
    const plugin = REPOSITORY_PLUGINS.find((p) => p.id === id);
    if (!plugin) continue;
    const settings = new Set((plugin.accountSettings ?? []).map((setting) => setting.name));
    const { read, written } = metadataKeysOf(folder);
    for (const key of [...read].sort()) {
      if (!settings.has(key) && !written.has(key)) unsettable.push(`${id}: ${key}`);
    }
  }
  return unsettable;
}

/**
 * Parsing every plugin's sources takes about 1.5 s alone and past 5 s under coverage on a loaded
 * runner (ci.yml, job `coverage`): the convention of the structural tests that read the tree.
 */
const HEAVY_TEST_TIMEOUT_MS = 30_000;

describe('plugin metadata keys', { timeout: HEAVY_TEST_TIMEOUT_MS }, () => {
  it('every metadata key a plugin reads is an account setting or written by the plugin', () => {
    expect(unsettableKeys()).toEqual([]);
  });

  it('finds the keys a plugin reads, through an alias and a keys list', () => {
    const gmail = metadataKeysOf('gmail');
    expect(gmail.read.has('account_email')).toBe(true);
    expect(gmail.read.has('sensitive_labels')).toBe(false);
    expect(gmail.written.has('account_email')).toBe(true);
    // Outlook reads its zoning lists through `const raw = resource.metadata ?? {}`, and its
    // discovery seeds them (internal domains from the mailbox's address).
    const outlook = metadataKeysOf('outlook');
    for (const key of ['internal_domains', 'allowlist_domains', 'allowlist_addresses']) {
      expect(outlook.read.has(key)).toBe(true);
      expect(outlook.written.has(key)).toBe(true);
    }
  });
});

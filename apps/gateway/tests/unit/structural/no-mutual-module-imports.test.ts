/**
 * Structural: the modules of `src/server/` depend in one direction
 * (docs/quality/code-quality.md, rule 7). A module is the first folder under
 * `src/server/`; module A depends on module B when a file of A imports a value
 * from a file of B (a static `import`, an `export … from`, a literal `import()`;
 * a type-only import or specifier is erased at build and does not count). No two
 * modules depend on each other: the code both need moves down to the lower one,
 * or to a leaf module, or the caller passes it in.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src');
const SERVER = join(SRC, 'server');

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

function onlyTypes(clause: ts.ImportClause | undefined): boolean {
  if (clause === undefined) return false;
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return (
    clause.name === undefined &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function exportsOnlyTypes(statement: ts.ExportDeclaration): boolean {
  if (statement.isTypeOnly) return true;
  const clause = statement.exportClause;
  return (
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}

/** The module specifiers a file loads at run time. */
function runtimeImports(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const specs: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!onlyTypes(node.importClause)) specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (!exportsOnlyTypes(node)) specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

/** The first folder under `src/server/` a path lies in; `null` outside, or for a file at its root. */
function moduleOf(path: string): string | null {
  const rel = relative(SERVER, path);
  if (rel.startsWith('..')) return null;
  const parts = rel.split(sep);
  return parts.length > 1 ? parts[0]! : null;
}

function targetOf(file: string, spec: string): string | null {
  if (spec.startsWith('@/server/')) return join(SERVER, spec.slice('@/server/'.length));
  if (spec.startsWith('.')) return resolve(dirname(file), spec);
  return null;
}

/** `from → to` → the files of `from` that import a value from `to`. */
function moduleEdges(): Map<string, Map<string, Set<string>>> {
  const edges = new Map<string, Map<string, Set<string>>>();
  for (const file of sources(SERVER)) {
    const from = moduleOf(file);
    if (from === null) continue;
    for (const spec of runtimeImports(file)) {
      const target = targetOf(file, spec);
      const to = target === null ? null : moduleOf(target);
      if (to === null || to === from) continue;
      const byTarget = edges.get(from) ?? new Map<string, Set<string>>();
      const files = byTarget.get(to) ?? new Set<string>();
      files.add(relative(SRC, file));
      byTarget.set(to, files);
      edges.set(from, byTarget);
    }
  }
  return edges;
}

describe('the server modules', () => {
  const edges = moduleEdges();

  it('finds module imports to check', () => {
    expect(edges.size).toBeGreaterThan(20);
  });

  it('no two server modules import a value from each other', () => {
    const mutual: string[] = [];
    for (const [from, byTarget] of edges) {
      for (const [to, files] of byTarget) {
        if (from >= to) continue;
        const back = edges.get(to)?.get(from);
        if (back === undefined) continue;
        mutual.push(
          `${from} ↔ ${to}: ${from} → ${to} in ${[...files].sort().join(', ')}; ` +
            `${to} → ${from} in ${[...back].sort().join(', ')}`,
        );
      }
    }
    expect(mutual).toEqual([]);
  });
});

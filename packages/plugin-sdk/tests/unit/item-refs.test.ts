/**
 * The refs a slice names level by level, qualified by their parent at a level
 * `qualifiedBy` another (SDK 3.2.0; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
 * amendment 2026-12-08).
 */
import { describe, expect, test } from 'vitest';

import { parseSlice } from '@vaubaan/policy-engine';

import {
  itemRefsOfSlice,
  qualifiedItemsOnSlice,
  qualifiedRef,
  topRefOf,
} from '../../src/item-refs.ts';
import type { PathsDeclaration } from '../../src/paths.ts';

const word = { one: 'x', other: 'xs' };
const byBranch: Pick<PathsDeclaration, 'levels'> = {
  levels: [
    { entity: 'repo', word },
    { entity: 'branch', word, qualifiedBy: 'repo' },
  ],
};
const flat: Pick<PathsDeclaration, 'levels'> = {
  levels: [
    { entity: 'repo', word },
    { entity: 'branch', word },
  ],
};

describe('qualified refs', () => {
  test('a parent and an identifier joined, and the top ref read back', () => {
    expect(qualifiedRef('acme/web', 'feat/x')).toBe('acme/web:feat/x');
    expect(topRefOf('acme/web:feat/x')).toBe('acme/web');
    expect(topRefOf('prj_x')).toBe('prj_x');
  });
});

describe('qualifiedItemsOnSlice', () => {
  test('a branch of a repository is named by its qualified ref', () => {
    const slice = parseSlice('github.repo[acme/web].branch[main].W');
    expect(qualifiedItemsOnSlice(byBranch, slice)).toEqual([
      { level: 'branch', ref: 'acme/web:main', ident: 'main' },
    ]);
  });

  test('a wildcard, a list or a glob names no single item: ref null', () => {
    for (const text of [
      'github.repo[acme/web].branch[*].W',
      'github.repo[acme/web].branch[main,dev].W',
      'github.repo[*].branch[main].W',
    ]) {
      expect(qualifiedItemsOnSlice(byBranch, parseSlice(text)), text).toEqual([
        { level: 'branch', ref: null, ident: null },
      ]);
    }
  });

  test('a verb leaf the level declares names one more item under the same parent', () => {
    const proposing: Pick<PathsDeclaration, 'levels'> = {
      levels: [
        { entity: 'repo', word },
        { entity: 'branch', word, qualifiedBy: 'repo', alsoNamedBy: ['propose-to'] },
      ],
    };
    const slice = parseSlice('github.repo[acme/web].branch[feat-x].propose-to[main].W');
    expect(qualifiedItemsOnSlice(proposing, slice)).toEqual([
      { level: 'branch', ref: 'acme/web:feat-x', ident: 'feat-x' },
      { level: 'branch', ref: 'acme/web:main', ident: 'main' },
    ]);
    expect(
      qualifiedItemsOnSlice(
        proposing,
        parseSlice('github.repo[acme/web].branch[x].propose-to[*].W'),
      ),
    ).toEqual([
      { level: 'branch', ref: 'acme/web:x', ident: 'x' },
      { level: 'branch', ref: null, ident: null },
    ]);
    // Undeclared, the leaf's identifier names nothing.
    expect(qualifiedItemsOnSlice(byBranch, slice)).toEqual([
      { level: 'branch', ref: 'acme/web:feat-x', ident: 'feat-x' },
    ]);
  });

  test('a level reached as a whole, or a plugin with no qualified level, names nothing', () => {
    expect(qualifiedItemsOnSlice(byBranch, parseSlice('github.repo[acme/web].branch.R'))).toEqual(
      [],
    );
    expect(qualifiedItemsOnSlice(flat, parseSlice('github.repo[acme/web].branch[main].W'))).toEqual(
      [],
    );
    expect(qualifiedItemsOnSlice(undefined, parseSlice('github.repo[acme/web].W'))).toEqual([]);
  });
});

describe('itemRefsOfSlice', () => {
  test('every identifier and list value, then each qualified ref', () => {
    expect(itemRefsOfSlice(byBranch, parseSlice('github.repo[acme/web].branch[main].W'))).toEqual([
      'acme/web',
      'main',
      'acme/web:main',
    ]);
    expect(itemRefsOfSlice(flat, parseSlice('github.repo[a/b,c/d].R'))).toEqual(['a/b', 'c/d']);
  });
});

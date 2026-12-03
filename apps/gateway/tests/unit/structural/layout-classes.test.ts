/**
 * Structural: the layout rules of the console's class strings (docs/quality/code-quality.md,
 * rules 8 to 10). The layout audit of 2026-12-03 traced its defects to three habits, each one
 * readable in a class string:
 *
 * - a style that reaches a child by its rank (`[&>:first-child]:size-5`): the setup kit's
 *   titles took the 20 px of a step mark once the mark became optional;
 * - free-length text held on one line (`whitespace-nowrap`, `vbn-nowrap`) without a cut: a long
 *   resource pushed the inbox list over the request beside it;
 * - a grid whose one column is implicit (`grid gap-2`): an `auto` track grows to the widest
 *   unbreakable word it holds, over the page (the gallery's dialogs on a phone).
 *
 * What a class string cannot show (a flex row whose text has no basis, a word with no break in
 * a narrow column) is the browser spec's to catch: `tests/e2e/layout-long-data.spec.ts`.
 *
 * The scan reads every string literal of `apps/gateway/src` as a class string: a literal that
 * is not one holds no Tailwind token and passes.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

/** The console's source files that can hold class strings. */
function sourceFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z', 'apps/gateway/src'], {
    cwd: REPO,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file));
}

/** The string literals of a file, each on one line (a class string never spans lines). */
function classStrings(text: string): string[] {
  return [...text.matchAll(/(['"`])((?:(?!\1)[^\n\\]|\\.)*)\1/g)].map(([, , value = '']) => value);
}

/** `max-sm:[&_td:last-child]:border-b-0` → `['max-sm', '[&_td:last-child]', 'border-b-0']`. */
function segmentsOf(token: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of token) {
    if (char === '[' || char === '(') depth += 1;
    if (char === ']' || char === ')') depth -= 1;
    if (char === ':' && depth === 0) {
      segments.push(current);
      current = '';
    } else current += char;
  }
  segments.push(current);
  return segments;
}

const RANK = /:(?:first|last|only)-(?:child|of-type)|:nth-/;
/** An arbitrary variant that selects another element than the one it is on. */
const REACHES = /[_>+~]/;
/** What a rank may still set on an element it reaches: the space around it, its edge. */
const EDGE = /^-?(?:[mp][trblxyse]?-|border|rounded|\[(?:margin|padding|border))/;

/** The utilities of a token that size or lay out an element reached by its rank. */
function rankOffence(token: string): boolean {
  const segments = segmentsOf(token);
  const utility = (segments.at(-1) ?? '').replace(/^!|!$/g, '');
  return segments
    .slice(0, -1)
    .some(
      (variant) =>
        variant.startsWith('[') &&
        variant.includes('&') &&
        REACHES.test(variant) &&
        RANK.test(variant) &&
        !EDGE.test(utility),
    );
}

const NOWRAP = /^(?:whitespace-nowrap|\[white-space:nowrap\])$/;
const CUT = /^(?:truncate|text-ellipsis|\[text-overflow:ellipsis\]|overflow-hidden|sr-only)$/;
const utilityOf = (token: string): string => segmentsOf(token).at(-1) ?? '';

/** A class string that holds its text on one line and cuts nothing. */
function nowrapWithoutCut(value: string): boolean {
  const utilities = value.split(/\s+/).map(utilityOf);
  return utilities.some((u) => NOWRAP.test(u)) && !utilities.some((u) => CUT.test(u));
}

const NAMED_TRACKS =
  /^(?:grid-cols-|grid-rows-|grid-flow-|\[grid-template|\[grid-auto|place-items|\[place-items)/;

/** A class string that makes a grid and names none of its tracks. */
function implicitGrid(value: string): boolean {
  const tokens = value.split(/\s+/);
  return tokens.includes('grid') && !tokens.some((token) => NAMED_TRACKS.test(utilityOf(token)));
}

/**
 * The class strings that hold a fixed label on one line, without a cut, on 2026-12-03: the
 * label is the interface's own words (a button, a tab, a badge, a column head) or a figure,
 * never a name, an identifier or a text someone else wrote. The count of a file may only go
 * down: a new `nowrap` on a fixed label is written with its reason here, never on data.
 */
const NOWRAP_FIXED_LABELS: Readonly<Record<string, readonly [number, string]>> = {
  'apps/gateway/src/app/(app)/activity/activity.styles.ts': [1, 'the "details" link'],
  'apps/gateway/src/app/(app)/missions/cards/cards.styles.ts': [
    2,
    'trust level and figures of a card row',
  ],
  'apps/gateway/src/components/accounts/TokenGuide.styles.ts': [
    1,
    'the access words of a token guide',
  ],
  'apps/gateway/src/components/accounts/account.styles.ts': [1, 'a figure of an account row'],
  'apps/gateway/src/components/shell/shell.styles.ts': [
    3,
    'the path list (each step cuts its own text), the person menu buttons, the sub-entries of the side bar',
  ],
  'apps/gateway/src/components/ui/Allow.tsx': [1, 'the terms Can, Asks first, Cannot'],
  'apps/gateway/src/components/ui/Answer.tsx': [1, 'the age of an answer'],
  'apps/gateway/src/components/ui/Avatar.tsx': [1, 'a masked key, of fixed length'],
  'apps/gateway/src/components/ui/Badge.tsx': [2, 'badges and tags'],
  'apps/gateway/src/components/ui/Button.tsx': [1, 'button labels'],
  'apps/gateway/src/components/ui/Choice.tsx': [1, 'the label of a choice'],
  'apps/gateway/src/components/ui/CopyButton.tsx': [1, 'Copy / Copied'],
  'apps/gateway/src/components/ui/Filter.tsx': [2, 'filter chips'],
  'apps/gateway/src/components/ui/Form.tsx': [1, 'the heading of a form step'],
  'apps/gateway/src/components/ui/Marks.tsx': [4, 'environment, state and gate marks'],
  'apps/gateway/src/components/ui/Menu.tsx': [1, 'menu items'],
  'apps/gateway/src/components/ui/Meter.tsx': [1, 'the figures of a meter'],
  'apps/gateway/src/components/ui/Page.tsx': [1, 'the title of a section'],
  'apps/gateway/src/components/ui/Permission.tsx': [3, 'column heads, a number, a gate'],
  'apps/gateway/src/components/ui/Request.tsx': [1, 'the time of a feed event'],
  'apps/gateway/src/components/ui/Running.tsx': [1, 'the figures of a running mission'],
  'apps/gateway/src/components/ui/States.tsx': [1, 'the name of a state in a diagram'],
  'apps/gateway/src/components/ui/SubNav.tsx': [1, 'sub-navigation entries'],
  'apps/gateway/src/components/ui/Table.tsx': [
    3,
    'column heads, a column its caller declares `nowrap` (a time, a figure), the actions cell',
  ],
  'apps/gateway/src/components/ui/Tabs.tsx': [1, 'tab labels'],
};

describe('layout classes', () => {
  const files = sourceFiles().map((file) => ({
    file,
    strings: classStrings(readFileSync(resolve(REPO, file), 'utf8')),
  }));

  it('tells a rank that sizes a reached element from one that only sets its edge', () => {
    expect(rankOffence('[&_>_:first-child]:w-[20px]')).toBe(true);
    expect(rankOffence('[&>*>:not(:first-child):not(:last-child)]:overflow-y-auto')).toBe(true);
    expect(rankOffence('max-sm:[&_tbody:last-child_tr:last-child]:border-b-0')).toBe(false);
    expect(rankOffence('[&>section>:first-child]:mt-0')).toBe(false);
    expect(rankOffence('[&:first-of-type]:[border-left:0]')).toBe(false);
    expect(rankOffence('[&>[data-slot=card]]:flex')).toBe(false);
  });

  it('no arbitrary variant sizes or lays out an element it reaches by its rank', () => {
    const offences = files.flatMap(({ file, strings }) =>
      strings.flatMap((value) =>
        value
          .split(/\s+/)
          .filter(rankOffence)
          .map((token) => `${file}: ${token}`),
      ),
    );
    expect(
      offences,
      'name the element (a class on it, a data-slot), not its rank: code-quality rule 8',
    ).toEqual([]);
  });

  it('tells a nowrap that cuts from one that does not', () => {
    expect(nowrapWithoutCut('vbn-x whitespace-nowrap')).toBe(true);
    expect(nowrapWithoutCut('max-sm:[&_th]:whitespace-nowrap')).toBe(true);
    expect(nowrapWithoutCut('overflow-hidden [text-overflow:ellipsis] whitespace-nowrap')).toBe(
      false,
    );
    expect(nowrapWithoutCut('truncate')).toBe(false);
  });

  it('free-length text is never held on one line without a cut; fixed labels are listed and only shrink', () => {
    const counts = new Map<string, number>();
    for (const { file, strings } of files) {
      const n = strings.filter(nowrapWithoutCut).length;
      if (n > 0) counts.set(file, n);
    }
    const drift = [
      ...[...counts]
        .filter(([file, n]) => n > (NOWRAP_FIXED_LABELS[file]?.[0] ?? 0))
        .map(
          ([file, n]) =>
            `${file}: ${n} nowrap without a cut, over its ${NOWRAP_FIXED_LABELS[file]?.[0] ?? 0}`,
        ),
      ...Object.entries(NOWRAP_FIXED_LABELS)
        .filter(([file, [n]]) => (counts.get(file) ?? 0) < n)
        .map(([file]) => `${file}: ${counts.get(file) ?? 0} now, lower its entry`),
    ];
    expect(drift, 'wrap it, or cut it with an ellipsis: code-quality rule 9').toEqual([]);
  });

  it('tells a grid that names its tracks from one that does not', () => {
    expect(implicitGrid('vb-design-pile grid gap-4')).toBe(true);
    expect(implicitGrid('grid grid-cols-[minmax(0,1fr)] gap-4')).toBe(false);
    expect(implicitGrid('m-0 grid max-[720px]:grid-cols-1')).toBe(false);
    expect(implicitGrid('inline-grid size-5 place-items-center')).toBe(false);
    expect(implicitGrid('grid [place-items:center] size-5')).toBe(false);
  });

  it('a grid names its columns: a stack of one is minmax(0,1fr), never an implicit auto track', () => {
    const offences = files.flatMap(({ file, strings }) =>
      strings.filter(implicitGrid).map((value) => `${file}: ${value}`),
    );
    expect(offences, 'add grid-cols-[minmax(0,1fr)]: code-quality rule 10').toEqual([]);
  });
});

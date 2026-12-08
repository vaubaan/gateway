/**
 * The pattern of a user label and the labels an identifier carries (spec §0 Label; risk
 * model §4.4): one rule, read by the gateway's screens and by a classifier.
 */
import { describe, expect, it } from 'vitest';

import {
  labelsOfIdentifier,
  matchesLabelPattern,
  NOT_LABELLED,
  patternGlobs,
  type IdentifierLabel,
} from './label-pattern.ts';

const LABELS: readonly IdentifierLabel[] = [
  { name: 'internal', level: 'correspondent', pattern: '*@myorg.com', identifiers: [] },
  {
    name: 'partners',
    level: 'correspondent',
    pattern: '*@vendor.com, *@vendor.fr',
    identifiers: ['CEO@partner.example'],
  },
  { name: 'customer', level: 'project', pattern: '*', identifiers: [] },
];

describe('a label pattern', () => {
  it('is one glob or several separated by commas, empty ones dropped', () => {
    expect(patternGlobs(' *@acme.com, ,*@acme.fr ')).toEqual(['*@acme.com', '*@acme.fr']);
  });

  it('matches when one glob matches, case aside, * standing for any run (none included)', () => {
    expect(matchesLabelPattern('*@acme.com, *@acme.fr', 'Bob@ACME.fr')).toBe(true);
    expect(matchesLabelPattern('main, release-*', 'release-')).toBe(true);
    expect(matchesLabelPattern('*@acme.com', 'bob@acme.com.evil.example')).toBe(false);
    expect(matchesLabelPattern('', 'anything')).toBe(false);
  });
});

describe('the labels of an identifier', () => {
  it('reads every label of the level given to it, by pattern or by hand, in order', () => {
    expect(labelsOfIdentifier(LABELS, 'correspondent', 'ann@myorg.com')).toEqual(['internal']);
    expect(labelsOfIdentifier(LABELS, 'correspondent', 'ceo@partner.example')).toEqual([
      'partners',
    ]);
    expect(labelsOfIdentifier(LABELS, 'correspondent', 'x@vendor.fr')).toEqual(['partners']);
  });

  it('is "not labelled" when no label of the level is given to it', () => {
    expect(labelsOfIdentifier(LABELS, 'correspondent', 'stranger@example.org')).toEqual([
      NOT_LABELLED,
    ]);
    // A label of another level never stands in.
    expect(labelsOfIdentifier(LABELS, 'correspondent', 'web')).toEqual([NOT_LABELLED]);
  });

  it('gives several labels when several are given to it', () => {
    const both: IdentifierLabel[] = [
      ...LABELS,
      { name: 'board', level: 'correspondent', pattern: null, identifiers: ['ann@myorg.com'] },
    ];
    expect(labelsOfIdentifier(both, 'correspondent', 'ann@myorg.com')).toEqual([
      'internal',
      'board',
    ]);
  });
});

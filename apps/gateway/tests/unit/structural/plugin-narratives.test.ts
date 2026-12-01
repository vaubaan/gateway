/**
 * Structural test (spec gateway-risk-model §4.6): every macro-action of every
 * catalog the image ships carries a `narrative` — two to four sentences in the
 * connector's words, at most 600 characters, shown on the plugin's public page
 * (ADR plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`), not
 * from a list kept here. The loader already refuses a narrative that is not a
 * string of at most 600 characters; this holds the shipped catalogs to
 * *having* one.
 */
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

/** A sentence ends with one of these, then a space or the end of the text. */
const SENTENCE_END = /[.!?](?=\s|$)/g;

/** What is wrong with a narrative, or `null`: a string of two to four sentences, at most 600 characters. */
function narrativeProblem(narrative: unknown): string | null {
  if (typeof narrative !== 'string') return 'no narrative';
  if (narrative.length > 600) return `${narrative.length} characters, more than 600`;
  const sentences = narrative.match(SENTENCE_END)?.length ?? 0;
  if (sentences < 2 || sentences > 4) return `${sentences} sentences, not two to four`;
  return null;
}

describe('every macro-action of a shipped catalog has a narrative', () => {
  it('of two to four sentences, at most 600 characters', () => {
    const actions = REPOSITORY_PLUGINS.flatMap((plugin) =>
      (plugin.catalog.macro_actions ?? []).map((action) => [plugin.id, action] as const),
    );
    expect(actions.length, 'the shipped catalogs have no macro-action').toBeGreaterThan(0);
    const offenders = actions.flatMap(([id, action]) => {
      const problem = narrativeProblem(action.narrative);
      return problem ? [`${id}: ${action.id}: ${problem}`] : [];
    });
    expect(offenders, 'macro-actions without a fitting narrative').toEqual([]);
  });
});

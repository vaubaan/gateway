/**
 * A catalog projected on one account's labels at a level that qualifies risks (risk
 * model §4.4; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
 * "Gmail's correspondents qualify its permissions").
 */
import { describe, expect, it } from 'vitest';
import type { RiskCatalog, RiskEntry } from '@vaubaan/shared';

import { isAcceptableInEnv, isEnvScopedEntry } from '../../src/qualify.ts';
import {
  hasQualifiedEntries,
  NOT_LABELLED_WORDS,
  perLabelMacroActionId,
  withQualifierLabels,
} from '../../src/qualifier-labels.ts';

const VECTOR = {
  reversibility: 'reversible',
  blast_radius: 'single',
  target: 'data',
  cost: 'free',
  visibility: 'team',
} as const;

function entry(id: string, extra: Partial<RiskEntry> = {}): RiskEntry {
  return {
    id,
    label: id,
    reason: 'test',
    matches: `mail.mailbox.*.${id}.W`,
    vector: VECTOR,
    ...extra,
  } as RiskEntry;
}

const CATALOG = {
  service: 'mail',
  catalog_version: 1,
  risks: [entry('mail.read-mailbox'), entry('mail.draft-to', { qualified_by: 'correspondent' })],
  macro_actions: [
    {
      id: 'search',
      label: 'Search',
      entries: [{ risk_id: 'mail.read-mailbox', quota: 10 }],
    },
    {
      id: 'draft',
      label: 'Draft',
      per_label: 'Draft to {label}',
      entries: [
        { risk_id: 'mail.read-mailbox', quota: 10 },
        { risk_id: 'mail.draft-to', quota: 5 },
      ],
    },
  ],
} as unknown as RiskCatalog;

describe('an entry qualified by the labels of a level', () => {
  it('is label-scoped, and accepted in any label the host resolves while no account is read', () => {
    const draft = CATALOG.risks[1]!;
    expect(isEnvScopedEntry(draft)).toBe(true);
    expect(isAcceptableInEnv(draft, 'partners')).toBe(true);
    expect(isAcceptableInEnv(draft, null)).toBe(false);
  });
});

describe('the catalog of one account', () => {
  const projected = withQualifierLabels(CATALOG, (level) =>
    level === 'correspondent' ? ['internal', 'partners'] : [],
  );

  it('lists each label of the account, then "not labelled", in the qualified entry', () => {
    expect(hasQualifiedEntries(CATALOG)).toBe(true);
    expect(projected.risks[1]!.acceptable_in_envs).toEqual(['internal', 'partners', 'unlabelled']);
    expect(isAcceptableInEnv(projected.risks[1], 'customers')).toBe(false);
    expect(projected.risks[0]).toBe(CATALOG.risks[0]);
  });

  it('offers a macro-action once per label, its unqualified entries under its own name', () => {
    const actions = projected.macro_actions ?? [];
    expect(actions.map((a) => [a.id, a.label, a.qualifier ?? null])).toEqual([
      ['search', 'Search', null],
      ['draft', 'Draft', null],
      [perLabelMacroActionId('draft', 'internal'), 'Draft to internal', 'internal'],
      ['draft[partners]', 'Draft to partners', 'partners'],
      ['draft[unlabelled]', `Draft to ${NOT_LABELLED_WORDS}`, 'unlabelled'],
    ]);
    expect(actions[1]!.entries.map((e) => e.risk_id)).toEqual(['mail.read-mailbox']);
    expect(actions[3]!.entries.map((e) => e.risk_id)).toEqual(['mail.draft-to']);
    expect(actions.every((a) => !('per_label' in a))).toBe(true);
  });

  it('leaves a catalog without a qualified entry as it is', () => {
    const plain = { ...CATALOG, risks: [CATALOG.risks[0]!], macro_actions: [] } as RiskCatalog;
    expect(withQualifierLabels(plain, () => ['x'])).toBe(plain);
  });

  it('never repeats "not labelled" given as a label name', () => {
    const odd = withQualifierLabels(CATALOG, () => ['unlabelled', 'internal']);
    expect(odd.risks[1]!.acceptable_in_envs).toEqual(['internal', 'unlabelled']);
  });
});

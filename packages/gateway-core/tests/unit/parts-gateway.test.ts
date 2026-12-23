/**
 * Unit tests for the decision on parts (risk model §8): a stub plugin splits a call into the
 * parts each test gives, judged against holdings whose rights are action ids.
 */
import { describe, expect, test } from 'vitest';
import type { Part, PartsOutcome, ResourceType, ServicePlugin } from '@vaubaan/plugin-sdk';

import {
  NO_PART_REASON,
  SPLIT_FAILED_REASON,
  evaluatePartsForHoldings,
  splitCall,
  splitsIntoParts,
  unlistedCreationReason,
  type PartHolding,
  type PartsSplitter,
} from '../../src/parts-gateway.ts';
import { NOT_REACHED } from '../../src/errors.ts';

const TYPES: readonly ResourceType[] = [
  { id: 'account', word: 'account', nameWord: 'login' },
  { id: 'repository', word: 'repository', nameWord: 'name', parent: 'account' },
  { id: 'branch', word: 'branch', nameWord: 'name', parent: 'repository' },
] as unknown as readonly ResourceType[];

const plugin = (outcome: PartsOutcome | (() => never)): PartsSplitter => ({
  resourceTypes: TYPES,
  parts: () => (typeof outcome === 'function' ? outcome() : outcome),
});

const part = (type: string, resource: string, action: string): Part => ({ type, resource, action });

const ROOT: PartHolding = {
  id: 'h-root',
  position: 1,
  refs: [],
  root: true,
  accepted_risks: ['github.repository-create'],
};
const WHOLE: PartHolding = {
  id: 'h-whole',
  position: 2,
  label: 'whole',
  refs: ['acme/shop'],
  accepted_risks: ['github.repository-read'],
};
const PROTECTED: PartHolding = {
  id: 'h-protected',
  position: 3,
  label: 'protected',
  refs: ['acme/shop:main'],
  accepted_risks: ['github.branch-read'],
  reaches_part: (p) => p.resource.endsWith(':release'),
};

const judge = (
  parts: readonly Part[],
  holdings: readonly PartHolding[] = [ROOT, WHOLE, PROTECTED],
) => evaluatePartsForHoldings({ outcome: { parts }, holdings, resourceTypes: TYPES });

describe('splitCall', () => {
  test('a split into no part is declined, never sent to a catch-all action', () => {
    expect(splitCall(plugin({ parts: [] }), 't', {}, [])).toEqual({ declined: NO_PART_REASON });
  });

  test("the plugin's own refusal is kept with its reason", () => {
    expect(splitCall(plugin({ declined: 'unknown tool' }), 't', {}, [])).toEqual({
      declined: 'unknown tool',
    });
  });

  test('a split that throws is a refusal, never trusted', () => {
    const boom = new Error('boom');
    const outcome = splitCall(
      plugin(() => {
        throw boom;
      }),
      't',
      {},
      [],
    );
    // The agent reads a fixed reason; the exception's text is for the record only, what was
    // thrown for the operator's log.
    expect(outcome).toEqual({
      declined: SPLIT_FAILED_REASON,
      failed: 'the plugin failed to split the call: boom',
      thrown: boom,
    });
  });

  test('a creation from a tool not in creatingTools is declined: a gap of the plugin', () => {
    const creating: PartsOutcome = {
      parts: [part('repository', 'acme/shop', 'github.branch-create')],
      creates: { type: 'branch', parent: 'acme/shop', name: 'feat/x' },
    };
    expect(splitCall(plugin(creating), 'acme__branch', {}, [])).toEqual({
      declined: unlistedCreationReason('acme__branch'),
    });
    const listed = { ...plugin(creating), creatingTools: ['acme__branch'] };
    expect(splitCall(listed, 'acme__branch', {}, [])).toMatchObject({ creates: creating.creates });
  });

  test('only a plugin with parts and its tree decides on parts', () => {
    expect(splitsIntoParts({ resourceTypes: TYPES, parts: () => ({ parts: [] }) })).toBe(true);
    // A value read at run time without either: the types require both, the guard still checks.
    expect(splitsIntoParts({} as Pick<ServicePlugin, 'parts' | 'resourceTypes'>)).toBe(false);
  });
});

describe('evaluatePartsForHoldings', () => {
  test('a declined split is call-declined with its reason', () => {
    expect(
      evaluatePartsForHoldings({
        outcome: { declined: 'no such tool' },
        holdings: [ROOT],
        resourceTypes: TYPES,
      }),
    ).toEqual({ kind: 'parts-declined', reason: 'no such tool', audited: 'no such tool' });
    expect(judge([])).toEqual({
      kind: 'parts-declined',
      reason: NO_PART_REASON,
      audited: NO_PART_REASON,
    });
    // A split that threw: the agent reads the fixed reason, the record the exception's text.
    expect(
      evaluatePartsForHoldings({
        outcome: {
          declined: SPLIT_FAILED_REASON,
          failed: 'the plugin failed to split the call: x',
        },
        holdings: [ROOT],
        resourceTypes: TYPES,
      }),
    ).toEqual({
      kind: 'parts-declined',
      reason: SPLIT_FAILED_REASON,
      audited: 'the plugin failed to split the call: x',
    });
  });

  test('every part granted in its label: allowed, each holding charged for its own actions', () => {
    const verdict = judge([
      part('repository', 'acme/shop', 'github.repository-read'),
      part('branch', 'acme/shop:main', 'github.branch-read'),
    ]);
    expect(verdict).toMatchObject({
      kind: 'allow',
      risks_touched: ['github.repository-read', 'github.branch-read'],
      holding_ids: ['h-whole', 'h-protected'],
      holding_risks: {
        'h-whole': ['github.repository-read'],
        'h-protected': ['github.branch-read'],
      },
    });
  });

  test('two parts on one label and action count once', () => {
    const verdict = judge([
      part('branch', 'acme/shop:main', 'github.branch-read'),
      part('branch', 'acme/shop:main', 'github.branch-read'),
    ]);
    expect(verdict).toMatchObject({
      kind: 'allow',
      holding_risks: { 'h-protected': ['github.branch-read'] },
    });
  });

  test('a part on the root goes to root; the mission without root is label-not-in-mission', () => {
    expect(judge([part('account', 'account', 'github.repository-create')])).toMatchObject({
      kind: 'allow',
      holding_ids: ['h-root'],
    });
    expect(
      judge([part('account', 'account', 'github.repository-create')], [WHOLE, PROTECTED]),
    ).toMatchObject({ kind: 'deny', code: 'label-not-in-mission', missing_root: true });
  });

  test('a resource no held label reaches is label-not-in-mission, its hint naming neither ref nor type', () => {
    expect(judge([part('branch', 'acme/shop:dev', 'github.branch-read')])).toMatchObject({
      kind: 'deny',
      code: 'label-not-in-mission',
      hint: NOT_REACHED,
    });
  });

  test('a value no resource of the account carries is answered as a resource outside the mission (P852)', () => {
    const unknown = evaluatePartsForHoldings({
      outcome: {
        declined: "'acme/ghost' is not a known branch",
        unknown: { type: 'branch', ref: 'acme/ghost' },
      },
      holdings: [ROOT],
      resourceTypes: TYPES,
    });
    const outside = judge([part('branch', 'acme/shop:dev', 'github.branch-read')]);
    expect(unknown).toMatchObject({
      kind: 'deny',
      code: 'label-not-in-mission',
      hint: NOT_REACHED,
    });
    expect(unknown.kind === 'deny' && outside.kind === 'deny' && unknown.hint).toBe(
      outside.kind === 'deny' && outside.hint,
    );
  });

  test('a resource the account does not list yet lands where the rules place it', () => {
    expect(judge([part('branch', 'acme/shop:release', 'github.branch-read')])).toMatchObject({
      kind: 'allow',
      holding_ids: ['h-protected'],
    });
  });

  test("an action out of its label's rights is action-not-granted, listing each missing one", () => {
    const verdict = judge([
      part('repository', 'acme/shop', 'github.repository-read'),
      part('branch', 'acme/shop:main', 'github.branch-write'),
    ]);
    expect(verdict).toMatchObject({
      kind: 'deny',
      code: 'action-not-granted',
      missing_risks: ['github.branch-write'],
      holding_ids: ['h-whole', 'h-protected'],
    });
    expect(verdict.kind === 'deny' && verdict.hint).toBe(
      `this mission does not accept [github.branch-write] (github.branch-write in the label "protected"). ` +
        `Parts: github.repository-read on acme/shop ; github.branch-write on acme/shop:main. ` +
        `Restrict the operation, or ask a user of the account to grant the action to the label.`,
    );
    expect(verdict).toMatchObject({
      parts: [
        {
          resource: 'acme/shop',
          type: 'repository',
          action: 'github.repository-read',
          label: 'whole',
        },
        {
          resource: 'acme/shop:main',
          type: 'branch',
          action: 'github.branch-write',
          label: 'protected',
        },
      ],
    });
  });
});

describe('a creation outside the mission (risk model §4.7)', () => {
  const UNDER: readonly ResourceType[] = TYPES.map((t) =>
    t.id === 'branch' ? { ...t, refUnderParent: true } : t,
  );
  const CREATOR: PartHolding = { ...WHOLE, accepted_risks: ['github.branch-create'] };
  const FEATURES: PartHolding = {
    id: 'h-features',
    position: 4,
    label: 'features',
    refs: [],
    accepted_risks: [],
    reaches_part: (p) => p.type === 'branch' && p.fields?.['name']?.startsWith('feat/') === true,
  };
  const creating = (name: string): PartsOutcome => ({
    parts: [part('repository', 'acme/shop', 'github.branch-create')],
    creates: { type: 'branch', parent: 'acme/shop', name },
  });
  const decide = (name: string, extra: { confirmCreate?: boolean } = {}) =>
    evaluatePartsForHoldings({
      outcome: creating(name),
      holdings: [CREATOR, FEATURES],
      resourceTypes: UNDER,
      placeOnAccount: (p) => {
        const name = p.fields?.['name'] ?? '';
        if (name.startsWith('locked')) return undefined;
        return name.startsWith('hotfix') ? 'prod' : null;
      },
      ...extra,
    });

  test('a name a held label reaches is created at once', () => {
    expect(decide('feat/new')).toMatchObject({ kind: 'allow' });
  });

  test('a name no held label reaches is warned first, with the label the rules give it', () => {
    const unsorted = decide('foo');
    expect(unsorted).toMatchObject({
      kind: 'creation-outside-mission',
      refusal: {
        code: 'creation-outside-mission',
        created: { type: 'branch', type_word: 'branch', parent: 'acme/shop', name: 'foo' },
        label: null,
      },
    });
    expect(decide('hotfix-1')).toMatchObject({ refusal: { label: 'prod' } });
  });

  test('a name the rules cannot place without a fact discovery reads is not warned', () => {
    expect(decide('locked-1')).toMatchObject({ kind: 'allow' });
  });

  test('confirmed, it is decided as any call: the flag adds no right', () => {
    expect(decide('foo', { confirmCreate: true })).toMatchObject({ kind: 'allow' });
    const without = evaluatePartsForHoldings({
      outcome: creating('foo'),
      holdings: [WHOLE, FEATURES],
      resourceTypes: UNDER,
      confirmCreate: true,
    });
    expect(without).toMatchObject({ kind: 'deny', code: 'action-not-granted' });
  });
});

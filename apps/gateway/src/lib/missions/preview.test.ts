import { describe, expect, it } from 'vitest';

import type {
  DraftAccount,
  IssuanceAccount,
  MissionDraft,
  PreviewIssueCode,
  ResolvedDraftAccount,
} from './model';
import {
  budgetProblem,
  serviceLabelNotices,
  normalizeDraft,
  previewAccount,
  previewDraft,
  uncoveredOf,
} from './preview';
import {
  ACME_HIDDEN,
  ACME_RESOURCES,
  ACME_STALE,
  acmeAccount,
} from '../../../tests/support/missions/testing';
import { UNLABELLED } from '../labels/labels';

/** The explicit ids of the first set of a resolved line. */
function idsOf(line: ResolvedDraftAccount | undefined): readonly string[] | undefined {
  return line?.holdings[0]?.resources.resource_ids;
}

const NOW = new Date('2026-10-13T09:00:00.000Z');
const BUDGET = { quota: 10, rate_limit: { max: 5, window_seconds: 60 } } as const;
/**
 * One environment of the Acme account: a test about something else than environments
 * selects it, so that its draft is one holding (a set holds one environment).
 */
const STAGING = { scope: 'selected', resource_ids: ['res-app-staging'] } as const;
const PROD = { scope: 'selected', resource_ids: ['res-app-prod'] } as const;

function draftOf(
  accounts: readonly DraftAccount[],
  overrides: Partial<MissionDraft> = {},
): MissionDraft {
  return {
    name: 'Ship the billing page',
    accounts,
    period: { kind: 'recurring', length_seconds: 86_400 },
    expires_at: null,
    ...overrides,
  };
}

function preview(
  accounts: readonly DraftAccount[],
  context: readonly IssuanceAccount[] = [acmeAccount()],
  overrides: Partial<MissionDraft> = {},
) {
  return previewDraft({ accounts: context, now: NOW }, draftOf(accounts, overrides));
}

function codes(p: { issues: readonly { code: PreviewIssueCode }[] }): PreviewIssueCode[] {
  return p.issues.map((i) => i.code);
}

describe('previewDraft — authority (monotonicity)', () => {
  it('passes a draft whose accepted risks are inside the authority', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        resources: STAGING,
        policy: [{ risk_id: 'acme.read', ...BUDGET }],
      },
    ]);
    expect(p.ok).toBe(true);
    expect(p.policy).toEqual([{ risk_id: 'acme.read', ...BUDGET, gate: 'auto' }]);
  });

  it('refuses accepted ⊄ authority with the explicit uncovered list', () => {
    const restricted = acmeAccount({ authority: ['acme.read', 'acme[staging].write'] });
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          resources: PROD,
          policy: [
            { risk_id: 'acme.read', ...BUDGET },
            { risk_id: 'acme.admin', ...BUDGET },
            { risk_id: 'acme[prod].write', ...BUDGET },
          ],
        },
      ],
      [restricted],
    );
    expect(p.ok).toBe(false);
    expect(codes(p)).toEqual(['exceeds-authority']);
    expect(p.issues[0]?.risk_ids).toEqual(['acme.admin', 'acme[prod].write']);
    expect(uncoveredOf(p)).toEqual(['acme.admin', 'acme[prod].write']);
    // What is covered still shows as passing, so the creator sees both halves.
    expect(p.accounts[0]?.passes.map((e) => e.risk_id)).toEqual(['acme.read']);
  });

  it('refuses a wildcard, a sentinel and an id of another catalog as unknown risks', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        policy: [
          { risk_id: 'acme.*', ...BUDGET },
          { risk_id: '*', ...BUDGET },
          { risk_id: 'github.code-read', ...BUDGET },
          { risk_id: 'acme[dev].write', ...BUDGET },
        ],
      },
    ]);
    expect(codes(p)).toContain('unknown-risk');
    expect(p.accounts[0]?.unknown).toEqual(['acme.*', '*', 'github.code-read', 'acme[dev].write']);
    expect(p.policy).toEqual([]);
  });

  it('answers the same for an account that does not exist and one the creator holds nothing on', () => {
    const p = preview([{ account_id: 'conn-of-someone-else', trust_levels: { read: 'careful' } }]);
    expect(codes(p)).toEqual(['account-unknown']);
    expect(p.accounts).toEqual([]);
  });

  it('refuses an account that is not active', () => {
    const p = preview(
      [{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }],
      [acmeAccount({ status: 'expired' })],
    );
    expect(codes(p)).toEqual(['account-unavailable']);
  });
});

describe('previewDraft — partition per account', () => {
  const beta = acmeAccount({
    id: 'conn-beta',
    service: 'beta',
    service_label: 'Beta',
    display_name: 'Beta main',
    resources: [],
    risks: [
      {
        risk_id: 'beta.read',
        base_id: 'beta.read',
        env: null,
        label: 'Read beta',
        reason: 'r',
        vector: {
          reversibility: 'reversible',
          blast: 'single',
          data: 'data',
          cost: 'free',
          visibility: 'internal',
        },
        kind: 'read',
        row: 1,
        row_reason: null,
        fallback: false,
        deprecated: false,
        rate_ceiling_per_minute: null,
      },
    ],
    authority: [],
  });

  it('checks each partition against the authority on its own account', () => {
    const p = preview(
      [
        { account_id: 'conn-acme', policy: [{ risk_id: 'acme.read', ...BUDGET }] },
        { account_id: 'conn-beta', policy: [{ risk_id: 'beta.read', ...BUDGET }] },
      ],
      [acmeAccount(), beta],
    );
    expect(codes(p)).toEqual(['exceeds-authority']);
    expect(p.issues[0]).toMatchObject({ account_id: 'conn-beta', risk_ids: ['beta.read'] });
    expect(p.accounts[0]?.exceeds).toEqual([]);
    expect(p.accounts[1]?.exceeds).toEqual(['beta.read']);
  });

  it('refuses a risk filed under the wrong account', () => {
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          resources: STAGING,
          policy: [
            { risk_id: 'acme.read', ...BUDGET },
            { risk_id: 'beta.read', ...BUDGET },
          ],
        },
      ],
      [acmeAccount(), { ...beta, authority: ['beta.read'] }],
    );
    expect(codes(p)).toEqual(['unknown-risk']);
    expect(p.issues[0]?.risk_ids).toEqual(['beta.read']);
  });

  it('yields one flat policy out of the partitions', () => {
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          resources: STAGING,
          policy: [{ risk_id: 'acme.read', ...BUDGET }],
        },
        { account_id: 'conn-beta', policy: [{ risk_id: 'beta.read', ...BUDGET }] },
      ],
      [acmeAccount(), { ...beta, authority: ['beta.read'] }],
    );
    expect(p.ok).toBe(true);
    expect(p.policy.map((e) => e.risk_id)).toEqual(['acme.read', 'beta.read']);
    expect(p.resolved.map((c) => c.account_id)).toEqual(['conn-acme', 'conn-beta']);
  });

  it('refuses the same account twice, and takes two accounts of one service', () => {
    const second = acmeAccount({ id: 'conn-acme-2', display_name: 'Acme second' });
    const twice = preview([
      { account_id: 'conn-acme', trust_levels: { read: 'careful' } },
      { account_id: 'conn-acme', trust_levels: { read: 'careful' } },
    ]);
    expect(codes(twice)).toEqual(['duplicate-account']);
    const sameService = preview(
      [
        { account_id: 'conn-acme', trust_levels: { read: 'careful' } },
        { account_id: 'conn-acme-2', trust_levels: { read: 'careful' } },
      ],
      [acmeAccount(), second],
    );
    // A call runs with the account holding the resource it names (spec §3.1).
    expect(sameService.issues).toEqual([]);
    expect(sameService.resolved.map((c) => c.account_id)).toEqual(['conn-acme', 'conn-acme-2']);
  });

  it('resolves an account named by service, and refuses an ambiguous one', () => {
    const byService = preview([{ service: 'acme', trust_levels: { read: 'careful' } }]);
    expect(byService.ok).toBe(true);
    expect(byService.resolved[0]?.account_id).toBe('conn-acme');
    const ambiguous = preview(
      [{ service: 'acme', trust_levels: { read: 'careful' } }],
      [acmeAccount(), acmeAccount({ id: 'conn-acme-2' })],
    );
    expect(codes(ambiguous)).toEqual(['account-ambiguous']);
    expect(codes(preview([{ service: 'nope', trust_levels: { read: 'careful' } }]))).toEqual([
      'account-unknown',
    ]);
    expect(codes(preview([{ trust_levels: { read: 'careful' } }]))).toEqual(['account-unknown']);
  });
});

describe('previewDraft — resource selection', () => {
  it('resolves "all" to the explicit list known now, one holding per label, items without one in the first', () => {
    const p = preview([{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }]);
    expect(
      p.resolved[0]?.holdings.map((set) => [set.resources.resource_ids, set.trust_levels]),
    ).toEqual([
      [['res-app-staging', 'res-scratch'], { read: 'careful' }],
      [['res-app-prod'], { read: 'careful' }],
    ]);
  });

  it('splits a proposal naming staging and prod in one line into a holding each, never merged, each line where it applies', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        resources: { scope: 'selected', resource_refs: ['app-staging', 'app-prod'] },
        policy: [
          { risk_id: 'acme.read', ...BUDGET },
          { risk_id: 'acme[prod].write', ...BUDGET },
          { risk_id: 'acme[staging].write', ...BUDGET },
        ],
      },
    ]);
    expect(codes(p)).toEqual([]);
    expect(
      p.resolved[0]?.holdings.map((set) => [
        set.resources.resource_ids,
        set.policy.map((l) => l.risk_id),
      ]),
    ).toEqual([
      [['res-app-staging'], ['acme.read', 'acme[staging].write']],
      [['res-app-prod'], ['acme.read', 'acme[prod].write']],
    ]);
    // A holding given with its items named one by one is the person's choice: kept whole.
    const whole = preview([
      {
        account_id: 'conn-acme',
        holdings: [
          {
            resources: { scope: 'selected', resource_ids: ['res-app-staging', 'res-app-prod'] },
            policy: [{ risk_id: 'acme.read', ...BUDGET }],
          },
        ],
      },
    ]);
    expect(whole.resolved[0]?.holdings).toHaveLength(1);
  });

  it('splits along the labels a rule names, and the rule still refuses what it keeps apart', () => {
    const owners = acmeAccount({
      resources: ACME_RESOURCES.map((r) => ({
        ...r,
        env: null,
        labels: r.env === null ? [] : [`${r.env}-box`],
      })),
      labels: [
        { name: 'staging-box', word: 'staging-box', kind: 'user', level: 'space', on_path: false },
        { name: 'prod-box', word: 'prod-box', kind: 'user', level: 'space', on_path: false },
      ],
      rules: [{ labels: ['staging-box', 'prod-box'] }],
    });
    const p = preview([{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }], [owners]);
    expect(p.accounts[0]?.holdings.map((set) => set.resources.map((r) => r.id))).toEqual([
      ['res-app-staging', 'res-scratch'],
      ['res-app-prod'],
    ]);
    expect(codes(p)).toEqual(['rule-broken']);
  });

  it('accepts a selection by id or by ref, in the account order', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful' },
        resources: {
          scope: 'selected',
          resource_ids: ['res-app-prod'],
          resource_refs: ['app-staging'],
        },
      },
    ]);
    expect(p.ok).toBe(true);
    expect(p.accounts[0]?.resources.map((r) => r.ref)).toEqual(['app-staging', 'app-prod']);
    expect(p.accounts[0]?.resources_total).toBe(3);
  });

  it('refuses a resource that does not belong to the account', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful' },
        resources: { scope: 'selected', resource_ids: ['res-app-prod', 'res-of-another'] },
      },
    ]);
    expect(codes(p)).toEqual(['resource-not-in-account']);
    expect(p.issues[0]?.resource_refs).toEqual(['res-of-another']);
  });

  it('refuses an empty selection', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful' },
        resources: { scope: 'selected' },
      },
    ]);
    expect(codes(p)).toEqual(['no-resource-selected']);
  });

  it('leaves hidden and stale resources out of "all"', () => {
    const curated = acmeAccount({ resources: [...ACME_RESOURCES, ACME_HIDDEN, ACME_STALE] });
    const p = preview([{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }], [curated]);
    expect(p.ok).toBe(true);
    expect(p.accounts[0]?.resources.map((r) => r.id)).toEqual([
      'res-app-staging',
      'res-app-prod',
      'res-scratch',
    ]);
    expect(p.accounts[0]?.resources_total).toBe(3);
  });

  it('lets the creator select a hidden resource explicitly, never a stale one', () => {
    const curated = acmeAccount({ resources: [...ACME_RESOURCES, ACME_HIDDEN, ACME_STALE] });
    const hidden = preview(
      [
        {
          account_id: 'conn-acme',
          trust_levels: { read: 'careful' },
          resources: { scope: 'selected', resource_refs: ['app-prod', 'archive'] },
        },
      ],
      [curated],
    );
    expect(hidden.ok).toBe(true);
    expect(hidden.accounts[0]?.resources.map((r) => r.ref)).toEqual(['app-prod', 'archive']);
    expect(hidden.accounts[0]?.resources_total).toBe(4);

    const stale = preview(
      [
        {
          account_id: 'conn-acme',
          trust_levels: { read: 'careful' },
          resources: { scope: 'selected', resource_ids: ['res-app-prod', 'res-gone'] },
        },
      ],
      [curated],
    );
    expect(codes(stale)).toEqual(['resource-stale']);
    expect(stale.issues[0]?.resource_refs).toEqual(['gone']);
    expect(stale.accounts[0]?.resources.map((r) => r.ref)).toEqual(['app-prod']);
  });

  it('never lets the instance\'s own resource into a mission: out of "all", refused when selected', () => {
    const own = { ...ACME_RESOURCES[1]!, id: 'res-self', ref: 'gateway-host', self: true };
    const withSelf = acmeAccount({ resources: [...ACME_RESOURCES, own] });

    const all = preview(
      [{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }],
      [withSelf],
    );
    expect(all.ok).toBe(true);
    expect(idsOf(all.resolved[0])).not.toContain('res-self');
    expect(all.accounts[0]?.resources_total).toBe(3);

    for (const resources of [
      { scope: 'selected', resource_ids: ['res-app-prod', 'res-self'] },
      { scope: 'selected', resource_refs: ['app-prod', 'gateway-host'] },
    ] as const) {
      const picked = preview(
        [{ account_id: 'conn-acme', trust_levels: { read: 'careful' }, resources }],
        [withSelf],
      );
      expect(picked.ok).toBe(false);
      expect(codes(picked)).toEqual(['resource-self']);
      expect(picked.issues[0]?.resource_refs).toEqual(['gateway-host']);
      expect(picked.accounts[0]?.resources.map((r) => r.ref)).toEqual(['app-prod']);
    }

    const onlySelf = preview(
      [
        {
          account_id: 'conn-acme',
          trust_levels: { read: 'careful' },
          resources: { scope: 'selected', resource_ids: ['res-self'] },
        },
      ],
      [withSelf],
    );
    expect(codes(onlySelf)).toEqual(['resource-self']);
  });

  it('does not let a stale resource resolve an env-qualified risk', () => {
    const onlyStaleStaging = acmeAccount({
      resources: [ACME_RESOURCES[1]!, ACME_STALE],
    });
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          policy: [{ risk_id: 'acme[staging].write', ...BUDGET }],
        },
      ],
      [onlyStaleStaging],
    );
    expect(codes(p)).toEqual(['unresolvable-label']);
  });

  it('lets an account with no known resource through with an empty list', () => {
    const p = preview(
      [{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }],
      [acmeAccount({ resources: [] })],
    );
    expect(p.ok).toBe(true);
    expect(idsOf(p.resolved[0])).toEqual([]);
  });
});

describe('previewDraft — env-qualified risks resolve against the selected resources', () => {
  const policy = [
    { risk_id: 'acme[staging].write', ...BUDGET },
    { risk_id: 'acme[prod].write', ...BUDGET },
  ];

  it('passes an env-qualified entry when a selected resource carries the env', () => {
    expect(preview([{ account_id: 'conn-acme', policy }]).ok).toBe(true);
  });

  it('shows and refuses the entries whose env no selected resource carries', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        policy,
        resources: { scope: 'selected', resource_refs: ['app-prod'] },
      },
    ]);
    expect(codes(p)).toEqual(['unresolvable-label']);
    expect(p.accounts[0]?.unresolvable).toEqual([
      { risk_id: 'acme[staging].write', env: 'staging' },
    ]);
    expect(p.issues[0]?.message).toContain('"staging"');
    expect(p.accounts[0]?.passes.map((e) => e.risk_id)).toEqual(['acme[prod].write']);
  });

  it('needs no label when the plugin derives the env from the call', () => {
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          policy,
          resources: { scope: 'selected', resource_refs: ['scratch'] },
        },
      ],
      [acmeAccount({ label_on_call: true })],
    );
    expect(p.ok).toBe(true);
  });
});

describe('previewDraft — budget is mandatory', () => {
  it('refuses an accepted risk with no resolved budget', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        resources: STAGING,
        policy: [{ risk_id: 'acme.read', ...BUDGET }, { risk_id: 'acme.admin' }],
      },
    ]);
    expect(codes(p)).toEqual(['missing-budget']);
    expect(p.accounts[0]?.missing_budget).toEqual(['acme.admin']);
  });

  it('refuses a quota alone, or a rate limit alone', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        policy: [
          { risk_id: 'acme.read', quota: 10 },
          { risk_id: 'acme.admin', rate_limit: { max: 1, window_seconds: 60 } },
        ],
      },
    ]);
    expect(p.accounts[0]?.missing_budget).toEqual(['acme.read', 'acme.admin']);
  });

  it('refuses zero, negative, fractional and unbounded values', () => {
    const risk = { rate_ceiling_per_minute: null };
    const ok = { quota: 1, rate_limit: { max: 1, window_seconds: 1 }, gate: 'auto' as const };
    expect(budgetProblem(ok, risk)).toBeNull();
    expect(budgetProblem({ ...ok, quota: 0 }, risk)).toMatch(/quota/);
    expect(budgetProblem({ ...ok, quota: -3 }, risk)).toMatch(/quota/);
    expect(budgetProblem({ ...ok, quota: 1.5 }, risk)).toMatch(/quota/);
    expect(budgetProblem({ ...ok, quota: Number.POSITIVE_INFINITY }, risk)).toMatch(/quota/);
    expect(budgetProblem({ ...ok, rate_limit: { max: 0, window_seconds: 60 } }, risk)).toMatch(
      /rate limit/,
    );
    expect(budgetProblem({ ...ok, rate_limit: { max: 1, window_seconds: 0 } }, risk)).toMatch(
      /window/,
    );
  });

  it('bounds the rate limit by the catalog ceiling', () => {
    const fast = preview([
      {
        account_id: 'conn-acme',
        resources: STAGING,
        policy: [{ risk_id: 'acme.admin', quota: 5, rate_limit: { max: 11, window_seconds: 60 } }],
      },
    ]);
    expect(codes(fast)).toEqual(['invalid-budget']);
    expect(fast.issues[0]?.message).toContain('10 per minute');
    const scaled = preview([
      {
        account_id: 'conn-acme',
        resources: STAGING,
        policy: [{ risk_id: 'acme.admin', quota: 5, rate_limit: { max: 20, window_seconds: 120 } }],
      },
    ]);
    expect(scaled.ok).toBe(true);
  });
});

describe('previewDraft — macro-actions at a trust level', () => {
  it('writes the explicit lines of the ticked macro-actions, gate from the row, budget from the trust level', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful', change: 'trusting' },
        resources: { scope: 'selected', resource_ids: ['res-app-staging', 'res-app-prod'] },
      },
    ]);
    expect(p.ok).toBe(true);
    expect(p.accounts[0]?.everything_i_hold).toBe(false);
    expect(p.accounts[0]?.trust_levels).toEqual({ read: 'careful', change: 'trusting' });
    // One holding per label, each with the lines its items resolve, at the same trust levels.
    expect(p.accounts[0]?.holdings.map((set) => set.passes.map((l) => l.risk_id))).toEqual([
      ['acme.read', 'acme[staging].write', 'acme[staging].bulk-delete'],
      ['acme.read', 'acme[prod].write'],
    ]);
    const byRisk = [...new Map(p.policy.map((l) => [l.risk_id, l])).values()];
    expect(byRisk).toHaveLength(4);
    expect(byRisk).toEqual(
      expect.arrayContaining([
        {
          risk_id: 'acme.read',
          quota: 100,
          rate_limit: { max: 60, window_seconds: 60 },
          gate: 'auto',
        },
        {
          risk_id: 'acme[staging].write',
          quota: 300,
          rate_limit: { max: 180, window_seconds: 60 },
          gate: 'approval',
        },
        {
          risk_id: 'acme[prod].write',
          quota: 300,
          rate_limit: { max: 180, window_seconds: 60 },
          gate: 'approval',
        },
        {
          risk_id: 'acme[staging].bulk-delete',
          quota: 15,
          rate_limit: { max: 3, window_seconds: 60 },
          gate: 'approval',
        },
      ]),
    );
  });

  it('leaves out what the trust level does not accept, and says so', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { change: 'careful' },
        resources: { scope: 'selected', resource_ids: ['res-app-staging', 'res-app-prod'] },
      },
    ]);
    expect(p.ok).toBe(true);
    expect(p.policy.map((e) => [e.risk_id, e.gate])).toEqual([
      ['acme[staging].write', 'approval'],
      ['acme[prod].write', 'approval'],
    ]);
    // Each set also leaves out what the other environment resolves.
    expect(p.accounts[0]?.left_out.filter((l) => l.reason !== 'unresolvable-label')).toEqual([
      { risk_id: 'acme[staging].bulk-delete', reason: 'trust-level', env: 'staging' },
    ]);
  });

  it('intersects the trust levels with the authority and reports what they left out', () => {
    const p = preview(
      [{ account_id: 'conn-acme', trust_levels: { read: 'careful', change: 'trusting' } }],
      [acmeAccount({ authority: ['acme.read', 'acme[staging].write'] })],
    );
    expect(p.ok).toBe(true);
    expect([...new Set(p.policy.map((e) => e.risk_id))]).toEqual([
      'acme.read',
      'acme[staging].write',
    ]);
    // Each set says what it left out (the same risk in both sets, once here).
    const leftOut = new Map(
      (p.accounts[0]?.left_out ?? [])
        .filter((l) => l.reason !== 'unresolvable-label')
        .map((l) => [l.risk_id, l]),
    );
    expect([...leftOut.values()]).toEqual(
      expect.arrayContaining([
        { risk_id: 'acme[prod].write', reason: 'outside-authority', env: 'prod' },
        { risk_id: 'acme[staging].bulk-delete', reason: 'outside-authority', env: 'staging' },
      ]),
    );
    expect(leftOut.size).toBe(2);
  });

  it('leaves out the lines no selected resource can resolve', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful', change: 'trusting' },
        resources: { scope: 'selected', resource_refs: ['app-prod'] },
      },
    ]);
    expect(p.ok).toBe(true);
    expect(p.policy.map((e) => e.risk_id)).toEqual(['acme.read', 'acme[prod].write']);
    expect(p.accounts[0]?.left_out.map((s) => [s.risk_id, s.reason])).toEqual([
      ['acme[staging].write', 'unresolvable-label'],
      ['acme[staging].bulk-delete', 'unresolvable-label'],
    ]);

    const noLabel = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { change: 'trusting' },
        resources: { scope: 'selected', resource_refs: ['scratch'] },
      },
    ]);
    // An item without a label of the service resolves no risk qualified by one.
    expect(codes(noLabel)).toEqual(['no-accepted-risk']);
  });

  it('beside explicit lines the trust levels decide nothing: the lines are the policy, each with its budget', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        resources: STAGING,
        trust_levels: { read: 'careful', change: 'trusting' },
        policy: [{ risk_id: 'acme.read', ...BUDGET, gate: 'approval' }, { risk_id: 'acme.admin' }],
      },
    ]);
    expect(codes(p)).toEqual(['missing-budget']);
    expect(p.accounts[0]?.missing_budget).toEqual(['acme.admin']);
    expect(p.accounts[0]?.passes).toEqual([{ risk_id: 'acme.read', ...BUDGET, gate: 'approval' }]);
    expect(p.accounts[0]?.left_out).toEqual([]);
    // Kept to redraw the form.
    expect(p.accounts[0]?.trust_levels).toEqual({ read: 'careful', change: 'trusting' });
  });

  it('refuses an unknown macro-action, a repeated risk and an account that accepts nothing', () => {
    expect(
      codes(
        preview([
          { account_id: 'conn-acme', resources: STAGING, trust_levels: { deploy: 'careful' } },
        ]),
      ),
    ).toEqual(['unknown-macro-action', 'no-accepted-risk']);
    // Beside explicit lines an unknown macro-action only redraws nothing: it is dropped.
    const beside = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { deploy: 'careful' },
        policy: [{ risk_id: 'acme.read', ...BUDGET }],
      },
    ]);
    expect(beside.ok).toBe(true);
    expect(beside.accounts[0]?.trust_levels).toEqual({});
    expect(
      codes(
        preview([
          {
            account_id: 'conn-acme',
            resources: STAGING,
            policy: [
              { risk_id: 'acme.read', ...BUDGET },
              { risk_id: 'acme.read', ...BUDGET },
            ],
          },
        ]),
      ),
    ).toEqual(['duplicate-risk']);
    expect(codes(preview([{ account_id: 'conn-acme', resources: STAGING }]))).toEqual([
      'no-accepted-risk',
    ]);
    expect(
      codes(
        preview(
          [{ account_id: 'conn-acme', resources: STAGING, trust_levels: { read: 'careful' } }],
          [acmeAccount({ authority: ['acme.admin'] })],
        ),
      ),
    ).toEqual(['no-accepted-risk']);
  });
});

describe('previewDraft — name, period, expiry', () => {
  const one: DraftAccount[] = [{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }];

  it('needs a name and at least one account', () => {
    expect(codes(preview(one, undefined, { name: '   ' }))).toEqual(['name-missing']);
    expect(codes(preview(one, undefined, { name: 'x'.repeat(121) }))).toEqual(['name-missing']);
    expect(codes(preview([]))).toEqual(['no-account']);
    expect(preview(one, undefined, { name: '  Trim me  ' }).name).toBe('Trim me');
  });

  it('accepts a one-off mission and a recurring one, refuses a nonsensical period', () => {
    expect(preview(one, undefined, { period: { kind: 'one-off' } }).ok).toBe(true);
    expect(
      codes(preview(one, undefined, { period: { kind: 'recurring', length_seconds: 0 } })),
    ).toEqual(['invalid-period']);
    expect(
      codes(preview(one, undefined, { period: { kind: 'recurring', length_seconds: 90.5 } })),
    ).toEqual(['invalid-period']);
  });

  it('accepts no expiry and a future one, refuses a past or malformed one', () => {
    expect(preview(one, undefined, { expires_at: null }).ok).toBe(true);
    expect(preview(one, undefined, { expires_at: '2026-11-13T09:00:00.000Z' }).ok).toBe(true);
    expect(codes(preview(one, undefined, { expires_at: '2026-10-13T09:00:00.000Z' }))).toEqual([
      'invalid-expiry',
    ]);
    expect(codes(preview(one, undefined, { expires_at: 'tomorrow' }))).toEqual(['invalid-expiry']);
  });

  it('reports every problem of a draft in one pass', () => {
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          resources: { scope: 'selected', resource_ids: ['nope'] },
          policy: [{ risk_id: 'acme.read' }, { risk_id: 'acme.nope', ...BUDGET }],
        },
      ],
      undefined,
      { name: '', expires_at: 'x', period: { kind: 'recurring', length_seconds: 1 } },
    );
    expect(codes(p).sort()).toEqual(
      [
        'invalid-expiry',
        'invalid-period',
        'missing-budget',
        'name-missing',
        'resource-not-in-account',
        'unknown-risk',
      ].sort(),
    );
  });
});

describe('previewAccount', () => {
  it('is the same decision the whole-draft preview makes for one account', () => {
    const draft: DraftAccount = {
      account_id: 'conn-acme',
      trust_levels: { read: 'careful', change: 'trusting' },
    };
    const single = previewAccount(acmeAccount(), draft);
    expect(single.issues).toEqual([]);
    expect(single.preview).toEqual(preview([draft]).accounts[0]);
  });
});

describe('previewDraft — notices (never blocking)', () => {
  const all: DraftAccount[] = [
    { account_id: 'conn-acme', trust_levels: { read: 'careful', change: 'trusting' } },
  ];

  it('names the items named without a label of the service the qualified risks read', () => {
    const p = preview(all);
    expect(p.ok).toBe(true);
    expect(p.issues).toEqual([]);
    expect(p.notices.map((n) => n.code)).toEqual(['resource-without-service-label']);
    expect(p.notices[0]).toMatchObject({
      resource_refs: ['scratch'],
      account_index: 0,
      account_id: 'conn-acme',
    });
    // Named as the pages name it (its display name); the ref stays in `resource_refs`.
    expect(p.notices[0]?.message).toContain('No label of the service on Scratch');
  });

  it('says nothing about labels when every selected resource is labelled with an environment of the catalog', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        trust_levels: { read: 'careful', change: 'trusting' },
        resources: { scope: 'selected', resource_ids: ['res-app-staging', 'res-app-prod'] },
      },
    ]);
    expect(p.notices.map((n) => n.code)).toEqual([]);
  });

  it('names a resource labelled with an environment no risk of the catalog is acceptable in', () => {
    const dev = { ...ACME_RESOURCES[0]!, id: 'res-dev', ref: 'app-dev', env: 'dev' };
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          policy: [{ risk_id: 'acme.read', ...BUDGET }],
          resources: { scope: 'selected', resource_ids: ['res-dev'] },
        },
      ],
      [acmeAccount({ resources: [dev] })],
    );
    expect(p.ok).toBe(true);
    expect(p.notices.map((n) => [n.code, n.resource_refs, n.risk_ids])).toEqual([
      ['resource-label-not-in-catalog', ['app-dev'], []],
    ]);
  });

  it('says nothing when the plugin derives the environment, or the catalog has no env-scoped risk', () => {
    const where = { account_index: 0, account_id: 'conn-acme' };
    const unlabelled = [{ ref: 'scratch', env: null }];
    const acme = acmeAccount();
    expect(serviceLabelNotices({ ...acme, label_on_call: true }, unlabelled, [], where)).toEqual(
      [],
    );
    const accountOnly = acme.risks.filter((r) => r.env === null);
    expect(serviceLabelNotices({ ...acme, risks: accountOnly }, unlabelled, [], where)).toEqual([]);
    expect(serviceLabelNotices(acme, unlabelled, [], where)).toHaveLength(1);
  });

  it('keeps a notice out of `ok`: a draft with a notice and no issue is issuable', () => {
    const p = preview(all);
    expect(p.notices.length).toBeGreaterThan(0);
    expect(p.ok).toBe(true);
  });
});

describe('previewDraft — labels held now and later, rules', () => {
  const prodLine = { risk_id: 'acme[prod].write', ...BUDGET };
  const stagingLine = { risk_id: 'acme[staging].write', ...BUDGET };
  const readLine = { risk_id: 'acme.read', ...BUDGET };
  const setsOf = (p: ReturnType<typeof preview>) =>
    (p.resolved[0]?.holdings ?? []).map((set) => ({
      ids: set.resources.resource_ids,
      label: set.label,
      risks: set.policy.map((l) => l.risk_id),
    }));
  /** The Acme account with a label of the owner's and a rule keeping it from prod. */
  const labelled = acmeAccount({
    resources: ACME_RESOURCES.map((r) =>
      r.id === 'res-scratch' ? { ...r, labels: ['customer-a'] } : r,
    ),
    labels: [
      ...acmeAccount().labels,
      { name: 'customer-a', word: 'customer-a', kind: 'user', level: 'space', on_path: false },
    ],
    rules: [{ labels: ['customer-a', 'prod'] }],
  });

  it('a holding of a label names no item: it reaches every item carrying it, the qualified risks of a service label resolve', () => {
    const p = preview([{ account_id: 'conn-acme', label: 'prod', policy: [readLine, prodLine] }]);
    expect(p.ok).toBe(true);
    expect(setsOf(p)).toEqual([
      { ids: [], label: 'prod', risks: ['acme.read', 'acme[prod].write'] },
    ]);
    expect(p.accounts[0]?.labels).toEqual(['prod']);
    expect(p.accounts[0]?.holdings[0]?.reached.map((r) => r.id)).toEqual(['res-app-prod']);
    expect(p.summary.can).toContain('everything labelled "prod"');
    // A risk qualified with another label stays out of reach.
    expect(
      codes(preview([{ account_id: 'conn-acme', label: 'prod', policy: [stagingLine] }])),
    ).toEqual(['unresolvable-label']);
  });

  it('holds the unlabelled items where the account offers them: every live item without a label of the owner', () => {
    const offered = { ...labelled, unlabelled: { by_default: true } };
    const p = preview(
      [{ account_id: 'conn-acme', label: UNLABELLED, policy: [readLine] }],
      [offered],
    );
    expect(p.ok).toBe(true);
    expect(setsOf(p)).toEqual([{ ids: [], label: UNLABELLED, risks: ['acme.read'] }]);
    // The service labels do not count: only Scratch carries a label of the owner.
    expect(p.accounts[0]?.holdings[0]?.reached.map((r) => r.id)).not.toContain('res-scratch');
    expect(p.accounts[0]?.holdings[0]?.reached.length).toBeGreaterThan(0);
    // Refused where the plugin does not offer them.
    expect(
      codes(
        preview([{ account_id: 'conn-acme', label: UNLABELLED, policy: [readLine] }], [labelled]),
      ),
    ).toContain('unknown-label');
  });

  it('refuses a label the account does not have', () => {
    const p = preview([{ account_id: 'conn-acme', label: 'nowhere', policy: [readLine] }]);
    expect(codes(p)).toContain('unknown-label');
  });

  it('refuses a draft that mixes what a rule excludes, with the sentence of the picker', () => {
    const p = preview(
      [
        {
          account_id: 'conn-acme',
          holdings: [
            { label: 'customer-a', policy: [readLine] },
            { label: 'prod', policy: [readLine] },
          ],
        },
      ],
      [labelled],
    );
    expect(codes(p)).toEqual(['rule-broken']);
    expect(p.issues[0]?.message).toContain('You cannot mix customer-a and prod');
    // A named item carrying the label counts as holding it.
    const named = preview(
      [
        {
          account_id: 'conn-acme',
          resources: { scope: 'selected', resource_ids: ['res-scratch', 'res-app-prod'] },
          policy: [readLine],
        },
      ],
      [labelled],
    );
    expect(codes(named)).toEqual(['rule-broken']);
  });

  it('refuses a label held by two holdings, and an item named in two', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        holdings: [
          { label: 'prod', policy: [readLine] },
          { label: 'prod', policy: [readLine] },
        ],
      },
    ]);
    expect(codes(p)).toEqual(['holdings-overlap']);
  });

  it('a flat selection of several service labels is one holding per label, never merged', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        resources: { scope: 'selected', resource_ids: ['res-app-staging', 'res-app-prod'] },
        policy: [readLine, prodLine],
      },
    ]);
    expect(p.ok).toBe(true);
    expect(setsOf(p)).toEqual([
      { ids: ['res-app-staging'], label: null, risks: ['acme.read'] },
      { ids: ['res-app-prod'], label: null, risks: ['acme.read', 'acme[prod].write'] },
    ]);
  });

  it('`all` stays the list known now: no label held', () => {
    const p = preview([{ account_id: 'conn-acme', trust_levels: { read: 'careful' } }]);
    expect(p.accounts[0]?.labels).toEqual([]);
    expect(p.resolved[0]?.holdings.every((set) => set.label === null)).toBe(true);
  });

  it('a normalized draft previews to the same holdings (what the edit judges)', () => {
    const context = { accounts: [acmeAccount()], now: NOW };
    const draft = draftOf([
      { account_id: 'conn-acme', label: 'prod', policy: [readLine, prodLine] },
    ]);
    const normalized = normalizeDraft(context, draft);
    expect(previewDraft(context, normalized.draft).resolved).toEqual(
      previewDraft(context, draft).resolved,
    );
  });
});

describe('previewDraft — holdings (risk model §4.7)', () => {
  const read = [{ risk_id: 'acme.read', ...BUDGET }];

  it('resolves each set on its own, the set taking the rest without what others select', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        holdings: [
          { resources: { scope: 'all' }, policy: read },
          { resources: { scope: 'selected', resource_refs: ['app-prod'] }, policy: read },
        ],
      },
    ]);
    expect(codes(p)).toEqual([]);
    const sets = p.resolved[0]?.holdings ?? [];
    // The rest is every item the other holding does not name.
    expect(sets.map((s) => s.resources)).toEqual([
      { scope: 'selected', resource_ids: ['res-app-staging', 'res-scratch'] },
      { scope: 'selected', resource_ids: ['res-app-prod'] },
    ]);
    expect(p.accounts[0]?.holdings).toHaveLength(2);
  });

  it('refuses a resource in two sets, and two sets taking the rest', () => {
    const twice = preview([
      {
        account_id: 'conn-acme',
        holdings: [
          { resources: { scope: 'selected', resource_refs: ['scratch'] }, policy: read },
          { resources: { scope: 'selected', resource_refs: ['scratch'] }, policy: read },
        ],
      },
    ]);
    expect(codes(twice)).toContain('holdings-overlap');
    const rests = preview([
      {
        account_id: 'conn-acme',
        holdings: [{ resources: { scope: 'all' }, policy: read }, { policy: read }],
      },
    ]);
    expect(rests.ok).toBe(false);
    expect(codes(rests)).toContain('holdings-overlap');
  });

  it('refuses sets given beside an account-level policy', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        policy: read,
        holdings: [{ resources: { scope: 'all' }, policy: read }],
      },
    ]);
    expect(codes(p)).toContain('holdings-mixed');
  });

  it('judges each set against the authority: a risk outside it is refused in any set', () => {
    const p = preview([
      {
        account_id: 'conn-acme',
        holdings: [
          { resources: { scope: 'all' }, policy: read },
          {
            resources: { scope: 'selected', resource_refs: ['app-prod'] },
            policy: [{ risk_id: 'acme.nonexistent', ...BUDGET }],
          },
        ],
      },
    ]);
    expect(p.ok).toBe(false);
  });
});

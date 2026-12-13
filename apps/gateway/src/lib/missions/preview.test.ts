import { describe, expect, it } from 'vitest';

import type { DraftAccount, IssuanceAccount, MissionDraft, PreviewIssueCode } from './model';
import { findAccount, previewAccount, previewDraft } from './preview';
import {
  ACME_LABELS,
  ACME_RESOURCES,
  acmeAccount,
  acmeRight,
} from '../../../tests/support/missions/testing';

const NOW = new Date('2026-10-13T09:00:00.000Z');

function draftOf(
  accounts: readonly DraftAccount[],
  overrides: Partial<MissionDraft> = {},
): MissionDraft {
  return { name: 'Ship the billing page', accounts, expires_at: null, ...overrides };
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

const STAGING: DraftAccount = { account_id: 'conn-acme', labels: ['staging'] };

describe('previewDraft — accounts', () => {
  it('answers the same for an account that does not exist and one the creator holds nothing on', () => {
    const p = preview([{ account_id: 'conn-of-someone-else', labels: ['staging'] }]);
    expect(codes(p)).toEqual(['account-unknown']);
    expect(p.issues[0]).toMatchObject({ account_index: 0, account_id: 'conn-of-someone-else' });
    expect(p.accounts).toEqual([]);
    expect(p.resolved).toEqual([]);
  });

  it('refuses an account that is not active, and still says what it would pick', () => {
    const p = preview([STAGING], [acmeAccount({ status: 'expired' })]);
    expect(codes(p)).toEqual(['account-unavailable']);
    expect(p.ok).toBe(false);
    expect(p.resolved).toEqual([{ account_id: 'conn-acme', label_ids: ['label-staging'] }]);
  });

  it('refuses the same account twice, and takes two accounts of one service', () => {
    const second = acmeAccount({ id: 'conn-acme-2', display_name: 'Acme second' });
    const twice = preview([STAGING, STAGING]);
    expect(codes(twice)).toEqual(['duplicate-account']);
    expect(twice.issues[0]).toMatchObject({ account_index: 1, account_id: 'conn-acme' });
    expect(twice.resolved).toHaveLength(1);
    const sameService = preview(
      [STAGING, { account_id: 'conn-acme-2', labels: ['prod'] }],
      [acmeAccount(), second],
    );
    // A call runs with the account holding the resource it names (spec §3.1).
    expect(sameService.issues).toEqual([]);
    expect(sameService.resolved).toEqual([
      { account_id: 'conn-acme', label_ids: ['label-staging'] },
      { account_id: 'conn-acme-2', label_ids: ['label-prod'] },
    ]);
  });

  it('resolves an account named by service, active only, and refuses an ambiguous one', () => {
    const byService = preview([{ service: 'acme', labels: ['staging'] }]);
    expect(byService.ok).toBe(true);
    expect(byService.resolved[0]?.account_id).toBe('conn-acme');
    const ambiguous = preview(
      [{ service: 'acme', labels: ['staging'] }],
      [acmeAccount(), acmeAccount({ id: 'conn-acme-2' })],
    );
    expect(codes(ambiguous)).toEqual(['account-ambiguous']);
    expect(ambiguous.issues[0]?.message).toContain('conn-acme, conn-acme-2');
    // An expired second account does not make the service ambiguous.
    const oneActive = preview(
      [{ service: 'acme', labels: ['staging'] }],
      [acmeAccount(), acmeAccount({ id: 'conn-acme-2', status: 'expired' })],
    );
    expect(oneActive.resolved[0]?.account_id).toBe('conn-acme');
    expect(codes(preview([{ service: 'nope', labels: ['staging'] }]))).toEqual([
      'account-unknown',
    ]);
    expect(codes(preview([{ labels: ['staging'] }]))).toEqual(['account-unknown']);
  });

  it('findAccount is the lookup the preview makes', () => {
    const context = { accounts: [acmeAccount()] };
    expect(findAccount(context, { account_id: 'conn-acme' }, 0)).toEqual({
      account: acmeAccount(),
    });
    expect(findAccount(context, { service: 'acme' }, 3)).toEqual({ account: acmeAccount() });
    expect(findAccount(context, {}, 2)).toMatchObject({
      issue: { code: 'account-unknown', account_index: 2 },
    });
  });
});

describe('previewDraft — labels picked', () => {
  it('resolves the labels picked to their ids, in the account order, whatever the draft order', () => {
    const p = preview([{ account_id: 'conn-acme', labels: ['*account', 'prod', 'staging'] }]);
    expect(p.issues).toEqual([]);
    expect(p.resolved).toEqual([
      { account_id: 'conn-acme', label_ids: ['label-staging', 'label-prod', 'label-account'] },
    ]);
    expect(p.accounts[0]?.labels.map((l) => l.name)).toEqual(['staging', 'prod', '*account']);
  });

  it('picks every label of the account when the draft names none', () => {
    const p = preview([{ account_id: 'conn-acme' }]);
    expect(p.ok).toBe(true);
    expect(p.resolved[0]?.label_ids).toEqual(ACME_LABELS.map((l) => l.id));
  });

  it('reaches the resources of the labels picked, and nothing of the others', () => {
    const p = preview([STAGING]);
    const reached = p.accounts[0]?.reached.map((r) => r.id) ?? [];
    expect(reached).toEqual(
      ACME_RESOURCES.filter((r) => r.labels.includes('staging')).map((r) => r.id),
    );
    // `scratch` is in no label: no mission reaches it.
    expect(reached).not.toContain('res-scratch');
    expect(p.accounts[0]?.reached.some((r) => r.labels.includes('prod'))).toBe(false);
  });

  it('carries each label with its rights as the owners set them: the mission sets none', () => {
    const p = preview([{ account_id: 'conn-acme', labels: ['prod'] }]);
    expect(p.accounts[0]?.labels[0]?.rights).toEqual([
      acmeRight('acme.read'),
      acmeRight('acme[prod].write', { gate: 'approval', quota: 5 }),
    ]);
  });

  it('refuses a label the account does not have, naming it and the ones it has', () => {
    const p = preview([{ account_id: 'conn-acme', labels: ['staging', 'nowhere'] }]);
    expect(codes(p)).toEqual(['unknown-label']);
    expect(p.issues[0]).toMatchObject({ labels: ['nowhere'], account_id: 'conn-acme' });
    expect(p.issues[0]?.message).toContain('"staging", "prod", "*account"');
    // The known label is still resolved, so the form keeps it ticked.
    expect(p.resolved[0]?.label_ids).toEqual(['label-staging']);
  });

  it('refuses an account with no label picked, and says when the account has none yet', () => {
    const none = preview([{ account_id: 'conn-acme', labels: [] }]);
    expect(codes(none)).toEqual(['no-label-picked']);
    expect(none.issues[0]?.message).toContain('Pick at least one label');
    const bare = preview([{ account_id: 'conn-acme' }], [acmeAccount({ labels: [] })]);
    expect(codes(bare)).toEqual(['no-label-picked']);
    expect(bare.issues[0]?.message).toContain('has no label yet');
  });
});

describe('previewDraft — notices (never blocking)', () => {
  it('says when a label picked grants nothing yet, or holds nothing now', () => {
    const closed = { ...ACME_LABELS[0]!, rights: [] };
    const empty = { ...ACME_LABELS[1]!, resources: [] };
    const p = preview(
      [{ account_id: 'conn-acme', labels: ['staging', 'prod', '*account'] }],
      [acmeAccount({ labels: [closed, empty, ACME_LABELS[2]!] })],
    );
    expect(p.ok).toBe(true);
    expect(p.notices.map((n) => [n.code, n.labels])).toEqual([
      ['label-grants-nothing', ['staging']],
      ['label-holds-nothing', ['prod']],
    ]);
    expect(p.notices[1]?.message).toBe('"prod" holds no thing now.');
  });

  it('never says the built-in "account" label holds nothing: it holds the calls naming no resource', () => {
    const p = preview([{ account_id: 'conn-acme', labels: ['*account'] }]);
    expect(p.notices).toEqual([]);
  });
});

describe('previewDraft — name, expiry', () => {
  it('needs a name and at least one account', () => {
    expect(codes(preview([STAGING], undefined, { name: '   ' }))).toEqual(['name-missing']);
    expect(codes(preview([STAGING], undefined, { name: 'x'.repeat(121) }))).toEqual([
      'name-missing',
    ]);
    expect(preview([STAGING], undefined, { name: 'x'.repeat(120) }).ok).toBe(true);
    expect(codes(preview([]))).toEqual(['no-account']);
    expect(preview([STAGING], undefined, { name: '  Trim me  ' }).name).toBe('Trim me');
  });

  it('accepts no expiry and a future one, refuses a past or malformed one', () => {
    expect(preview([STAGING], undefined, { expires_at: null }).ok).toBe(true);
    expect(preview([STAGING], undefined, { expires_at: '2026-11-13T09:00:00.000Z' }).ok).toBe(
      true,
    );
    expect(
      codes(preview([STAGING], undefined, { expires_at: '2026-10-13T09:00:00.000Z' })),
    ).toEqual(['invalid-expiry']);
    expect(codes(preview([STAGING], undefined, { expires_at: 'tomorrow' }))).toEqual([
      'invalid-expiry',
    ]);
  });

  it('reports every problem of a draft in one pass', () => {
    const p = preview(
      [
        { account_id: 'conn-acme', labels: ['nowhere'] },
        { account_id: 'conn-ghost', labels: ['staging'] },
        { account_id: 'conn-acme', labels: ['staging'] },
      ],
      undefined,
      { name: '', expires_at: 'x' },
    );
    expect(codes(p).sort()).toEqual(
      [
        'account-unknown',
        'duplicate-account',
        'invalid-expiry',
        'name-missing',
        'unknown-label',
      ].sort(),
    );
    expect(p.ok).toBe(false);
  });

  it('keeps a notice out of `ok`: a draft with a notice and no issue is issuable', () => {
    const p = preview([STAGING], [acmeAccount({ labels: [{ ...ACME_LABELS[0]!, rights: [] }] })]);
    expect(p.notices).toHaveLength(1);
    expect(p.ok).toBe(true);
  });
});

describe('previewAccount', () => {
  it('is the same decision the whole-draft preview makes for one account', () => {
    const draft: DraftAccount = { account_id: 'conn-acme', labels: ['prod', 'staging'] };
    const single = previewAccount(acmeAccount(), draft, 0);
    expect(single.issues).toEqual([]);
    expect(single.preview).toEqual(preview([draft]).accounts[0]);
  });
});

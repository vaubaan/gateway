import { describe, expect, it } from 'vitest';

import type { DraftAccount, IssuanceAccount } from './model';
import { previewDraft } from './preview';
import { expiryPhrase, periodPhrase, shortLabel } from './summary';
import { ACME_LABELS, acmeAccount, acmeRight } from '../../../tests/support/missions/testing';

const NOW = new Date('2026-10-13T09:00:00.000Z');

function summaryOf(
  accounts: readonly DraftAccount[],
  expiresAt: string | null = null,
  context: IssuanceAccount = acmeAccount(),
) {
  return previewDraft(
    { accounts: [context], now: NOW },
    { name: 'm', accounts, expires_at: expiresAt },
  ).summary;
}

describe('summarize — the three lines of the creation screen', () => {
  it('says what the mission can do, per account: the labels picked, what they hold, the risk hardest to repair', () => {
    const s = summaryOf([{ account_id: 'conn-acme', labels: ['staging'] }]);
    expect(s.can).toBe(
      'Acme "Acme main": 2 risks on "staging" (1 thing), up to "Write a thing" (repairable, at a price).',
    );
    const both = summaryOf([{ account_id: 'conn-acme', labels: ['staging', 'prod'] }]);
    // A risk two labels grant counts once.
    expect(both.can).toMatch(/^Acme "Acme main": 3 risks on "staging", "prod" \(2 things\)/);
  });

  it('says what it cannot do: the labels left out, or that every label is picked', () => {
    const s = summaryOf([{ account_id: 'conn-acme', labels: ['staging'] }]);
    expect(s.cannot).toBe(
      'Acme: "prod", "root" left out. Anything outside the labels picked, and every action a label does not grant, is refused.',
    );
    const all = summaryOf([{ account_id: 'conn-acme' }]);
    expect(all.cannot).toBe(
      'Acme: every label of the account is picked. Anything outside the labels picked, and every action a label does not grant, is refused.',
    );
  });

  it('says in what quantities, from the labels’ rights: widest quota and its period, fastest rate, gates, expiry', () => {
    const s = summaryOf([{ account_id: 'conn-acme' }], '2026-11-01T00:00:00.000Z');
    expect(s.quantities).toBe(
      'At most 100 actions per day on the widest right ("Read things") · fastest 60 per 60s · 2 rights ask a user of the account before each action · expires 2026-11-01 00:00 UTC.',
    );
  });

  it('reads each right’s own period and rate, and says when no right asks first', () => {
    const staging = {
      ...ACME_LABELS[0]!,
      rights: [
        acmeRight('acme.read', { quota: 500, period_seconds: 3600 }),
        acmeRight('acme[staging].write', { rate_limit: { max: 120, window_seconds: 60 } }),
      ],
    };
    const s = summaryOf(
      [{ account_id: 'conn-acme', labels: ['staging'] }],
      null,
      acmeAccount({ labels: [staging] }),
    );
    expect(s.quantities).toBe(
      'At most 500 actions per hour on the widest right ("Read things") · fastest 120 per 60s · no approval gate · never expires.',
    );
  });

  it('says when the labels picked open no right yet', () => {
    const closed = { ...ACME_LABELS[0]!, rights: [] };
    const s = summaryOf(
      [{ account_id: 'conn-acme', labels: ['staging'] }],
      null,
      acmeAccount({ labels: [closed] }),
    );
    expect(s.can).toBe('Acme "Acme main": 0 risks on "staging" (1 thing).');
    expect(s.quantities).toBe('No right opened yet on the labels picked · never expires.');
  });

  it('stays readable before anything is picked', () => {
    const s = summaryOf([]);
    expect(s.can).toBe('Nothing yet — include an account and pick its labels.');
    expect(s.cannot).toBe('Everything: no account is included.');
    expect(s.quantities).toBe('No right opened yet on the labels picked · never expires.');
  });
});

describe('shortLabel', () => {
  it('keeps a short label and cuts a long one with an ellipsis', () => {
    expect(shortLabel('Read code')).toBe('Read code');
    const cut = shortLabel('Modify a deployment workflow file under the workflows folder');
    expect(cut).toBe('Modify a deployment workflow file under the…');
    expect(cut.length).toBeLessThanOrEqual(44);
  });
});

describe('period and expiry phrases', () => {
  it('names the usual periods and spells out the others', () => {
    expect(periodPhrase(3600)).toBe('per hour');
    expect(periodPhrase(86_400)).toBe('per day');
    expect(periodPhrase(604_800)).toBe('per week');
    expect(periodPhrase(172_800)).toBe('every 2 days');
    expect(periodPhrase(7200)).toBe('every 2 hours');
    expect(periodPhrase(1800)).toBe('every 30 minutes');
  });
  it('tolerates an expiry that is not a date', () => {
    expect(expiryPhrase('nope')).toBe('expiry not set');
    expect(expiryPhrase(null)).toBe('never expires');
  });
});

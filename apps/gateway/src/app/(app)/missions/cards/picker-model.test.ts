/**
 * The mission picker (intent scope-a-mission-with-my-own-labels, "Choose what a mission may
 * touch, by label or by name"): a label now and later or items by name, nothing ticked in
 * advance, an item a rule excludes greyed with the rule in plain words, and the account's
 * rules named under the picker.
 */
import { describe, expect, it } from 'vitest';

import { ACME_RESOURCES, acmeAccount } from '../../../../../tests/support/missions/testing';

import { addCard, initialFormState, newCard, type FormState } from '../new/form-state';
import { NOTHING_PICKED, pickerView, pickReady } from './picker-model';

const ruled = acmeAccount({
  labels: [
    { name: 'staging', word: 'staging', kind: 'service', level: 'space', on_path: false },
    { name: 'prod', word: 'production', kind: 'service', level: 'space', on_path: false },
    { name: 'customer', word: 'customer', kind: 'user', level: 'space', on_path: false },
  ],
  rules: [{ labels: ['staging', 'prod'] }],
  resources: ACME_RESOURCES.map((r) =>
    r.id === 'res-scratch' ? { ...r, labels: ['customer'] } : r,
  ),
});
const empty: FormState = initialFormState();

describe('the mission picker', () => {
  it('offers every label of the account now and later, service and user labels alike, and ticks nothing in advance', () => {
    const view = pickerView(ruled, empty, null, NOTHING_PICKED);
    expect(view.labels.map((l) => [l.label.name, l.today, l.blocked])).toEqual([
      ['staging', 1, null],
      ['prod', 1, null],
      ['customer', 1, null],
    ]);
    expect(view.items.every((item) => !item.included && item.blocked === null)).toBe(true);
    expect(view.today).toBe(0);
    expect(pickReady(ruled, NOTHING_PICKED)).toBe(false);
  });

  it('greys an item a rule of the account excludes, with the rule in plain words', () => {
    const view = pickerView(ruled, empty, null, { label: 'staging', resourceIds: [] });
    const prod = view.items.find((item) => item.resource.id === 'res-app-prod');
    expect(prod?.blocked).toBe('you cannot mix staging and production');
    // A card holds one label: ticking the other side replaces the one ticked, so it is offered.
    expect(view.labels.find((l) => l.label.name === 'prod')?.blocked).toBeNull();
    // An item no rule names stays free.
    expect(view.items.find((item) => item.resource.id === 'res-scratch')?.blocked).toBeNull();
  });

  it('reads "included above" on an item the label ticked brings in, and counts today’s matches', () => {
    const view = pickerView(ruled, empty, null, { label: 'staging', resourceIds: ['res-scratch'] });
    expect(view.items.find((item) => item.resource.id === 'res-app-staging')?.included).toBe(true);
    expect(view.today).toBe(2);
  });

  it('keeps what another card of the mission holds out, and judges the rules with it', () => {
    const state = addCard(
      empty,
      newCard(ruled.id, 'other', { resourceIds: [], label: 'prod', env: 'prod' }),
    );
    const view = pickerView(ruled, state, null, NOTHING_PICKED);
    expect(view.labels.find((l) => l.label.name === 'prod')?.blocked).toBe('in another card');
    expect(view.items.find((item) => item.resource.id === 'res-app-staging')?.blocked).toBe(
      'you cannot mix staging and production',
    );
    // The card being changed does not stand in its own way.
    expect(
      pickerView(ruled, state, 'other', NOTHING_PICKED).labels.find((l) => l.label.name === 'prod')
        ?.blocked,
    ).toBeNull();
  });

  it('names the account’s rules under the picker', () => {
    expect(pickerView(ruled, empty, null, NOTHING_PICKED).rules).toEqual([
      'you cannot mix staging and production',
    ]);
    expect(pickerView(acmeAccount(), empty, null, NOTHING_PICKED).rules).toEqual([]);
  });

  it('keeps the items hidden from new missions apart, never ticked', () => {
    const hidden = acmeAccount({
      resources: [...ACME_RESOURCES, { ...ACME_RESOURCES[2]!, id: 'h', ref: 'h', hidden: true }],
    });
    const view = pickerView(hidden, empty, null, NOTHING_PICKED);
    expect(view.hidden.map((item) => item.resource.id)).toEqual(['h']);
    expect(view.items.map((item) => item.resource.id)).not.toContain('h');
  });
});

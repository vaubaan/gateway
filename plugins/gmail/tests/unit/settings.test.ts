/**
 * The Gmail account's setting "Gmail labels treated as sensitive" (intent "Declare which Gmail
 * labels are sensitive"): declared on the account page, read at each call, nothing on the
 * resource.
 */
import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';
import { describe, expect, test } from 'vitest';

import gmailPlugin, { sensitiveLabelsOfAccount } from '../../src/index.ts';

const mailbox: Resource = {
  service: 'gmail',
  ref: 'me@myorg.com',
  displayName: 'me@myorg.com',
  metadata: { account_email: 'me@myorg.com' },
};

const getThread = (settings?: Record<string, string>): string[] => {
  const outcome = gmailPlugin.classify('gmail__get_thread', { id: '1a2b3c' }, [mailbox], {
    fields: {},
    labels: [],
    ...(settings ? { settings } : {}),
  });
  if ('denied' in outcome) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
};

describe('Gmail labels treated as sensitive', () => {
  test('the account page shows the setting, in words that name Gmail labels', () => {
    const [setting, ...others] = gmailPlugin.accountSettings ?? [];
    expect(others).toEqual([]);
    expect(setting?.name).toBe('sensitive_labels');
    expect(setting?.label).toBe('Gmail labels treated as sensitive');
    expect(setting?.help).toContain(
      'Names of labels in your Gmail, comma-separated; sub-labels count.',
    );
    const risk = gmailPlugin.catalog.risks.find((r) => r.id === 'gmail.read-sensitive-label');
    expect(risk?.label).toBe('Read mail under a Gmail label you marked sensitive');
  });

  test('saved, the labels gate the next read; emptied, they no longer do', () => {
    expect(getThread({ sensitive_labels: 'Legal, HR' })).toContain(
      'gmail.mailbox.sensitive-label[*].R',
    );
    expect(getThread({}).some((s) => s.includes('sensitive-label'))).toBe(false);
    expect(getThread().some((s) => s.includes('sensitive-label'))).toBe(false);
  });

  test('a sub-label counts: a search on it needs the permission of its parent', () => {
    const outcome = gmailPlugin.classify(
      'gmail__search_threads',
      { q: 'from:boss@myorg.com label:legal-contracts' },
      [mailbox],
      { fields: {}, labels: [], settings: { sensitive_labels: 'Legal' } },
    );
    if ('denied' in outcome) throw new Error(outcome.denied);
    expect(outcome.slices.map(serializeSlice)).toContain('gmail.mailbox.sensitive-label[Legal].R');
  });

  test('names are split on commas only, trimmed, each once; a name may hold spaces', () => {
    expect(
      sensitiveLabelsOfAccount({ settings: { sensitive_labels: ' Top Secret ,HR,, HR' } }),
    ).toEqual(['Top Secret', 'HR']);
    expect(sensitiveLabelsOfAccount(undefined)).toEqual([]);
  });

  test('a list left on the resource gates nothing: only the setting does', () => {
    const legacy: Resource = { ...mailbox, metadata: { sensitive_labels: ['Legal'] } };
    const outcome = gmailPlugin.classify('gmail__get_thread', { id: '1a2b3c' }, [legacy]);
    if ('denied' in outcome) throw new Error(outcome.denied);
    expect(outcome.slices.map(serializeSlice).some((s) => s.includes('sensitive-label'))).toBe(
      false,
    );
  });
});

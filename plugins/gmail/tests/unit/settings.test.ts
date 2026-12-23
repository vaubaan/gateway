/**
 * The Gmail account's setting "Gmail labels treated as sensitive" (intent "Declare which Gmail
 * labels are sensitive"): declared on the account page, read at each call, nothing on the
 * resource.
 */
import type { PartsAccount, Resource } from '@vaubaan/plugin-sdk';
import { describe, expect, test } from 'vitest';

import gmailPlugin, { sensitiveLabelsOfAccount } from '../../src/index.ts';

const mailbox: Resource = {
  service: 'gmail',
  ref: 'me@myorg.com',
  displayName: 'me@myorg.com',
  type: 'mailbox',
  metadata: { account_email: 'me@myorg.com' },
};

/** The actions of a call's parts. */
const actionsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[],
  account?: PartsAccount,
): string[] => {
  const outcome = gmailPlugin.parts(tool, args, resources, account);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((p) => p.action);
};

const getThread = (settings?: Record<string, string>): string[] =>
  actionsOf('gmail__get_thread', { id: '1a2b3c' }, [mailbox], {
    fields: {},
    ...(settings ? { settings } : {}),
  });

describe('Gmail labels treated as sensitive', () => {
  test('the account page shows the setting, in words that name Gmail labels', () => {
    const [setting, ...others] = gmailPlugin.accountSettings ?? [];
    expect(others).toEqual([]);
    expect(setting?.name).toBe('sensitive_labels');
    expect(setting?.label).toBe('Gmail labels treated as sensitive');
    expect(setting?.help).toContain(
      'Names of labels in your Gmail, comma-separated; sub-labels count.',
    );
    const action = gmailPlugin.actions.find((a) => a.id === 'gmail.read-sensitive-label');
    expect(action?.label).toBe('Read mail under a Gmail label you marked sensitive');
  });

  test('saved, the labels gate the next read; emptied, they no longer do', () => {
    expect(getThread({ sensitive_labels: 'Legal, HR' })).toContain('gmail.read-sensitive-label');
    expect(getThread({}).some((s) => s.includes('sensitive-label'))).toBe(false);
    expect(getThread().some((s) => s.includes('sensitive-label'))).toBe(false);
  });

  test('a sub-label counts: a search on it needs the permission of its parent', () => {
    expect(
      actionsOf(
        'gmail__search_threads',
        { q: 'from:boss@myorg.com label:legal-contracts' },
        [mailbox],
        { fields: {}, settings: { sensitive_labels: 'Legal' } },
      ),
    ).toContain('gmail.read-sensitive-label');
  });

  test('names are split on commas only, trimmed, each once; a name may hold spaces', () => {
    expect(
      sensitiveLabelsOfAccount({ settings: { sensitive_labels: ' Top Secret ,HR,, HR' } }),
    ).toEqual(['Top Secret', 'HR']);
    expect(sensitiveLabelsOfAccount(undefined)).toEqual([]);
  });

  test('a list left on the resource gates nothing: only the setting does', () => {
    const legacy: Resource = { ...mailbox, metadata: { sensitive_labels: ['Legal'] } };
    expect(
      actionsOf('gmail__get_thread', { id: '1a2b3c' }, [legacy]).some((a) =>
        a.includes('sensitive-label'),
      ),
    ).toBe(false);
  });
});

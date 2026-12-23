/**
 * The refusals of the split, `parts()` (ported from the 5.x classifier suite, same inputs, same
 * sentences): an id, a recipient, a thread, a message or a label that does not read is declined
 * before anything is judged, and an unknown tool too.
 */
import { describe, expect, test } from 'vitest';

import type { PartsAccount, Resource } from '@vaubaan/plugin-sdk';

import { partsOfGmail } from '../../src/index.ts';

const mailbox: Resource = {
  service: 'gmail',
  ref: 'me@myorg.com',
  displayName: 'me@myorg.com',
  type: 'mailbox',
  metadata: { account_email: 'me@myorg.com' },
};

/** The account's settings: two Gmail labels marked sensitive. */
const SENSITIVE: PartsAccount = { fields: {}, settings: { sensitive_labels: 'LEGAL, HR' } };

function denial(tool: string, args: Record<string, unknown> = {}): string {
  const out = partsOfGmail(tool, args, [mailbox], SENSITIVE);
  if (!('declined' in out)) {
    throw new Error(`expected a refusal, got ${JSON.stringify(out.parts)}`);
  }
  return out.declined;
}

describe('get_thread', () => {
  test.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a string', 42],
    ['slice syntax', 'x].label.W'],
    ['wildcard', '*'],
  ])('id %s → declined', (_name, id) => {
    expect(denial('gmail__get_thread', { id })).toMatch(/^id: /);
  });
});

describe('create_draft refuses a recipient it cannot parse', () => {
  test.each([
    ['two addresses in one array element', { to: ['evil@evil.ru, colleague@myorg.com'] }],
    ['an address after a display-name form', { to: ['Bob <colleague@myorg.com>, evil@evil.ru'] }],
    ['an address in the display name', { to: ['evil@evil.ru, Bob <colleague@myorg.com>'] }],
    ['two bracket pairs', { to: ['"<colleague@myorg.com>" <evil@evil.ru>'] }],
    ['an address in a quoted display name', { to: ['"evil@evil.ru," <colleague@myorg.com>'] }],
    ['a semicolon-separated string', { to: 'evil@evil.ru; colleague@myorg.com' }],
    ['a comma-separated string', { to: 'colleague@myorg.com, partner@vendor.com' }],
    ['an object element', { to: [{ email: 'evil@evil.ru' }] }],
    ['a word that is not an address', { to: ['evil'] }],
    ['an empty string', { to: [''] }],
    ['a field that is neither a string nor a list', { to: ['me@myorg.com'], cc: 42 }],
    ['an object field', { bcc: { email: 'evil@evil.ru' } }],
    ['a comma in the local part', { to: ['x,colleague@myorg.com'] }],
    ['a domain without a dot', { to: ['colleague@myorg'] }],
  ])('%s → declined', (_name, args) => {
    expect(denial('gmail__create_draft', args)).toMatch(/^(to|cc|bcc): /);
  });
});

describe('label_message / unlabel_message', () => {
  const args = { thread_id: 'aa01', message_id: 'bb02', label: 'IMPORTANT' };

  test.each(['gmail__label_message', 'gmail__unlabel_message'])(
    '%s requires well-formed thread_id, message_id and label',
    (tool) => {
      expect(denial(tool, { ...args, thread_id: undefined })).toMatch(/^thread_id: /);
      expect(denial(tool, { ...args, thread_id: '*' })).toMatch(/^thread_id: /);
      expect(denial(tool, { ...args, message_id: undefined })).toMatch(/^message_id: /);
      expect(denial(tool, { ...args, message_id: 'm1].label.W' })).toMatch(/^message_id: /);
      expect(denial(tool, { ...args, label: undefined })).toMatch(/^label: /);
      expect(denial(tool, { ...args, label: ' x y' })).toMatch(/^label: /);
      expect(denial(tool, { ...args, label: 'x\ny' })).toMatch(/^label: /);
    },
  );
});

describe('label_thread / unlabel_thread', () => {
  const TOOLS = ['gmail__label_thread', 'gmail__unlabel_thread'] as const;

  test.each(TOOLS)('%s without a thread id → declined, never every thread', (tool) => {
    expect(denial(tool, { label: 'STARRED' })).toMatch(/^thread_id: /);
    expect(denial(tool, { thread_id: '', label: 'STARRED' })).toMatch(/^thread_id: /);
    expect(denial(tool, { thread_id: 'x].label.W', label: 'STARRED' })).toMatch(/^thread_id: /);
  });

  test.each(TOOLS)('%s without a label → declined', (tool) => {
    expect(denial(tool, { thread_id: 'aa01' })).toMatch(/^label: /);
    expect(denial(tool, { thread_id: 'aa01', label: 7 })).toMatch(/^label: /);
  });

  test.each([
    ['gmail__label_thread', 'TRASH'],
    ['gmail__label_thread', 'SPAM'],
    ['gmail__label_thread', 'trash'],
    ['gmail__unlabel_thread', 'TRASH'],
    ['gmail__label_message', 'Spam'],
  ])('%s with %s → declined (a deletion is not a label write)', (tool, label) => {
    expect(denial(tool, { thread_id: 'aa01', message_id: 'bb02', label })).toMatch(/^label: /);
  });
});

describe('label writes and the sensitive labels', () => {
  const TOOLS = ['gmail__label_thread', 'gmail__unlabel_thread'] as const;
  const actions = (tool: string, label: string, account?: PartsAccount) => {
    const out = partsOfGmail(tool, { thread_id: 'aa01', label }, [mailbox], account);
    if ('declined' in out) throw new Error(out.declined);
    return out.parts.map((p) => `${p.action} on ${p.resource}`);
  };
  const WRITE = 'gmail.label-write on me@myorg.com';
  const SENSITIVE_WRITE = 'gmail.sensitive-label-write on me@myorg.com';

  test.each(TOOLS)('%s on a system label is the label write alone', (tool) => {
    expect(actions(tool, 'STARRED', SENSITIVE)).toEqual([WRITE]);
    expect(actions(tool, 'INBOX', SENSITIVE)).toEqual([WRITE]);
  });

  test.each(TOOLS)(
    '%s on a sensitive label, any case or nested under it, adds the sensitive write',
    (tool) => {
      for (const label of ['LEGAL', 'hr', 'legal/contracts']) {
        expect(actions(tool, label, SENSITIVE), label).toEqual([WRITE, SENSITIVE_WRITE]);
      }
    },
  );

  test.each(TOOLS)(
    '%s on a user label id the split cannot resolve is treated as sensitive',
    (tool) => {
      expect(actions(tool, 'Label_42', SENSITIVE)).toEqual([WRITE, SENSITIVE_WRITE]);
      // A system label spelled in another case is not a system label id.
      expect(actions(tool, 'Important', SENSITIVE)).toEqual([WRITE, SENSITIVE_WRITE]);
    },
  );

  test.each(TOOLS)(
    '%s on a user label when no sensitive label is declared → the label write only',
    (tool) => {
      expect(actions(tool, 'Label_42', { fields: {}, settings: {} })).toEqual([WRITE]);
    },
  );
});

describe('an unknown tool', () => {
  test('unknown tool → declined', () => {
    expect(partsOfGmail('gmail__bogus', {}, [mailbox])).toEqual({
      declined: "unknown gmail tool 'gmail__bogus'.",
    });
  });
});

/**
 * Unit tests for `classifyGmail` — the Gmail risk classifier
 * (`(tool, args, resources, account) → slices`).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/gmail.md.
 *
 * Each test pins down :
 *   - the slice(s) emitted for a given (tool, args) call,
 *   - the worst-case rule for `get_thread`,
 *   - the "bounded by a positive `from:`" rule of `search_threads`,
 *   - the labels of the correspondents (`ClassifyAccount.labels`) named at the
 *     `correspondent` level, one slice per label, `unlabelled` for anyone else,
 *   - the fail-closed rules : sensitive labels, recipients, label writes,
 *   - the synthetic tool `gmail__describe_zones`.
 */
import { describe, expect, test } from 'vitest';
import {
  serializeSlice,
  type AccountSettingValues,
  type IdentifierLabel,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { classifyGmail, senderLabels } from '../../src/classify.ts';
import { parseBareAddress } from '../../src/address.ts';

const mailbox: Resource = {
  service: 'gmail',
  ref: 'me@myorg.com',
  displayName: 'me@myorg.com',
  env: null,
  metadata: { account_email: 'me@myorg.com' },
};

/** The account's settings : two Gmail labels marked sensitive. */
const SENSITIVE: AccountSettingValues = { sensitive_labels: 'LEGAL, HR' };
/** No Gmail label marked sensitive : isolates the sender-zone rules. */
const NONE: AccountSettingValues = {};

/** The owner's labels of the correspondents : `internal` by pattern, `partners` by pattern and by hand. */
const LABELS: readonly IdentifierLabel[] = [
  { name: 'internal', level: 'correspondent', pattern: '*@myorg.com', identifiers: [] },
  {
    name: 'partners',
    level: 'correspondent',
    pattern: '*@vendor.com',
    identifiers: ['partner@vendor.com', 'ceo@partner.example'],
  },
];
const account = { fields: {}, labels: LABELS };

const LABEL_R = 'gmail.mailbox.label[*].R';
const BULK_R = 'gmail.mailbox.bulk-marker.R';
/** A read : `automated` (built-in), else from the correspondents of a label. */
const fromZone = (z: string): string =>
  z === 'automated'
    ? 'gmail.mailbox.from-zone[automated].R'
    : `gmail.mailbox.correspondent[${z}].from.R`;
/** A draft : `self` (built-in), else to the correspondents of a label. */
const toZone = (z: string): string =>
  z === 'self' ? 'gmail.mailbox.to-zone[self].W' : `gmail.mailbox.correspondent[${z}].draft-to.W`;
const sensitiveR = (l: string): string => `gmail.mailbox.sensitive-label[${l}].R`;
const sensitiveW = (l: string): string => `gmail.mailbox.sensitive-label[${l}].W`;

function classify(
  tool: string,
  args: Record<string, unknown> = {},
  settings: AccountSettingValues = SENSITIVE,
) {
  const result = classifyGmail(tool, args, [mailbox], { ...account, settings });
  if ('denied' in result) {
    throw new Error(`unexpected denial: ${result.denied}`);
  }
  return result.slices.map((s) => serializeSlice(s));
}

function denial(
  tool: string,
  args: Record<string, unknown> = {},
  settings: AccountSettingValues = SENSITIVE,
) {
  const result = classifyGmail(tool, args, [mailbox], { ...account, settings });
  if (!('denied' in result)) {
    throw new Error(`expected a denial, got ${result.slices.map(serializeSlice).join(', ')}`);
  }
  return result.denied;
}

const search = (q: unknown, settings: AccountSettingValues = NONE) =>
  classify('gmail__search_threads', { q }, settings);

describe('classifyGmail — describe_zones (synthetic Vaubaan tool)', () => {
  test('emits a single label-read slice (matches read-mailbox)', () => {
    expect(classify('gmail__describe_zones')).toEqual([LABEL_R]);
  });
});

describe('classifyGmail — search_threads bounded by a positive from:', () => {
  test('from:no-reply@vendor.com → automated only', () => {
    expect(search('from:no-reply@vendor.com')).toEqual([LABEL_R, fromZone('automated')]);
  });

  test('from:colleague@myorg.com → internal only', () => {
    expect(search('from:colleague@myorg.com')).toEqual([LABEL_R, fromZone('internal')]);
  });

  test('from:partner@vendor.com → partners (given by hand)', () => {
    expect(search('from:partner@vendor.com')).toEqual([LABEL_R, fromZone('partners')]);
  });

  test('from:other@vendor.com → partners (by pattern)', () => {
    expect(search('from:other@vendor.com')).toEqual([LABEL_R, fromZone('partners')]);
  });

  test('from:random@randomdomain.io → unlabelled, no bulk marker', () => {
    expect(search('from:random@randomdomain.io')).toEqual([LABEL_R, fromZone('unlabelled')]);
  });

  test('a conjunction narrowed by to: / label: / newer_than: stays bounded', () => {
    expect(search('from:colleague@myorg.com to:me@myorg.com label:inbox newer_than:7d')).toEqual([
      LABEL_R,
      fromZone('internal'),
    ]);
  });

  test('an unknown operator next to from:internal adds unlabelled, not the bulk marker', () => {
    const sl = search('from:colleague@myorg.com has:attachment');
    expect(sl).toEqual([LABEL_R, fromZone('internal'), fromZone('unlabelled')]);
  });

  test('a negated clause next to from:internal adds unlabelled, not the bulk marker', () => {
    const sl = search('from:colleague@myorg.com -from:boss@myorg.com');
    expect(sl).toEqual([LABEL_R, fromZone('internal'), fromZone('unlabelled')]);
  });
});

describe('classifyGmail — search_threads the parser cannot bound (unlabelled + bulk marker)', () => {
  test.each([
    ['no clause at all', ''],
    ['non-discriminating operator', 'is:unread'],
    ['union with a time window', 'from:no-reply@vendor.com OR newer_than:3650d'],
    ['union with to:', 'from:no-reply@vendor.com OR to:me@myorg.com'],
    ['union of two senders', 'from:no-reply@vendor.com OR from:colleague@myorg.com'],
    ['lower-case or', 'from:no-reply@vendor.com or newer_than:3650d'],
    ['grouping in parentheses', 'from:(no-reply@vendor.com colleague@myorg.com)'],
    ['grouping in braces', '{from:no-reply@vendor.com from:colleague@myorg.com}'],
    ['a from: inside a quoted phrase', 'subject:"x from:colleague@myorg.com y"'],
    ['negated sender only', '-from:boss@myorg.com'],
    ['to: only', 'to:me@myorg.com'],
    ['label: only', 'label:inbox'],
    ['negated label only', '-label:nope'],
    ['from: that is not a full address', 'from:support'],
    ['from: a bare domain', 'from:myorg.com'],
    ['from: with a display-name form', 'from:Boss<boss@myorg.com>'],
    ['from: with two addresses', 'from:boss@myorg.com,evil@evil.ru'],
  ])('%s → unlabelled + bulk-marker', (_name, q) => {
    const sl = search(q);
    expect(sl).toContain(LABEL_R);
    expect(sl).toContain(fromZone('unlabelled'));
    expect(sl).toContain(BULK_R);
  });

  test('a union never yields less than the zones it names', () => {
    const sl = search('from:no-reply@vendor.com OR from:colleague@myorg.com');
    expect(sl).toEqual([
      LABEL_R,
      fromZone('automated'),
      fromZone('internal'),
      fromZone('unlabelled'),
      BULK_R,
    ]);
  });

  test('a `q` that is not a string is the unbounded query', () => {
    const sl = search(['from:colleague@myorg.com']);
    expect(sl).toEqual([LABEL_R, fromZone('unlabelled'), BULK_R]);
  });
});

describe('classifyGmail — sensitive labels fail closed on reads', () => {
  test('a search emits every declared sensitive label, whatever the query says', () => {
    for (const q of ['from:boss@myorg.com', 'label:Important', 'label:legal/contracts', '']) {
      const sl = search(q, SENSITIVE);
      expect(sl, q).toContain(sensitiveR('LEGAL'));
      expect(sl, q).toContain(sensitiveR('HR'));
    }
  });

  test('label:LEGAL names a sensitive label → sensitive-label[LEGAL].R', () => {
    expect(search('label:LEGAL', SENSITIVE)).toContain(sensitiveR('LEGAL'));
  });

  test('an explicit -label: for each sensitive label in a conjunction lifts the marker', () => {
    const sl = search('from:boss@myorg.com -label:legal -label:HR', SENSITIVE);
    expect(sl).toEqual([LABEL_R, fromZone('internal')]);
  });

  test('excluding one label keeps the marker of the other', () => {
    const sl = search('from:boss@myorg.com -label:LEGAL', SENSITIVE);
    expect(sl).not.toContain(sensitiveR('LEGAL'));
    expect(sl).toContain(sensitiveR('HR'));
  });

  test('an exclusion inside a union proves nothing', () => {
    const sl = search('from:boss@myorg.com -label:LEGAL -label:HR OR is:unread', SENSITIVE);
    expect(sl).toContain(sensitiveR('LEGAL'));
    expect(sl).toContain(sensitiveR('HR'));
  });

  test('a positive clause on a sensitive label, or one nested under it, overrides the exclusion', () => {
    for (const q of ['label:legal/contracts', 'label:legal-contracts', 'label:LEGAL']) {
      const sl = search(`from:boss@myorg.com ${q} -label:legal -label:hr`, SENSITIVE);
      expect(sl, q).toContain(sensitiveR('LEGAL'));
      expect(sl, q).not.toContain(sensitiveR('HR'));
    }
  });

  test('a label name that is not a legal slice identifier is emitted as `*`', () => {
    const spaced: AccountSettingValues = { sensitive_labels: 'Top Secret' };
    expect(search('from:boss@myorg.com', spaced)).toContain(sensitiveR('*'));
    expect(search('from:boss@myorg.com -label:top-secret', spaced)).toEqual([
      LABEL_R,
      fromZone('internal'),
    ]);
  });

  test('no sensitive label declared → no marker', () => {
    expect(search('label:LEGAL').some((s) => s.includes('sensitive-label'))).toBe(false);
  });

  test('get_thread always carries the marker when the mailbox declares sensitive labels', () => {
    expect(classify('gmail__get_thread', { id: '1a2b3c' })).toEqual([
      'gmail.mailbox.thread[1a2b3c].message[*].R',
      fromZone('unlabelled'),
      sensitiveR('*'),
    ]);
  });
});

describe('classifyGmail — get_thread (worst case : the sender is unknown before the fetch)', () => {
  test('emits the containment slice and a read from unlabelled', () => {
    expect(classify('gmail__get_thread', { id: '1a2b3c' }, NONE)).toEqual([
      'gmail.mailbox.thread[1a2b3c].message[*].R',
      fromZone('unlabelled'),
    ]);
  });

  test.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a string', 42],
    ['slice syntax', 'x].label.W'],
    ['wildcard', '*'],
  ])('id %s → denied', (_name, id) => {
    expect(denial('gmail__get_thread', { id })).toMatch(/^id: /);
  });
});

describe('classifyGmail — list_drafts / list_labels', () => {
  test('list_drafts → draft[*].R', () => {
    expect(classify('gmail__list_drafts')).toEqual(['gmail.mailbox.draft[*].R']);
  });

  test('list_labels → label[*].R (matches read-mailbox)', () => {
    expect(classify('gmail__list_labels')).toEqual([LABEL_R]);
  });
});

describe('classifyGmail — create_draft (one slice per label among the recipients)', () => {
  const draft = (args: Record<string, unknown>) => classify('gmail__create_draft', args);

  test('to=[me@myorg.com] (the mailbox itself) → to-zone[self] alone', () => {
    expect(draft({ to: ['me@myorg.com'] })).toEqual([toZone('self')]);
  });

  test('to=[colleague@myorg.com] → internal (by pattern)', () => {
    expect(draft({ to: ['colleague@myorg.com'] })).toEqual([toZone('internal')]);
  });

  test('to=[ceo@partner.example] → partners (given by hand)', () => {
    expect(draft({ to: ['ceo@partner.example'] })).toEqual([toZone('partners')]);
  });

  test('several labels : one slice each, the mailbox itself left out', () => {
    expect(draft({ to: ['me@myorg.com', 'colleague@myorg.com'] })).toEqual([toZone('internal')]);
    expect(draft({ to: ['colleague@myorg.com'], cc: ['partner@vendor.com'] })).toEqual([
      toZone('internal'),
      toZone('partners'),
    ]);
    expect(
      draft({ to: ['colleague@myorg.com', 'other@myorg.com'], bcc: 'stranger@evil.ru' }),
    ).toEqual([toZone('internal'), toZone('unlabelled')]);
  });

  test('an address carrying two labels brings both', () => {
    const both: IdentifierLabel[] = [
      ...LABELS,
      { name: 'board', level: 'correspondent', pattern: null, identifiers: ['Boss@MyOrg.com'] },
    ];
    const result = classifyGmail('gmail__create_draft', { to: ['boss@myorg.com'] }, [mailbox], {
      fields: {},
      labels: both,
    });
    expect('slices' in result && result.slices.map(serializeSlice)).toEqual([
      toZone('internal'),
      toZone('board'),
    ]);
  });

  test('a single address may be given as a string ; cc / bcc are folded in', () => {
    expect(draft({ to: 'me@myorg.com', bcc: 'Colleague@MyOrg.com' })).toEqual([toZone('internal')]);
  });

  test('no recipients → to-zone[self] (the draft has no destination yet)', () => {
    expect(draft({ subject: 'memo' })).toEqual([toZone('self')]);
    expect(draft({ to: [], cc: null })).toEqual([toZone('self')]);
  });

  test('display-name form `Name <addr>` is parsed, bare or quoted', () => {
    expect(draft({ to: ['Colleague <colleague@myorg.com>'] })).toEqual([toZone('internal')]);
    expect(draft({ to: ['"Col League" <colleague@myorg.com>'] })).toEqual([toZone('internal')]);
  });

  test('anyone no label is given to is `unlabelled`, a permission of its own', () => {
    expect(draft({ to: ['stranger@evil.ru'] })).toEqual([toZone('unlabelled')]);
  });

  test('without labels from the host, everyone but the mailbox is unlabelled', () => {
    const result = classifyGmail('gmail__create_draft', { to: ['colleague@myorg.com'] }, [mailbox]);
    expect('slices' in result && result.slices.map(serializeSlice)).toEqual([toZone('unlabelled')]);
  });

  test('a label of another level gives nothing', () => {
    const elsewhere: IdentifierLabel[] = [
      { name: 'internal', level: 'mailbox', pattern: '*@myorg.com', identifiers: [] },
    ];
    const result = classifyGmail(
      'gmail__create_draft',
      { to: ['colleague@myorg.com'] },
      [mailbox],
      { fields: {}, labels: elsewhere },
    );
    expect('slices' in result && result.slices.map(serializeSlice)).toEqual([toZone('unlabelled')]);
  });
});

describe('classifyGmail — create_draft refuses a recipient it cannot parse', () => {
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
  ])('%s → denied', (_name, args) => {
    expect(denial('gmail__create_draft', args)).toMatch(/^(to|cc|bcc): /);
  });
});

describe('classifyGmail — label_message / unlabel_message', () => {
  const args = { thread_id: 'aa01', message_id: 'bb02', label: 'IMPORTANT' };
  const SLICE = 'gmail.mailbox.thread[aa01].message[bb02].label.W';

  test('label_message → thread[T].message[M].label.W', () => {
    expect(classify('gmail__label_message', args)).toEqual([SLICE]);
  });

  test('unlabel_message → same shape', () => {
    expect(classify('gmail__unlabel_message', args)).toEqual([SLICE]);
  });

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

describe('classifyGmail — label_thread / unlabel_thread', () => {
  const TOOLS = ['gmail__label_thread', 'gmail__unlabel_thread'] as const;
  const SLICE = 'gmail.mailbox.thread[aa01].label.W';

  test.each(TOOLS)('%s on a system label → thread[T].label.W', (tool) => {
    expect(classify(tool, { thread_id: 'aa01', label: 'STARRED' })).toEqual([SLICE]);
    expect(classify(tool, { thread_id: 'aa01', label: 'INBOX' })).toEqual([SLICE]);
  });

  test.each(TOOLS)('%s without a thread id → denied, never thread[*]', (tool) => {
    expect(denial(tool, { label: 'STARRED' })).toMatch(/^thread_id: /);
    expect(denial(tool, { thread_id: '', label: 'STARRED' })).toMatch(/^thread_id: /);
    expect(denial(tool, { thread_id: 'x].label.W', label: 'STARRED' })).toMatch(/^thread_id: /);
  });

  test.each(TOOLS)('%s without a label → denied', (tool) => {
    expect(denial(tool, { thread_id: 'aa01' })).toMatch(/^label: /);
    expect(denial(tool, { thread_id: 'aa01', label: 7 })).toMatch(/^label: /);
  });

  test.each([
    ['gmail__label_thread', 'TRASH'],
    ['gmail__label_thread', 'SPAM'],
    ['gmail__label_thread', 'trash'],
    ['gmail__unlabel_thread', 'TRASH'],
    ['gmail__label_message', 'Spam'],
  ])('%s with %s → denied (a deletion is not a label write)', (tool, label) => {
    expect(denial(tool, { thread_id: 'aa01', message_id: 'bb02', label })).toMatch(/^label: /);
  });

  test.each(TOOLS)('%s on a sensitive label adds sensitive-label[L].W', (tool) => {
    expect(classify(tool, { thread_id: 'aa01', label: 'LEGAL' })).toEqual([
      SLICE,
      sensitiveW('LEGAL'),
    ]);
    expect(classify(tool, { thread_id: 'aa01', label: 'hr' })).toEqual([SLICE, sensitiveW('HR')]);
    expect(classify(tool, { thread_id: 'aa01', label: 'legal/contracts' })).toEqual([
      SLICE,
      sensitiveW('LEGAL'),
    ]);
  });

  test.each(TOOLS)(
    '%s on a user label id the classifier cannot resolve is treated as sensitive',
    (tool) => {
      expect(classify(tool, { thread_id: 'aa01', label: 'Label_42' })).toEqual([
        SLICE,
        sensitiveW('*'),
      ]);
      // A system label spelled in another case is not a system label id.
      expect(classify(tool, { thread_id: 'aa01', label: 'Important' })).toEqual([
        SLICE,
        sensitiveW('*'),
      ]);
    },
  );

  test.each(TOOLS)(
    '%s on a user label when no sensitive label is declared → label.W only',
    (tool) => {
      expect(classify(tool, { thread_id: 'aa01', label: 'Label_42' }, NONE)).toEqual([SLICE]);
    },
  );
});

describe('classifyGmail — denials', () => {
  test('unknown tool → denied', () => {
    const result = classifyGmail('gmail__bogus', {}, [mailbox]);
    expect(result).toEqual({ denied: "unknown gmail tool 'gmail__bogus'." });
  });

  test('no gmail mailbox in the mission → denied', () => {
    const result = classifyGmail('gmail__search_threads', { q: 'is:unread' }, []);
    expect(result).toEqual({ denied: 'no gmail mailbox is a resource of this mission.' });
  });
});

describe('classifyGmail — automated senders (exact local part of a full address)', () => {
  test('from:notifications@myorg.com → automated (trumps internal)', () => {
    expect(search('from:notifications@myorg.com')).toEqual([LABEL_R, fromZone('automated')]);
  });

  test('from:alerts@vendor.com → automated on a labelled address', () => {
    expect(search('from:alerts@vendor.com')).toEqual([LABEL_R, fromZone('automated')]);
  });

  test.each(['alerts@somewhere.io', 'support@attacker.example', 'no-reply@github.com'])(
    'from:%s — an automated local part on an address no label is given to is chosen by the sender → unlabelled',
    (address) => {
      expect(search(`from:${address}`)).toEqual([LABEL_R, fromZone('unlabelled')]);
    },
  );

  test.each([
    'supportive.ceo@myorg.com',
    'alerts.boss@myorg.com',
    'ceo-support@myorg.com',
    'no-reply+ceo@myorg.com',
  ])('from:%s contains an automated word but is a person → internal', (address) => {
    expect(search(`from:${address}`)).toEqual([LABEL_R, fromZone('internal')]);
  });

  test('a local part that only contains an automated word, on an unlabelled address → unlabelled', () => {
    expect(search('from:supportive@somewhere.io')).toEqual([LABEL_R, fromZone('unlabelled')]);
  });

  test.each(['support', 'alerts', 'notifications', 'no-reply'])(
    'bare from:%s matches any sender containing the word → unlabelled + bulk-marker',
    (word) => {
      expect(search(`from:${word}`)).toEqual([LABEL_R, fromZone('unlabelled'), BULK_R]);
    },
  );

  test('senderLabels : automated only on a labelled address, case aside', () => {
    const read = (value: string) => senderLabels(parseBareAddress(value)!, LABELS);
    expect(read('Support@Vendor.com')).toBe('automated');
    expect(read('Support@GitHub.com')).toEqual(['unlabelled']);
    expect(read('Boss@MyOrg.com')).toEqual(['internal']);
    expect(parseBareAddress('evil@evil.ru,boss@myorg.com')).toBeNull();
  });
});

describe('classifyGmail — a mailbox without labels defaults safely', () => {
  test('every sender is unlabelled when the host gives no label', () => {
    const result = classifyGmail('gmail__search_threads', { q: 'from:colleague@myorg.com' }, [
      mailbox,
    ]);
    expect('slices' in result && result.slices.map(serializeSlice)).toEqual([
      LABEL_R,
      fromZone('unlabelled'),
    ]);
  });
});

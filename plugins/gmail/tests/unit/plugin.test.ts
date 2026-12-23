/**
 * Mandatory suite of the `gmail` plugin : the SDK kit (tools, identifiers),
 * the credential spec (an app password over IMAP), `verify` and
 * `discoverResources` against a fake IMAP transport, mailbox selection and
 * the actions. No network : the transport is `fakeGmail()`.
 * Tool by tool, execution is in `execute.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  CredentialKindMismatch,
  ROOT_UNKNOWN,
  UpstreamAuthError,
  type ApiKeySecret,
  type AccountContext,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  guideText,
  mockFetch,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  GMAIL_APP_PASSWORDS_URL,
  GMAIL_CLASSIFIED_TOOLS,
  createGmailPlugin,
  gmailClassifiedToolDeclarations,
  gmailPlugin,
  normalizeAppPassword,
  readMailboxMetadata,
} from '../../src/index.ts';
import {
  EXAMPLE_MAILBOX as mailbox,
  EXAMPLE_OTHER_MAILBOX as otherMailbox,
} from '../../src/examples.ts';
import { fakeGmail, fakeSmtp } from './fake-imap.ts';

const githubRepo: Resource = { service: 'github', ref: 'acme/app', displayName: 'acme/app' };

const secret = (fields: Record<string, string> = {}): ApiKeySecret => ({
  kind: 'api-key',
  fields: { email: 'Me@MyOrg.com', app_password: 'abcd efgh ijkl mnop', ...fields },
  metadata: {},
});

const connCtx = (overrides: Partial<AccountContext> = {}): AccountContext => ({
  credential: secret(),
  fetch: mockFetch([]),
  ...overrides,
});

const execCtx = (resources: readonly Resource[] = [mailbox]): ExecuteContext =>
  executeContextOf(underTest, {
    ...connCtx(),
    resources,
  });

/** The plugin's own samples (`src/examples.ts`), on `me@myorg.com`. */
const SAMPLES: ToolSamples = gmailPlugin.examples ?? {};

// ─────────────────────────────────────────────────────────────────────────────
// SDK kit
// ─────────────────────────────────────────────────────────────────────────────

describe('gmail plugin — SDK kit', () => {
  test('no longer says experimental, and exposes its fourteen tools', () => {
    expect(gmailPlugin.description).not.toMatch(/experimental/i);
    expect(gmailPlugin.summary).not.toMatch(/experimental/i);
    expect(gmailPlugin.description).toMatch(/send messages and drafts over SMTP/);
    const names = gmailPlugin.tools.map((t) => t.name);
    expect(names).toEqual([...GMAIL_CLASSIFIED_TOOLS]);
    expect(gmailPlugin.tools).toBe(gmailClassifiedToolDeclarations);
    expect(names).toHaveLength(14);
    // The two sends, over SMTP ; no other tool sends.
    expect(names.filter((n) => /send/.test(n))).toEqual([
      'gmail__send_message',
      'gmail__send_draft',
    ]);
    for (const t of gmailPlugin.tools) {
      expect(t.name.startsWith('gmail__')).toBe(true);
      expect(t.inputSchema.type).toBe('object');
    }
  });

  test('a hostile identifier is refused by the split and reaches no IMAP or SMTP command', async () => {
    const transport = fakeGmail();
    const smtp = fakeSmtp();
    const report = await assertIdentifiersRefused(createGmailPlugin({ transport, smtp }), SAMPLES, {
      resources: [mailbox],
      context: (_fetch, resources) => execCtx(resources),
      elsewhere: {
        reset: () => {
          transport.calls.splice(0);
          smtp.sent.splice(0);
        },
        sent: () => [
          ...transport.calls.map((c) => ({ method: 'IMAP', url: `imap:${c.op}` })),
          ...smtp.sent.map(() => ({ method: 'SMTP', url: 'smtp:send' })),
        ],
      },
      pathIdentifiers: { none: 'the upstream is IMAP, not an HTTP request' },
    });
    expect(report.toolsChecked).toBe(14);
    expect(report.pathIdentifiers).toEqual([]);
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });
});
// ─────────────────────────────────────────────────────────────────────────────
// Resource selection and metadata
// ─────────────────────────────────────────────────────────────────────────────

describe('gmail parts — mailbox selection', () => {
  const read = [{ type: 'mailbox', resource: mailbox.ref, action: 'gmail.read-mailbox' }];

  test('exactly one gmail mailbox, the root, is required ; other services are ignored', () => {
    expect(gmailPlugin.parts('gmail__list_labels', {}, [])).toEqual({ declined: ROOT_UNKNOWN });
    expect(gmailPlugin.parts('gmail__list_labels', {}, [githubRepo])).toEqual({
      declined: ROOT_UNKNOWN,
    });
    expect(gmailPlugin.parts('gmail__list_labels', {}, [mailbox, otherMailbox])).toEqual({
      declined: ROOT_UNKNOWN,
    });
    expect(gmailPlugin.parts('gmail__list_labels', {}, [githubRepo, mailbox])).toEqual({
      parts: read,
    });
  });

  test('a stale mailbox is refused: the account now signs in as another address', () => {
    const fields = (email: string) => ({ fields: { email } });
    const stale = gmailPlugin.parts('gmail__list_labels', {}, [mailbox], fields('new@myorg.com'));
    expect(stale).toEqual({
      declined: `mailbox '${mailbox.ref}' is stale: this account now signs in as 'new@myorg.com'. Refresh the account, then pick its mailbox again.`,
    });
    for (const tool of GMAIL_CLASSIFIED_TOOLS) {
      expect(gmailPlugin.parts(tool, {}, [mailbox], fields('new@myorg.com'))).toHaveProperty(
        'declined',
        expect.stringMatching(/is stale/),
      );
    }
    // The same address, in any case, is the live mailbox; no field from the host: unchanged.
    const live = gmailPlugin.parts(
      'gmail__list_labels',
      {},
      [mailbox],
      fields(mailbox.ref.toUpperCase()),
    );
    expect(live).toEqual({ parts: read });
    expect(gmailPlugin.parts('gmail__list_labels', {}, [mailbox], { fields: {} })).toEqual({
      parts: read,
    });
  });

  test('unknown tool is declined even with a mailbox', () => {
    expect(gmailPlugin.parts('gmail__delete_message', {}, [mailbox])).toEqual({
      declined: "unknown gmail tool 'gmail__delete_message'.",
    });
  });

  test('metadata : no sensitive label without the setting, account_email falls back to the ref, lower-cased', () => {
    expect(readMailboxMetadata(otherMailbox)).toEqual({
      sensitive_labels: [],
      account_email: 'support@myorg.com',
    });
    const md = readMailboxMetadata(
      {
        service: 'gmail',
        ref: 'mailbox-1',
        displayName: 'x',
        metadata: { sensitive_labels: ['LEGAL'], account_email: 'Me@MyOrg.com' },
      },
      { settings: { sensitive_labels: ' Legal , HR/Paie,Legal,, ' } },
    );
    expect(md.sensitive_labels).toEqual(['Legal', 'HR/Paie']);
    expect(md.account_email).toBe('me@myorg.com');
    expect(
      readMailboxMetadata({ service: 'gmail', ref: 'mailbox-1', displayName: 'x' }),
    ).toMatchObject({ account_email: null });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Credential spec
// ─────────────────────────────────────────────────────────────────────────────

describe('gmail credential spec — an app password over IMAP', () => {
  const spec = gmailPlugin.credential;

  test('api-key : the address and the secret app password, a guide, a verify', () => {
    expect(spec.kind).toBe('api-key');
    if (spec.kind !== 'api-key') return;
    expect(spec.fields.map((f) => [f.name, f.secret])).toEqual([
      ['email', false],
      ['app_password', true],
    ]);
    expect(spec.createUrl).toBe(GMAIL_APP_PASSWORDS_URL);
    expect(spec.label).toBe('app password');
    expect(typeof spec.verify).toBe('function');
  });

  test('the guide : 2-Step Verification, the app passwords page, the name, Workspace and IMAP caveats ; no permission, no expiry', () => {
    if (spec.kind !== 'api-key' || !spec.guide) throw new Error('guide expected');
    const text = guideText(spec.guide);
    expect(text).toMatch(/2-Step Verification/);
    expect(text).toContain('https://myaccount.google.com/apppasswords');
    expect(text).toContain('"Vaubaan Gateway"');
    expect(text).toMatch(/Workspace administrator/);
    expect(text).toMatch(/IMAP is on/);
    expect(text).toMatch(/no scopes/);
    expect(spec.guide.permissions).toEqual([]);
    expect(spec.guide.noPermissionChoice).toMatch(/no scopes to choose/);
    expect(spec.guide.expiry.kind).toBe('none');
  });

  test('the field patterns accept the password with or without Google’s spaces', () => {
    if (spec.kind !== 'api-key') throw new Error('api-key expected');
    // nosemgrep: detect-non-literal-regexp -- the plugin's own field declaration
    const pattern = new RegExp(spec.fields[1]!.pattern!);
    expect(pattern.test('abcd efgh ijkl mnop')).toBe(true);
    expect(pattern.test('abcdefghijklmnop')).toBe(true);
    expect(pattern.test('abcd efgh ijkl')).toBe(false);
    expect(pattern.test('abcd-efgh-ijkl-mnop')).toBe(false);
  });

  test('normalizeAppPassword strips spaces and wants exactly 16 letters', () => {
    expect(normalizeAppPassword('abcd efgh ijkl mnop')).toBe('abcdefghijklmnop');
    expect(normalizeAppPassword(' ABCD\tEFGH ijkl mnop ')).toBe('ABCDEFGHijklmnop');
    expect(normalizeAppPassword('abcd efgh ijkl mno')).toBeNull();
    expect(normalizeAppPassword('abcd efgh ijkl mnop q')).toBeNull();
    expect(normalizeAppPassword('abcd efgh ijkl mn0p')).toBeNull();
    expect(normalizeAppPassword(42)).toBeNull();
  });

  test('no refresh, no revoke hook : the owner deletes the app password at Google', () => {
    expect(gmailPlugin.refresh).toBeUndefined();
    expect(gmailPlugin.revoke).toBeUndefined();
    expect(gmailPlugin.manualRevocation).toContain(GMAIL_APP_PASSWORDS_URL);
    expect(gmailPlugin.manualRevocation).toContain('Vaubaan Gateway');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// verify and discoverResources
// ─────────────────────────────────────────────────────────────────────────────

describe('gmail verify and discoverResources', () => {
  test('verify signs in with the lower-cased address and the password without spaces, and names the account', async () => {
    const transport = fakeGmail();
    const plugin = createGmailPlugin({ transport });
    if (plugin.credential.kind !== 'api-key' || !plugin.credential.verify) throw new Error();
    const check = await plugin.credential.verify(connCtx());
    expect(check).toEqual({ account: 'me@myorg.com', expiresAt: null });
    const session = transport.calls[0];
    expect(session).toMatchObject({
      op: 'session',
      account: { email: 'me@myorg.com', appPassword: 'abcdefghijklmnop' },
    });
    // Signs in and finds the two folders every tool needs, by special use.
    expect(transport.ops()).toEqual(['mailboxes', 'mailboxes']);
  });

  test('a refused sign-in is an UpstreamAuthError : nothing is stored, the account needs a new password', async () => {
    const transport = fakeGmail();
    transport.refuseSignIn = true;
    const plugin = createGmailPlugin({ transport });
    if (plugin.credential.kind !== 'api-key' || !plugin.credential.verify) throw new Error();
    await expect(plugin.credential.verify(connCtx())).rejects.toBeInstanceOf(UpstreamAuthError);
    await expect(plugin.discoverResources(connCtx())).rejects.toBeInstanceOf(UpstreamAuthError);
  });

  test('a mailbox whose All Mail is hidden from IMAP is refused with the setting to change', async () => {
    const transport = fakeGmail();
    transport.folders = transport.folders.filter((f) => f.specialUse !== '\\All');
    const plugin = createGmailPlugin({ transport });
    await expect(plugin.discoverResources(connCtx())).rejects.toThrow(/Show in IMAP/);
  });

  test('discovery returns the mailbox, the root, ref and account_email lower-cased; no correspondent is listed', async () => {
    const plugin = createGmailPlugin({ transport: fakeGmail() });
    expect(await plugin.discoverResources(connCtx())).toEqual([
      {
        service: 'gmail',
        ref: 'me@myorg.com',
        displayName: 'me@myorg.com',
        type: 'mailbox',
        metadata: { account_email: 'me@myorg.com' },
      },
    ]);
  });

  test('an OAuth credential of an earlier build is refused before any IMAP command', async () => {
    const transport = fakeGmail();
    const plugin = createGmailPlugin({ transport });
    const oauth = {
      kind: 'oauth2' as const,
      accessToken: 'ya29.access',
      refreshToken: '1//refresh',
      expiresAt: null,
      scopes: [],
      metadata: {},
    };
    await expect(plugin.discoverResources(connCtx({ credential: oauth }))).rejects.toBeInstanceOf(
      CredentialKindMismatch,
    );
    expect(transport.calls).toEqual([]);
  });

  test('a malformed stored field is a host bug, not a service error', async () => {
    const plugin = createGmailPlugin({ transport: fakeGmail() });
    const bad = connCtx({ credential: secret({ app_password: 'short' }) });
    const err = await plugin.discoverResources(bad).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UpstreamAuthError);
  });

  test('the caller’s signal and a session deadline reach the transport', async () => {
    const transport = fakeGmail();
    const controller = new AbortController();
    await createGmailPlugin({ transport }).discoverResources(
      connCtx({ signal: controller.signal }),
    );
    expect(transport.calls[0]).toMatchObject({
      op: 'session',
      options: { signal: controller.signal, timeoutMs: 60_000 },
    });
  });
});
// ─────────────────────────────────────────────────────────────────────────────
// Macro-actions
// ─────────────────────────────────────────────────────────────────────────────

describe('gmail actions', () => {
  const action = (id: string) => gmailPlugin.actions.find((a) => a.id === id);

  test('a send cannot be taken back ; a bulk read reaches the whole mailbox ; a sensitive label holds personal data', () => {
    expect(action('gmail.send-to')?.facts.reversibility).toBe('irreversible');
    expect(action('gmail.bulk-read')?.facts.blast).toBe('bulk');
    expect(action('gmail.read-sensitive-label')?.facts.data).toBe('pii');
  });

  test('no action is a catch-all', () => {
    expect(gmailPlugin.actions.map((a) => a.id)).not.toContain('gmail.uncategorized-write');
  });

  test('reads from the correspondents of a label start at 30 calls per minute', () => {
    expect(action('gmail.read-from')?.rateCeiling).toEqual({ calls: 30, windowSeconds: 60 });
  });
});

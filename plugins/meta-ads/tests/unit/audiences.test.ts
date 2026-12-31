/**
 * Meta Ads 3.1.0: a customer-list audience built from hashed emails (intent "Build a
 * customer-list audience from hashed emails"; spec meta-ads §5, §7). Each test restates an
 * acceptance criterion. No test calls Meta.
 */
import { describe, expect, it } from 'vitest';

import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import metaAdsPlugin, { EXAMPLE_ACCOUNT, EXAMPLE_BUSINESS } from '../../src/index.ts';
import {
  MEMBERS_DELAY_NOTE,
  MEMBERS_PER_CALL,
  MEMBER_SCHEMA,
  termsUrlOf,
} from '../../src/audiences.ts';
import { TOKEN_FIELD, TOOL } from '../../src/identity.ts';

const A = EXAMPLE_ACCOUNT.ref;
const AUDIENCE = '23850000000000001';
/** SHA-256 of mary@example.com, Meta's own worked example. */
const MARY = 'f1904cf1a9d73a55fa5de0ac823c4403ded71afd4c3248d00bdcd0866552bb79';
const OTHER = 'b'.repeat(64);
const HASH_SHAPE = /[0-9a-fA-F]{64}/;
const resources: readonly Resource[] = [EXAMPLE_BUSINESS, EXAMPLE_ACCOUNT];

const ctx = (fetch: typeof globalThis.fetch): ExecuteContext =>
  executeContextOf(metaAdsPlugin, {
    credential: { kind: 'api-key', fields: { [TOKEN_FIELD]: 'EAAtesttoken123' }, metadata: {} },
    fetch,
    resources,
  });
const run = async (tool: string, args: Record<string, unknown>, routes: MockRoute[] = []) => {
  const fetch = mockFetch(routes);
  const result = await metaAdsPlugin.execute(ctx(fetch), tool, { ad_account: A, ...args });
  const text = (result.content[0] as { text: string }).text;
  return { result, text, fetch };
};
const partsOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = metaAdsPlugin.parts(tool, { ad_account: A, ...args }, resources);
  return 'declined' in outcome ? { declined: outcome.declined } : outcome.parts;
};
const owned = (account = A): MockRoute => ({
  method: 'GET',
  url: new RegExp(`/${AUDIENCE}\\?fields=account_id`),
  body: { account_id: account, id: AUDIENCE },
});
const added: MockRoute = {
  method: 'POST',
  url: new RegExp(`/${AUDIENCE}/users$`),
  body: {
    audience_id: AUDIENCE,
    session_id: 9,
    num_received: 2,
    num_invalid_entries: 1,
    invalid_entry_samples: { ['b'.repeat(16)]: 'invalid' },
  },
};

describe('a customer-list audience, created on an ad account of the mission', () => {
  it('is created as its own action on that ad account, empty, and answers its id', async () => {
    expect(
      partsOf(TOOL.createCustomAudience, {
        name: 'Buyers',
        customer_file_source: 'USER_PROVIDED_ONLY',
      }),
    ).toEqual([{ type: 'account', resource: A, action: 'meta-ads.create-audience' }]);
    const { result, text, fetch } = await run(
      TOOL.createCustomAudience,
      { name: 'Buyers', description: 'Last year', customer_file_source: 'USER_PROVIDED_ONLY' },
      [{ method: 'POST', url: /\/act_1234567890\/customaudiences$/, body: { id: AUDIENCE } }],
    );
    expect(result.isError ?? false).toBe(false);
    expect(JSON.parse(text)).toMatchObject({ audience_id: AUDIENCE });
    const form = new URLSearchParams(fetch.calls[0]?.body ?? '');
    expect(Object.fromEntries(form)).toEqual({
      name: 'Buyers',
      subtype: 'CUSTOM',
      customer_file_source: 'USER_PROVIDED_ONLY',
      description: 'Last year',
    });
  });

  it('refuses a source Meta does not name', () => {
    expect(
      partsOf(TOOL.createCustomAudience, { name: 'Buyers', customer_file_source: 'SCRAPED' }),
    ).toMatchObject({ declined: expect.stringContaining('customer_file_source') as unknown });
  });
});

describe('members added as SHA-256 hashes', () => {
  it("are added as their own action, up to Meta's 10,000, with Meta's counts and the 24 h note", async () => {
    expect(partsOf(TOOL.addAudienceMembers, { audience_id: AUDIENCE, hashes: [MARY] })).toEqual([
      { type: 'account', resource: A, action: 'meta-ads.add-audience-members' },
    ]);
    const { text, fetch } = await run(
      TOOL.addAudienceMembers,
      { audience_id: AUDIENCE, hashes: [MARY, OTHER] },
      [owned(), added],
    );
    const sent = new URLSearchParams(fetch.calls[1]?.body ?? '').get('payload');
    expect(JSON.parse(sent ?? 'null')).toEqual({ schema: MEMBER_SCHEMA, data: [MARY, OTHER] });
    expect(MEMBER_SCHEMA).toBe('EMAIL_SHA256');
    expect(JSON.parse(text)).toEqual({
      audience_id: AUDIENCE,
      num_received: 2,
      num_invalid_entries: 1,
      invalid_entry_samples: { ['b'.repeat(16)]: 'invalid' },
      note: MEMBERS_DELAY_NOTE,
    });
    expect(MEMBERS_DELAY_NOTE).toMatch(/up to 24 hours/);

    const many = Array.from({ length: MEMBERS_PER_CALL }, () => MARY);
    expect(partsOf(TOOL.addAudienceMembers, { audience_id: AUDIENCE, hashes: many })).toEqual([
      { type: 'account', resource: A, action: 'meta-ads.add-audience-members' },
    ]);
    expect(
      partsOf(TOOL.addAudienceMembers, { audience_id: AUDIENCE, hashes: [...many, MARY] }),
    ).toMatchObject({ declined: expect.stringContaining('1 to 10000') as unknown });
  });

  it('refuses the whole call before Meta for a member that is not a hash, naming it by position only', async () => {
    for (const wrong of ['mary@example.com', MARY.slice(1), `${MARY}0`, ' '.repeat(64)]) {
      const outcome = partsOf(TOOL.addAudienceMembers, {
        audience_id: AUDIENCE,
        hashes: [MARY, wrong],
      });
      expect(outcome).toMatchObject({ declined: expect.stringContaining('hashes[1]') as unknown });
      const said = (outcome as { declined: string }).declined;
      expect(said).not.toContain(wrong.trim() === '' ? 'never' : wrong);
      expect(said).not.toMatch(HASH_SHAPE);
      expect(said).toMatch(/trim leading and trailing white space and lowercase/);
    }
    const { result, fetch } = await run(TOOL.addAudienceMembers, {
      audience_id: AUDIENCE,
      hashes: ['mary@example.com'],
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  it('refuses an uppercase hash with a hint to lowercase it, never fixing it', () => {
    const outcome = partsOf(TOOL.addAudienceMembers, {
      audience_id: AUDIENCE,
      hashes: [MARY.toUpperCase()],
    });
    const said = (outcome as { declined: string }).declined;
    expect(said).toMatch(/lowercase every hash and send the call again/);
    expect(said).not.toMatch(HASH_SHAPE);
  });

  it('refuses an audience of another ad account before anything is sent', async () => {
    const { result, text, fetch } = await run(
      TOOL.addAudienceMembers,
      { audience_id: AUDIENCE, hashes: [MARY] },
      [owned('5555555555'), added],
    );
    expect(result.isError).toBe(true);
    expect(text).toContain(`${AUDIENCE} does not belong to ad account ${A}`);
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
  });
});

describe("Meta's refusals of an audience, read for the owner", () => {
  const refusedWith = (subcode: number, message: string): MockRoute => ({
    method: 'POST',
    url: /\/(customaudiences|users)$/,
    status: 400,
    body: { error: { message, type: 'OAuthException', code: 200, error_subcode: subcode } },
  });

  it('says where the owner accepts the Custom Audience terms (per Meta docs, not verified live)', async () => {
    const fetch = mockFetch([refusedWith(1870090, 'Custom Audience Terms Not Accepted')]);
    const call = metaAdsPlugin.execute(ctx(fetch), TOOL.createCustomAudience, {
      ad_account: A,
      name: 'Buyers',
      customer_file_source: 'USER_PROVIDED_ONLY',
    });
    await expect(call).rejects.toThrow(termsUrlOf(A));
    expect(termsUrlOf(A)).toBe(
      'https://business.facebook.com/ads/manage/customaudiences/tos/?act=1234567890',
    );
  });

  it('says plainly when Meta refuses the schema, and that the audience was flagged', async () => {
    const schema = mockFetch([owned(), refusedWith(0, 'Invalid schema: EMAIL_SHA256')]);
    await expect(
      metaAdsPlugin.execute(ctx(schema), TOOL.addAudienceMembers, {
        ad_account: A,
        audience_id: AUDIENCE,
        hashes: [MARY],
      }),
    ).rejects.toThrow(
      /Meta refused the schema the members were sent under: this plugin sends "EMAIL_SHA256"/,
    );
    const flagged = mockFetch([owned(), refusedWith(1713230, 'Audience Upload Blocked')]);
    await expect(
      metaAdsPlugin.execute(ctx(flagged), TOOL.addAudienceMembers, {
        ad_account: A,
        audience_id: AUDIENCE,
        hashes: [MARY],
      }),
    ).rejects.toThrow(/flagged this audience/);
  });

  it('writes no hash into the error the host records, even when Meta echoes one', async () => {
    const fetch = mockFetch([owned(), refusedWith(0, `Bad entry ${MARY} near ${OTHER}`)]);
    const error = await metaAdsPlugin
      .execute(ctx(fetch), TOOL.addAudienceMembers, {
        ad_account: A,
        audience_id: AUDIENCE,
        hashes: [MARY, OTHER],
      })
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(error?.message).toContain('[hash]');
    expect(error?.message).not.toMatch(HASH_SHAPE);
  });
});

describe('no removal, no deletion', () => {
  it('offers no tool that removes a member or deletes an audience', () => {
    const names = metaAdsPlugin.tools.map((t) => t.name);
    expect(names.filter((n) => /remove|delete/.test(n) && /audience|member/.test(n))).toEqual([]);
  });
});

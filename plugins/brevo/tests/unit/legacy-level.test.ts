/**
 * A sending domain stored by Brevo 1.x has the level 'domain', which the gateway hands back as
 * its type until the next discovery writes 'sending-domain' (step 12; Refacto, 2026-12-21).
 * Until then it fails closed: the plugin knows it as neither a sending domain nor a list, so a
 * call that sends from it is declined and reaches no right of either.
 */
import { describe, expect, it } from 'vitest';

import type { Resource } from '@vaubaan/plugin-sdk';

import brevoDemo from '../../src/demo.ts';
import brevoPlugin, { partsOfBrevo, TOOL } from '../../src/index.ts';
import { kindOf } from '../../src/zones.ts';
import { demoResources } from '@vaubaan/plugin-sdk/testing';

const current = demoResources(brevoPlugin, brevoDemo);
const DOMAIN = 'mail.lumen.example';
/** The demo's account, with its sending domain as a 1.x row reads: type 'domain'. */
const legacy: Resource[] = current.map((r) =>
  r.ref === DOMAIN ? { ...r, type: 'domain', level: 'domain' } : r,
);
const body = { subject: 's', htmlContent: '<p>Hello there</p>' };

describe('a sending domain stored by Brevo 1.x, until the next discovery', () => {
  it('is read as neither a sending domain nor a list', () => {
    const row = legacy.find((r) => r.ref === DOMAIN)!;
    expect(kindOf(row)).toBeNull();
    // The same row with its declared type is a sending domain.
    expect(kindOf(current.find((r) => r.ref === DOMAIN)!)).toBe('domain');
  });

  it('declines a send from it: no part, so no right of a list or of a domain lets it through', () => {
    const outcome = partsOfBrevo(
      TOOL.sendEmail,
      { sender: { email: `hello@${DOMAIN}` }, to: [{ email: 'ines@clients.example' }], ...body },
      legacy,
    );
    expect(outcome).toHaveProperty('declined');
    expect(outcome).not.toHaveProperty('parts');
  });
});

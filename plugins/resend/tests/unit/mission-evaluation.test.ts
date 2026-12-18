/**
 * The whole decision, not the classifier alone : real catalog, real
 * classifier, and the engine's `evaluateCall` with the resolver the gateway
 * builds (`envResolverFor(mission resources, serviceLabelOnPath(plugin.paths))` — the exact
 * composition of `evaluateCallForMission` in `@vaubaan/gateway-core`).
 *
 * Pins two things the per-slice tests cannot see :
 *   - a send to an external-unbounded recipient needs its own risk, one id
 *     whatever the domain is labelled : Resend has no service label, so the
 *     owner's `staging` or `prod` qualifies nothing, and a mission sets what
 *     it accepts per label it holds ;
 *   - what a mission composed from macro-actions (risk model §4.6) allows
 *     and refuses, call by call — none needs the fallback to do its job.
 */
import { describe, expect, test } from 'vitest';

import {
  serviceLabelOnPath,
  type ServicePlugin,
  type Resource,
  type RiskId,
} from '@vaubaan/plugin-sdk';
import { envResolverFor, evaluateCall, policyFromMacroActions } from '@vaubaan/plugin-sdk/testing';

import { resendCatalog, resendPlugin } from '../../src/index.ts';

const { catalog, indexed } = resendCatalog;
/** The contract the gateway sees : this plugin's paths declare no service label. */
const plugin: ServicePlugin = resendPlugin;

const domain = (ref: string, env?: string): Resource => ({
  service: 'resend',
  ref,
  displayName: ref,
  ...(env === undefined ? {} : { env }),
  metadata: {
    kind: 'domain',
    domain_id: `dom_${ref}`,
    internal_domains: ['acme.com'],
    allowlist_domains: ['partner.com'],
    allowlist_addresses: [],
  },
});
const segment = (ref: string, env: string): Resource => ({
  service: 'resend',
  ref,
  displayName: ref,
  env,
  metadata: { kind: 'segment', segment_id: ref },
});

const prod = domain('notifications.acme.com', 'prod');
const staging = domain('staging.acme.dev', 'staging');
const dev = domain('dev.acme.dev', 'dev');
const unlabelled = domain('unlabelled.acme.com');
const newsletter = segment('seg_news', 'prod');
const mission: readonly Resource[] = [prod, staging, dev, unlabelled, newsletter];

const EXTERNAL = 'resend.send-email-external-unbounded';

/** Every id a mission could conceivably hold : the whole catalog, fallback included. */
const EVERYTHING: readonly RiskId[] = catalog.risks.map((r) => r.id);

type Verdict =
  | { readonly kind: 'allow'; readonly touched: readonly RiskId[] }
  | { readonly kind: 'deny'; readonly missing: readonly RiskId[] }
  | { readonly kind: 'classify-denied'; readonly reason: string };

function evaluate(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  accepted: readonly RiskId[],
  resources: readonly Resource[] = mission,
): Verdict {
  const outcome = plugin.classify(tool, args, resources);
  if ('denied' in outcome) return { kind: 'classify-denied', reason: outcome.denied };
  const decision = evaluateCall({
    executed_slices: outcome.slices,
    accepted_risks: new Set(accepted),
    catalog: indexed,
    envResolver: envResolverFor(resources, serviceLabelOnPath(plugin.paths)),
  });
  return decision.outcome === 'allowed'
    ? { kind: 'allow', touched: decision.risks_touched }
    : { kind: 'deny', missing: decision.missing_risks };
}

const email = (from: Resource, to: string) => ({ from: `bot@${from.ref}`, to: [to], subject: 's' });
const send = (from: Resource, to: string, accepted: readonly RiskId[]) =>
  evaluate('resend__send_email', email(from, to), accepted);
const batch = (from: Resource, to: string, accepted: readonly RiskId[]) =>
  evaluate('resend__send_batch_emails', { emails: [email(from, to)] }, accepted);

describe('resend — an external-unbounded send needs its own risk, whatever the domain is labelled', () => {
  const others = catalog.risks.map((r) => r.id).filter((id) => id !== EXTERNAL);

  test('from any domain : allowed when the risk is accepted, refused naming it otherwise', () => {
    for (const from of [prod, staging, dev, unlabelled]) {
      expect(send(from, 'x@evil.com', [EXTERNAL]), from.ref).toEqual({
        kind: 'allow',
        touched: [EXTERNAL],
      });
      expect(send(from, 'x@evil.com', others), from.ref).toEqual({
        kind: 'deny',
        missing: [EXTERNAL],
      });
      expect(batch(from, 'x@evil.com', [EXTERNAL, 'resend.send-batch']), from.ref).toEqual({
        kind: 'allow',
        touched: [EXTERNAL, 'resend.send-batch'],
      });
      expect(batch(from, 'x@evil.com', others), from.ref).toEqual({
        kind: 'deny',
        missing: [EXTERNAL],
      });
    }
  });

  test('one external recipient among internal ones is enough (to, cc, bcc)', () => {
    for (const field of ['to', 'cc', 'bcc'] as const) {
      const args = { ...email(prod, 'alice@acme.com'), [field]: ['alice@acme.com', 'x@evil.com'] };
      expect(evaluate('resend__send_email', args, others), field).toEqual({
        kind: 'deny',
        missing: [EXTERNAL],
      });
    }
  });

  test('a batch from two domains with external sends touches the one risk', () => {
    const emails = [email(staging, 'x@evil.com'), email(prod, 'y@evil.com')];
    expect(evaluate('resend__send_batch_emails', { emails }, others)).toEqual({
      kind: 'deny',
      missing: [EXTERNAL],
    });
    expect(evaluate('resend__send_batch_emails', { emails }, EVERYTHING).kind).toBe('allow');
  });

  test('internal and allow-listed sends need their own zone risk only, on any domain', () => {
    expect(send(prod, 'alice@acme.com', ['resend.send-email-internal'])).toEqual({
      kind: 'allow',
      touched: ['resend.send-email-internal'],
    });
    expect(send(unlabelled, 'bob@partner.com', ['resend.send-email-allowlist'])).toEqual({
      kind: 'allow',
      touched: ['resend.send-email-allowlist'],
    });
  });

  test('the catalog qualifies the risk by no label', () => {
    const entry = catalog.risks.find((r) => r.id === EXTERNAL)!;
    expect(entry.acceptable_in_envs).toBeUndefined();
  });
});

describe('resend — what a mission composed from macro-actions allows and refuses', () => {
  type TrustLevels = Parameters<typeof policyFromMacroActions>[1];
  /** The missions of the table : macro-actions ticked at a trust level, no environment given. */
  const MISSIONS: Readonly<Record<string, TrustLevels>> = {
    check: { 'look-around': 'careful', check: 'careful', contacts: 'careful' },
    'check and send': {
      'look-around': 'careful',
      check: 'careful',
      contacts: 'careful',
      send: 'careful',
    },
    campaign: {
      'look-around': 'trusting',
      check: 'trusting',
      contacts: 'trusting',
      send: 'trusting',
      campaign: 'trusting',
    },
    domains: {
      'look-around': 'careful',
      'check-domains': 'careful',
      domains: 'careful',
      add: 'careful',
    },
  };
  const missionRisks = (id: string): readonly RiskId[] =>
    policyFromMacroActions(resendPlugin, MISSIONS[id]!).map((e) => e.risk_id);
  const seg = { segment_id: 'seg_news' };

  /** One representative call per capability ; the same list is judged under every mission. */
  const CALLS: Readonly<Record<string, readonly [string, Readonly<Record<string, unknown>>]>> = {
    'read email status': ['resend__get_email', { id: 'em_1' }],
    'list domains': ['resend__list_domains', {}],
    'read domains': ['resend__get_domain', { domain: prod.ref }],
    'read broadcasts': ['resend__get_broadcast', { ...seg, id: 'brd_1' }],
    'read contacts': ['resend__list_contacts', {}],
    'send internal, one recipient': ['resend__send_email', email(prod, 'alice@acme.com')],
    'send internal, several recipients': [
      'resend__send_email',
      { ...email(prod, 'alice@acme.com'), cc: ['bob@acme.com'] },
    ],
    'send allow-listed': ['resend__send_email', email(prod, 'bob@partner.com')],
    'send external from prod': ['resend__send_email', email(prod, 'x@evil.com')],
    'send external from staging': ['resend__send_email', email(staging, 'x@evil.com')],
    'batch internal': [
      'resend__send_batch_emails',
      { emails: [email(prod, 'alice@acme.com'), email(prod, 'bob@partner.com')] },
    ],
    'batch external from staging': [
      'resend__send_batch_emails',
      { emails: [email(staging, 'x@evil.com')] },
    ],
    'write a contact': ['resend__create_contact', { email: 'new@example.com', ...seg }],
    'delete a segment': ['resend__delete_segment', seg],
    'draft a broadcast': [
      'resend__create_broadcast',
      { ...seg, from: `news@${prod.ref}`, subject: 'News' },
    ],
    'send a broadcast': [
      'resend__send_broadcast',
      { ...seg, id: 'brd_1', sender_domain: 'notifications.acme.com' },
    ],
    'delete a broadcast': ['resend__delete_broadcast', { ...seg, id: 'brd_1' }],
    'verify a domain': ['resend__verify_domain', { domain: prod.ref }],
    'update a domain': ['resend__update_domain', { domain: prod.ref, tls: 'enforced' }],
    'create a domain': ['resend__create_domain', { name: 'mail.acme.com' }],
  };

  // A domain's own read sits at the domain ("Check the domain"), apart from the listings.
  const READS = ['read email status', 'list domains', 'read broadcasts', 'read contacts'];
  const ALLOWED: Readonly<Record<string, readonly string[]>> = {
    check: READS,
    'check and send': [
      ...READS,
      'send internal, one recipient',
      'send internal, several recipients',
      'send allow-listed',
    ],
    campaign: [
      ...READS,
      'send internal, one recipient',
      'send internal, several recipients',
      'send allow-listed',
      'send external from prod',
      'send external from staging',
      'batch internal',
      'batch external from staging',
      'write a contact',
      'delete a segment',
      'draft a broadcast',
      'send a broadcast',
      'delete a broadcast',
    ],
    domains: [
      'read email status',
      'list domains',
      'read domains',
      'verify a domain',
      'update a domain',
      'create a domain',
    ],
  };

  test('the table covers every macro-action of the catalog', () => {
    const ticked = new Set(
      Object.values(MISSIONS).flatMap((trustLevels) => Object.keys(trustLevels)),
    );
    expect([...ticked].sort()).toEqual((catalog.macro_actions ?? []).map((a) => a.id).sort());
  });

  test.each(Object.keys(ALLOWED))('%s', (mission) => {
    const accepted = missionRisks(mission);
    const allowed = Object.entries(CALLS)
      .filter(([, [tool, args]]) => evaluate(tool, args, accepted).kind === 'allow')
      .map(([label]) => label);
    expect(allowed).toEqual(
      Object.keys(CALLS).filter((label) => ALLOWED[mission]!.includes(label)),
    );
    // Nothing is refused by the classifier : every refusal above is a risk the mission lacks.
    for (const [label, [tool, args]] of Object.entries(CALLS)) {
      expect(evaluate(tool, args, accepted).kind, label).not.toBe('classify-denied');
    }
  });

  test('at Careful, sending reaches no external-unbounded recipient, on any domain', () => {
    const accepted = policyFromMacroActions(resendPlugin, { send: 'careful' }).map(
      (e) => e.risk_id,
    );
    for (const from of [prod, staging, dev, unlabelled]) {
      expect(send(from, 'x@evil.com', accepted).kind, from.ref).toBe('deny');
      expect(batch(from, 'x@evil.com', accepted).kind, from.ref).toBe('deny');
    }
  });

  test('from Trusting, the external send is offered, and asks first', () => {
    for (const trust of ['trusting', 'autonomous'] as const) {
      const lines = policyFromMacroActions(resendPlugin, { send: trust });
      const external = lines.filter((e) => e.risk_id.endsWith('.send-email-external-unbounded'));
      expect(
        external.map((e) => [e.risk_id, e.gate]),
        trust,
      ).toEqual([[EXTERNAL, 'approval']]);
      const accepted = lines.map((e) => e.risk_id);
      for (const from of [prod, staging, unlabelled]) {
        expect(send(from, 'x@evil.com', accepted).kind, `${trust} ${from.ref}`).toBe('allow');
      }
    }
  });

  test('a single send touches its zone risk and nothing else — never the fallback', () => {
    expect(send(prod, 'alice@acme.com', EVERYTHING)).toEqual({
      kind: 'allow',
      touched: ['resend.send-email-internal'],
    });
    expect(
      evaluate(
        'resend__send_email',
        { ...email(prod, 'alice@acme.com'), cc: ['bob@partner.com'] },
        EVERYTHING,
      ),
    ).toEqual({ kind: 'allow', touched: ['resend.send-email-allowlist'] });
  });
});

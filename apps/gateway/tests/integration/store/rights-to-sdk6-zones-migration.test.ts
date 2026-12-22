/**
 * Migration 0083 — a 5.x zone list becomes a label of the correspondent or attendee type
 * (docs/handbook/plugin-sdk-6-porting.md, "Correspondents", "The migration"). One rule per entry
 * of the list read on the type's parent resources, never a webmail domain; the rights of the
 * zone's former ids, the strictest. Written only when the account's parents agree on the list
 * (no rule names a parent yet, risk model §16); picked by a mission only when each parent label
 * it picks with a right held one of the zone's. Brevo's send-from takes the most permissive of
 * its zones, and campaign-from is granted beside a campaign right.
 */
import { describe, expect, it } from 'vitest';

import { StoreBefore0083 } from '../../support/store/migration-0083';

const DAY = 86_400;

/** An Outlook account with a mailbox and a mailbox label holding it. */
function outlook(internal: unknown): StoreBefore0083 {
  return new StoreBefore0083()
    .account('ol', 'outlook')
    .root('ol-root', 'ol')
    .resource('ol-box', 'ol', 'mailbox', { internal_domains: internal })
    .label('ol-mail', 'ol', 'mail', 'mailbox');
}

describe('migration 0083: zone lists become labels', () => {
  it('writes the internal label with one rule per domain and the zone rights, picked by the mission', () => {
    const s = outlook(['acme.example', 'Corp.Example', 'gmail.com'])
      .right('ol-mail', 'outlook.send-to-zone-internal', 'approval', 4)
      .right('ol-mail', 'outlook.read-mailbox', 'auto', 100)
      .mission('m', 'ol')
      .pick('m', 'ol', 'ol-mail');
    s.migrate();
    const internal = s.labelNamed('ol', 'internal');
    expect(internal?.level).toBe('correspondent');
    expect(s.rulesOf(internal?.id ?? '')).toEqual([
      { field: 'domain', glob: 'acme.example' },
      { field: 'domain', glob: 'corp.example' },
    ]);
    expect(s.rightsOf(internal?.id ?? '')).toEqual([
      { risk: 'outlook.send-to', gate: 'approval', quota: 4, period: DAY },
    ]);
    // On the mailbox label the zone id tombe: the porting table says so.
    expect(s.rightsOf('ol-mail').map((r) => r.risk)).toEqual(['outlook.read-mailbox']);
    expect(s.picksOf('m', 'ol')).toContain(internal?.id);
  });

  it('writes no zone label when two mailboxes carry different lists, and its rights drop', () => {
    const s = outlook(['acme.example'])
      .resource('ol-box2', 'ol', 'mailbox', { internal_domains: ['other.example'] })
      .right('ol-mail', 'outlook.send-to-zone-internal');
    s.migrate();
    expect(s.labelNamed('ol', 'internal')).toBeUndefined();
  });

  it('writes it when both mailboxes carry the same list', () => {
    const s = outlook(['acme.example'])
      .resource('ol-box2', 'ol', 'mailbox', { internal_domains: ['acme.example'] })
      .right('ol-mail', 'outlook.send-to-zone-internal');
    s.migrate();
    expect(s.labelNamed('ol', 'internal')?.level).toBe('correspondent');
  });

  it('leaves out a mission picking a second mailbox label with rights but no zone right', () => {
    const s = outlook(['acme.example'])
      .label('ol-other', 'ol', 'other', 'mailbox')
      .right('ol-mail', 'outlook.send-to-zone-internal')
      .right('ol-other', 'outlook.read-mailbox')
      .mission('both', 'ol')
      .pick('both', 'ol', 'ol-mail')
      .pick('both', 'ol', 'ol-other')
      .mission('one', 'ol')
      .pick('one', 'ol', 'ol-mail');
    s.migrate();
    const internal = s.labelNamed('ol', 'internal')?.id;
    expect(s.picksOf('both', 'ol')).not.toContain(internal);
    expect(s.picksOf('one', 'ol')).toContain(internal);
  });

  it("gives brevo's send-from the most permissive of its zones and campaign-from beside a campaign right", () => {
    const s = new StoreBefore0083()
      .account('bv', 'brevo')
      .root('bv-root', 'bv')
      .resource('bv-dom', 'bv', 'domain', { internal_domains: ['acme.example'] })
      .label('bv-d', 'bv', 'news', 'domain')
      .label('bv-l', 'bv', 'subscribers', 'list')
      .right('bv-d', 'brevo.send-email-internal', 'approval', 5)
      .right('bv-d', 'brevo.send-email-external-unbounded', 'auto', 50)
      .right('bv-l', 'brevo.campaign-send', 'approval', 2)
      .mission('m', 'bv')
      .pick('m', 'bv', 'bv-d')
      .pick('m', 'bv', 'bv-l');
    s.migrate();
    expect(s.rightsOf('bv-d')).toEqual([
      { risk: 'brevo.campaign-from', gate: 'approval', quota: 2, period: DAY },
      { risk: 'brevo.send-from', gate: 'auto', quota: 50, period: DAY },
    ]);
    expect(s.rightsOf(s.labelNamed('bv', 'internal')?.id ?? '')).toEqual([
      { risk: 'brevo.send-to', gate: 'approval', quota: 5, period: DAY },
    ]);
  });
});

/**
 * The page of "add this label" (spec §3.4): a label of an account the mission does not hold says
 * its account joins, and a reader who does not reach the mission sees the yes they cannot send
 * and why, with the refusal still open to them.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { RequestView } from '@/app/(app)/waiting/request-view';
import type { LabelView } from '@/server/requests';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: () => undefined }),
}));

function labelView(overrides: Partial<LabelView> = {}): LabelView {
  return {
    sort: 'add-label',
    request: {
      id: 'req-label',
      sort: 'add-label',
      label: { id: 'label-far', name: 'far-label' },
      resource: null,
      reason: null,
      state: 'open',
      risk_id: null,
      risk_label: '',
      risks: [],
      actions: [],
      created_at: '2026-10-13T10:58:00.000Z',
      expires_at: '2026-10-14T10:58:00.000Z',
      decided_at: null,
      decision: null,
      url: 'https://gateway.example.com/r/req-label',
      mission: { id: 'mission-1', name: 'Reads staging' },
      tool: 'depot__read_item',
      call: null,
    },
    mission: { id: 'mission-1', name: 'Reads staging', state: 'active', period_seconds: null },
    asker: null,
    events: [],
    reason: null,
    account: { id: 'acc-far', name: 'Depot far' },
    account_joins: true,
    can_grant: true,
    call: {
      tool: 'depot__read_item',
      fingerprint: 'f'.repeat(64),
      arguments: { space: 'far' },
      arguments_erased: false,
      service_pages: [],
    },
    note: 'A yes adds this label to the mission.',
    ...overrides,
  };
}

const page = (view: LabelView, decided = false) =>
  renderToStaticMarkup(
    <RequestView
      view={view}
      viewerId="user-carol"
      now={new Date('2026-10-13T11:02:00.000Z')}
      rows={{}}
      decided={decided}
      problem={null}
    />,
  );

describe('the page of "add this label"', () => {
  it('says the label’s account joins the mission when the mission does not hold it', () => {
    const html = page(labelView());
    expect(html).toContain('data-testid="label-account-joins"');
    expect(html).toContain('The account “Depot far” joins the mission with it');
    expect(page(labelView({ account_joins: false }))).not.toContain('label-account-joins');
  });

  it('to a reader who does not reach the mission: the yes is shown disabled, one sentence says why, the refusal stays', () => {
    const html = page(labelView({ can_grant: false }));
    expect(html).toContain('data-testid="label-cannot-grant"');
    expect(html).toContain('Only a user of every account of the mission may add a label to it');
    const yes = html.slice(html.indexOf('data-testid="action-grant"'));
    expect(yes.slice(0, yes.indexOf('</form>'))).toMatch(/<button[^>]*disabled=""/);
    const no = html.slice(html.indexOf('data-testid="action-refuse"'));
    expect(no.slice(0, no.indexOf('</form>'))).not.toMatch(/\sdisabled=""/);
  });

  it('closed as moot: no longer needed, never “refused”, and no answer to give', () => {
    const view = labelView();
    const moot = labelView({
      request: {
        ...view.request,
        state: 'refused',
        decided_at: '2026-10-13T11:01:00.000Z',
        decision: { resolution: 'moot' },
      },
    });
    for (const html of [page(moot), page(moot, true)]) {
      expect(html).toMatch(/data-testid="request-state"[^>]*>[^<]*no longer needed/);
      expect(html).toContain('No longer needed: the mission already holds this label.');
      expect(html).not.toMatch(/>refused</);
      expect(html).not.toContain('data-testid="action-grant"');
    }
    expect(page(moot, true)).toContain('Nothing was added; the agent retries its call on its own.');
  });

  it('to a reader who reaches it: the yes can be sent, nothing more is said', () => {
    const html = page(labelView());
    expect(html).not.toContain('label-cannot-grant');
    const yes = html.slice(html.indexOf('data-testid="action-grant"'));
    expect(yes.slice(0, yes.indexOf('</form>'))).not.toMatch(/\sdisabled=""/);
  });
});

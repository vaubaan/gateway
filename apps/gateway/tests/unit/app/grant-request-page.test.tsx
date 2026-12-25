/**
 * The page of "grant this action" (spec §3.3 bis, §3.4): a call reaching several labels asks one
 * request listing each missing action in the label its part landed in; the page names every
 * label and action, and its one yes carries a right for each line.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { RequestView } from '@/app/(app)/waiting/request-view';
import type { GrantActionView, GrantLineView } from '@/server/requests';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: () => undefined }),
}));

function line(riskId: string, action: string, label: string): GrantLineView {
  return {
    action: { risk_id: riskId, label: action },
    facts: {
      label: { id: `label-${label}`, name: label, root: false },
      other_missions: [],
      right_now: null,
      defaults: { quota: 10, periodSeconds: 86_400, gate: 'auto' },
      periods: [3600, 86_400],
    },
  };
}

const READ_HEAD = line('github.read-code', 'Read code', 'work');
const WRITE_MAIN = line('github.branch-write', 'Write a branch', 'protected');

function grantView(
  lines: readonly GrantLineView[],
  decision: GrantActionView['request']['decision'] = null,
): GrantActionView {
  return {
    sort: 'grant-action',
    request: {
      id: 'req-grant',
      sort: 'grant-action',
      label: { id: 'label-work', name: 'work' },
      resource: null,
      reason: null,
      state: decision ? 'granted' : 'open',
      risk_id: 'github.read-code',
      risk_label: 'Read code',
      risks: [],
      actions: [],
      created_at: '2026-10-13T10:58:00.000Z',
      expires_at: '2026-10-14T10:58:00.000Z',
      decided_at: decision ? '2026-10-13T11:00:00.000Z' : null,
      decision,
      url: 'https://gateway.example.com/r/req-grant',
      mission: { id: 'mission-1', name: 'Build feat/x' },
      tool: 'github__merge_pull_request',
      call: null,
    },
    mission: { id: 'mission-1', name: 'Build feat/x', state: 'active', period_seconds: null },
    asker: null,
    reason: null,
    account: { id: 'acc-gh', name: 'acme/app' },
    lines,
  };
}

const page = (view: GrantActionView) =>
  renderToStaticMarkup(
    <RequestView
      view={view}
      viewerId="user-carol"
      now={new Date('2026-10-13T11:02:00.000Z')}
      rows={{}}
      decided={false}
      problem={null}
    />,
  );

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");

describe('the page of "grant this action"', () => {
  it('names every label and action a call reaching several labels asks for', () => {
    const html = page(grantView([READ_HEAD, WRITE_MAIN]));
    expect(text(html)).toContain('asks for 2 more actions');
    expect(text(html)).toContain(
      '“Read code” in “work”, “Write a branch” in “protected” of acme/app',
    );
    expect(html.match(/data-testid="grant-line"/g)).toHaveLength(2);
    expect(text(html)).toContain('Grant the 2 actions');
  });

  it('carries one right per line in its one yes: bare names for the first, suffixed after', () => {
    const html = page(grantView([READ_HEAD, WRITE_MAIN]));
    const yes = html.slice(
      html.indexOf('data-testid="action-grant"'),
      html.indexOf('data-testid="action-refuse"'),
    );
    for (const name of [
      'quota',
      'period_seconds',
      'gate',
      'quota_1',
      'period_seconds_1',
      'gate_1',
    ]) {
      expect(yes).toContain(`name="${name}"`);
    }
    expect(yes).not.toContain('name="quota_2"');
  });

  it('keeps the one-line page as it was', () => {
    const html = page(grantView([WRITE_MAIN]));
    expect(text(html)).toContain('asks for one more action');
    expect(text(html)).toContain('Grant “Write a branch” to “protected”');
    expect(html).not.toContain('name="quota_1"');
  });

  it('says what each line now allows once granted', () => {
    const html = page(
      grantView([READ_HEAD, WRITE_MAIN], {
        resolution: 'grant',
        lines: [
          {
            label_id: 'label-work',
            risk_id: 'github.read-code',
            quota: 5,
            period_seconds: 86_400,
            gate: 'auto',
          },
          {
            label_id: 'label-protected',
            risk_id: 'github.branch-write',
            quota: 2,
            period_seconds: 3600,
            gate: 'approval',
          },
        ],
      }),
    );
    const outcome = text(html.slice(html.indexOf('data-testid="grant-outcome"')));
    expect(outcome).toContain('The label “work” now allows “Read code”, 5');
    expect(outcome).toContain('The label “protected” now allows “Write a branch”, 2');
    expect(outcome).toContain('every mission holding those labels');
  });
});

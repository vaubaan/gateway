/**
 * The mission page's "Keys": each key lists its own expiry, "never expires" when it has
 * none, and a key past its expiry says so in place of its calls (intent
 * decide-once-what-an-agent-may-risk-on-my-account: "the mission page lists each token's
 * expiry").
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui/Toast';
import { MissionActsProvider } from '@/app/(app)/missions/[id]/mission-actions';
import { TeamSection } from '@/app/(app)/missions/[id]/team-section';
import type { MissionTokens, TokenView } from '@/server/missions/token-service';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

const NOW = '2026-12-14T10:00:00.000Z';

function token(id: string, name: string, expiresAt: string | null): TokenView {
  return {
    id,
    prefix: `p${id}`,
    name,
    created_at: '2026-12-01T10:00:00.000Z',
    created_by: 'ada@example.com',
    last_used_at: null,
    expires_at: expiresAt,
  };
}

const TEAM: MissionTokens = {
  mission: { id: 'm1', name: 'Ship it' },
  tokens: [
    token('1', 'key of ada@example.com', null),
    token('2', 'Bob laptop', '2026-12-12T10:00:00.000Z'),
    token('3', 'CI runner', '2027-03-01T10:00:00.000Z'),
  ],
  issuable: true,
  prepared_active: 0,
};

const html = renderToStaticMarkup(
  <ToastProvider>
    <MissionActsProvider team={TEAM} kit={null}>
      <TeamSection team={TEAM} calls={[]} period="today" now={NOW} />
    </MissionActsProvider>
  </ToastProvider>,
);

/** The text of every element carrying `data-testid="<id>"`, in order. */
const marked = (id: string) =>
  [...html.matchAll(new RegExp(`data-testid="${id}"[^>]*>(.*?)</span>`, 'g'))].map(([, inner]) =>
    (inner ?? '').replace(/<[^>]+>/g, ''),
  );

describe('the keys of a mission', () => {
  it("lists each key's own expiry, 'never expires' when it has none", () => {
    expect(marked('key-expiry')).toEqual(['never expires', 'expired 12 Dec', 'expires 1 Mar 2027']);
  });

  it('says a key past its expiry is refused, in place of its calls', () => {
    expect(marked('key-expired')).toEqual(['key expired 12 Dec · refused until replaced']);
  });
});

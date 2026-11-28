import { describe, expect, it } from 'vitest';

import { MemorySessionStore } from '../compose/memory';
import { NOTICE_TTL_MS, NoticeStore } from './store';

describe('NoticeStore — one-time notices', () => {
  const notice = { tone: 'success' as const, title: 'Connected', lines: ['3 resources'] };

  it('is read once, by the web session it was written for', async () => {
    const store = new NoticeStore(new MemorySessionStore());
    const id = await store.put('session-1', notice);
    expect(await store.take('session-2', id)).toBeNull();
    expect(await store.take('session-1', id)).toEqual(notice);
    expect(await store.take('session-1', id)).toBeNull();
  });

  it('ignores a malformed or expired id', async () => {
    let now = 0;
    const store = new NoticeStore(new MemorySessionStore(() => now));
    const id = await store.put('session-1', notice);
    expect(await store.take('session-1', 'x')).toBeNull();
    expect(await store.take('session-1', undefined)).toBeNull();
    now = NOTICE_TTL_MS + 1;
    expect(await store.take('session-1', id)).toBeNull();
  });
});

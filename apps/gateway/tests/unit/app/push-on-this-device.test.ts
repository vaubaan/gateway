/**
 * "This device" on Settings → Notifications reads what the browser it runs in can do
 * (`readPushState`, from `navigator` and `window`) and says it in one sentence: an iPhone
 * whose page is not opened from the Home Screen is told to install the interface first, a
 * browser without the Push API is told it cannot; neither is offered "Subscribe". The
 * browser is stated here as globals; the state table alone is
 * `src/lib/notifications/push-client.test.ts`, the subscription posted from a real page
 * `tests/e2e/notifications.spec.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readPushState } from '@/lib/notifications/push-client';
import { NOTIFICATION_WORDS } from '@/lib/vocabulary';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** A browser as `readPushState` reads it: a service worker container, and what `window` holds. */
function browser(options: { userAgent: string; standalone?: boolean; pushManager: boolean }): void {
  vi.stubGlobal('navigator', {
    userAgent: options.userAgent,
    maxTouchPoints: options.userAgent.includes('iPhone') ? 5 : 0,
    ...(options.standalone === undefined ? {} : { standalone: options.standalone }),
    serviceWorker: { getRegistration: async () => undefined },
  });
  const notification = { permission: 'default' };
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('window', {
    Notification: notification,
    ...(options.pushManager ? { PushManager: class {} } : {}),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('what this device can do, read from the browser', () => {
  it('an iPhone not opened from the Home Screen is told to install the interface first', async () => {
    browser({ userAgent: IPHONE_UA, standalone: false, pushManager: true });
    expect(await readPushState([])).toBe('install-first');
    expect(NOTIFICATION_WORDS.installFirst).toContain('Add to Home Screen');
    // Opened from the Home Screen, the same iPhone may subscribe.
    browser({ userAgent: IPHONE_UA, standalone: true, pushManager: true });
    expect(await readPushState([])).toBe('available');
  });

  it('a browser without push is told so in one sentence', async () => {
    browser({ userAgent: CHROME_UA, pushManager: false });
    expect(await readPushState([])).toBe('unsupported');
    expect(NOTIFICATION_WORDS.unsupported).toBe('This browser cannot receive notifications.');
    browser({ userAgent: CHROME_UA, pushManager: true });
    expect(await readPushState([])).toBe('available');
  });
});

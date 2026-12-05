/**
 * The capture tool's list of pages (`tests/capture/routes.ts`) is the console's: every page of
 * the app is either captured or left out with its reason, and the tool opens no path the app
 * does not have as a page (a route handler can act on a GET). Handbook screen-capture.
 */
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { LOGIN_ERROR_CODES } from '../../../src/server/auth/errors';
import { LEFT_OUT, matchRoute, mayRequest, ROUTES, screenKey } from '../../capture/routes';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/app');

/** Every `page.tsx` of the app, as a pattern: route groups dropped, `[x]` written `:x`. */
function pagePatterns(dir: string = APP): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...pagePatterns(path));
    else if (name === 'page.tsx') {
      const segments = relative(APP, dir)
        .split('/')
        .filter((s) => s !== '' && !/^\(.*\)$/.test(s))
        .map((s) => s.replace(/^\[(.+)\]$/, ':$1'));
      found.push(`/${segments.join('/')}`);
    }
  }
  return found;
}

/** `:id` and `:service` are the same pattern to the tool. */
const shape = (pattern: string): string => pattern.replace(/:[^/]+/g, ':x');

describe('the capture opens the console pages and nothing else', () => {
  const pages = pagePatterns();
  const listed = new Set(ROUTES.map((r) => shape(r.pattern)));

  it('finds the pages of the app', () => {
    expect(pages.length).toBeGreaterThan(30);
  });

  it('captures every page of the app, or says why it leaves it out', () => {
    const missing = pages.filter((p) => !listed.has(shape(p)) && !(p in LEFT_OUT));
    expect(missing).toEqual([]);
  });

  it('names no pattern that is not a page of the app, apart from the pages that do not exist', () => {
    const shapes = new Set(pages.map(shape));
    const unknown = ROUTES.filter(
      (r) =>
        !shapes.has(shape(r.pattern)) &&
        !['/missions/not-a-mission', '/not-a-page'].includes(r.pattern),
    ).map((r) => r.pattern);
    expect(unknown).toEqual([]);
  });

  it('never matches a route handler that acts on a GET', () => {
    for (const path of [
      '/auth/login',
      '/auth/logout',
      '/connections/callback/github',
      '/oauth/loopback',
      '/r/abc',
      '/missions/abc/claude-desktop.mcpb',
      '/reference/github/connect/guide.png',
      '/admin/identity-provider/idp/test',
      '/api/requests',
    ]) {
      expect(matchRoute(path), path).toBeNull();
    }
  });

  it('lets a page load its static files and other pages, and refuses every other GET', () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/favicon.ico',
      '/missions',
      '/accounts/abc',
    ]) {
      expect(mayRequest(path), path).toBe(true);
    }
    for (const path of [
      '/auth/logout',
      '/connections/callback/github',
      '/oauth/loopback',
      '/r/abc',
      '/missions/abc/claude-desktop.mcpb',
      '/admin/identity-provider/idp/test',
      '/api/requests',
      '/api/accounts/refresh',
    ]) {
      expect(mayRequest(path), path).toBe(false);
    }
  });

  it('prefers a literal segment to a parameter', () => {
    expect(matchRoute('/missions/new')?.pattern).toBe('/missions/new');
    expect(matchRoute('/accounts/new/github')?.pattern).toBe('/accounts/new/:service');
    expect(matchRoute('/accounts/abc/share')?.pattern).toBe('/accounts/:id/share');
  });

  it('keeps only the search parameters that make a distinct screen', () => {
    const route = matchRoute('/activity/record')!;
    expect(screenKey(new URL('https://g.example/activity/record?open=7&page=2'), route)).toBe(
      '/activity/record?open=7',
    );
    const home = matchRoute('/')!;
    expect(screenKey(new URL('https://g.example/?notice=x'), home)).toBe('/');
  });

  it('keeps the parameters of a state written in the address, and opens every sign-in error', () => {
    const login = matchRoute('/login')!;
    expect(screenKey(new URL('https://g.example/login?error=login-expired&x=1'), login)).toBe(
      '/login?error=login-expired',
    );
    expect(login.states).toEqual(LOGIN_ERROR_CODES.map((code) => `error=${code}`));
    const removed = matchRoute('/admin/identity-provider')!;
    expect(
      screenKey(new URL('https://g.example/admin/identity-provider?removed=a&people=2'), removed),
    ).toBe('/admin/identity-provider?removed=a&people=2');
  });
});

/**
 * What the capture tool may open: the console's pages, named by the pattern of their path
 * (`apps/gateway/src/app/**\/page.tsx`), and nothing else. A link the crawler finds is followed
 * only when its path matches one of these patterns, so it never reaches a route handler that
 * acts on a GET (`/auth/*`, `/connections/*`, `/oauth/*`, `/r/*`, a download).
 *
 * A new page of the console joins this list (`capture-routes.test.ts` holds it against the
 * pages of the app).
 */
import { LOGIN_ERROR_CODES } from '../../src/server/auth/errors';
import { INSTALL_WORDS } from '../../src/lib/vocabulary/settings';

/** One console page. `:x` stands for one path segment. */
export interface RoutePattern {
  /** The path pattern, as the app's folders spell it with `[x]` written `:x`. */
  readonly pattern: string;
  /** Who reaches it: a signed-in person, or anybody (the sign-in pages). */
  readonly audience: 'signed-in' | 'public';
  /** How many distinct paths of this pattern to capture (`Infinity`: all, as one per plugin). */
  readonly limit: number;
  /** Search parameters that make a distinct screen of the page (others are dropped). */
  readonly keep?: readonly string[];
  /** Opened directly, without a link leading there: a static page, or a public one. */
  readonly seed?: string;
  /**
   * States the page draws from its address: a form's result the server writes in its redirect
   * (`error=login-expired`). Each is opened once, on the first path of the pattern; its
   * parameters are kept.
   */
  readonly states?: readonly string[];
}

/** Each code, as the search string `<name>=<code>`. */
const each = (name: string, codes: readonly string[]): string[] =>
  codes.map((code) => `${name}=${code}`);

const EACH = Number.POSITIVE_INFINITY;
/** Missions, accounts, requests: enough to see their states without capturing hundreds. */
const SOME = 12;

export const ROUTES: readonly RoutePattern[] = [
  // Signed in.
  { pattern: '/', audience: 'signed-in', limit: 1, seed: '/' },
  { pattern: '/waiting', audience: 'signed-in', limit: 1, seed: '/waiting' },
  {
    pattern: '/waiting/:id',
    audience: 'signed-in',
    limit: SOME,
    states: [
      'decided=1',
      ...each('problem', ['invalid-amount', 'invalid-expiry', 'mission-expired', 'limit-reached']),
    ],
  },
  { pattern: '/missions', audience: 'signed-in', limit: 1, seed: '/missions' },
  { pattern: '/missions/new', audience: 'signed-in', limit: 1, seed: '/missions/new' },
  { pattern: '/missions/:id', audience: 'signed-in', limit: SOME },
  { pattern: '/missions/:id/edit', audience: 'signed-in', limit: SOME },
  { pattern: '/missions/:id/activity', audience: 'signed-in', limit: SOME },
  { pattern: '/accounts', audience: 'signed-in', limit: 1, seed: '/accounts' },
  { pattern: '/accounts/new', audience: 'signed-in', limit: 1, seed: '/accounts/new' },
  {
    pattern: '/accounts/new/:service',
    audience: 'signed-in',
    limit: EACH,
    // `INSTALL_PROBLEM_PARAM` of `server/plugins/handlers.ts`, a module too heavy to import here.
    states: each('install_problem', ['archive-invalid']),
  },
  { pattern: '/accounts/:id', audience: 'signed-in', limit: EACH },
  { pattern: '/accounts/:id/share', audience: 'signed-in', limit: SOME },
  { pattern: '/activity', audience: 'signed-in', limit: 1, seed: '/activity' },
  { pattern: '/activity/timeline', audience: 'signed-in', limit: 1, seed: '/activity/timeline' },
  {
    pattern: '/activity/record',
    audience: 'signed-in',
    limit: 4,
    keep: ['open'],
    seed: '/activity/record',
  },
  { pattern: '/reference', audience: 'signed-in', limit: 1, seed: '/reference' },
  { pattern: '/reference/:id', audience: 'signed-in', limit: EACH },
  { pattern: '/settings', audience: 'signed-in', limit: 1, seed: '/settings' },
  {
    pattern: '/settings/notifications',
    audience: 'signed-in',
    limit: 1,
    seed: '/settings/notifications',
  },
  { pattern: '/settings/security', audience: 'signed-in', limit: 1, seed: '/settings/security' },
  { pattern: '/design', audience: 'signed-in', limit: 1, seed: '/design' },
  // Signed in, an administrator (the others are sent away: the capture says so).
  { pattern: '/admin', audience: 'signed-in', limit: 1, seed: '/admin' },
  { pattern: '/admin/users', audience: 'signed-in', limit: 1, seed: '/admin/users' },
  { pattern: '/admin/groups', audience: 'signed-in', limit: 1, seed: '/admin/groups' },
  {
    pattern: '/admin/identity-provider',
    audience: 'signed-in',
    limit: 1,
    seed: '/admin/identity-provider',
    // The name of a sign-in provider: what the server writes after the act.
    states: ['saved=1', 'enabled=example', 'disabled=example', 'removed=example&people=2'],
  },
  {
    pattern: '/admin/identity-provider/new',
    audience: 'signed-in',
    limit: EACH,
    // One form per kind of provider: Google, Entra ID, GitHub, any OpenID Connect, local.
    keep: ['kind'],
    seed: '/admin/identity-provider/new',
  },
  { pattern: '/admin/identity-provider/:id', audience: 'signed-in', limit: SOME },
  {
    pattern: '/admin/plugins',
    audience: 'signed-in',
    limit: 1,
    seed: '/admin/plugins',
    states: [
      ...each('done', Object.keys(INSTALL_WORDS.done)),
      ...each('problem', Object.keys(INSTALL_WORDS.problems)),
    ],
  },
  {
    pattern: '/admin/plugins/catalog',
    audience: 'signed-in',
    limit: 1,
    seed: '/admin/plugins/catalog',
  },
  { pattern: '/admin/telemetry', audience: 'signed-in', limit: 1, seed: '/admin/telemetry' },
  { pattern: '/admin/encryption', audience: 'signed-in', limit: 1, seed: '/admin/encryption' },
  {
    pattern: '/admin/first-administrator',
    audience: 'signed-in',
    limit: 1,
    seed: '/admin/first-administrator',
  },
  // A page that does not exist, inside the console.
  {
    pattern: '/missions/not-a-mission',
    audience: 'signed-in',
    limit: 1,
    seed: '/missions/not-a-mission',
  },

  // Anybody: opened in a browser that holds no session.
  {
    pattern: '/login',
    audience: 'public',
    limit: 1,
    seed: '/login',
    states: each('error', LOGIN_ERROR_CODES),
  },
  {
    pattern: '/login/elsewhere',
    audience: 'public',
    limit: 1,
    keep: ['outcome'],
    seed: '/login/elsewhere?outcome=done',
    states: each('outcome', ['pending', 'expired', 'not-invited']),
  },
  {
    pattern: '/sign-in-account/create',
    audience: 'public',
    limit: 1,
    seed: '/sign-in-account/create',
  },
  {
    pattern: '/sign-in-account/forgot',
    audience: 'public',
    limit: 1,
    seed: '/sign-in-account/forgot',
  },
  { pattern: '/welcome', audience: 'public', limit: 1, seed: '/welcome' },
  { pattern: '/admin/bootstrap', audience: 'public', limit: 1, seed: '/admin/bootstrap' },
  { pattern: '/admin/recover', audience: 'public', limit: 1, seed: '/admin/recover' },
  { pattern: '/not-a-page', audience: 'public', limit: 1, seed: '/not-a-page' },
];

/**
 * Pages of the app the tool leaves out on purpose, with why. Listed so that the test can
 * tell a forgotten page from a refused one.
 */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  '/admin/identity-provider/:id/test': 'runs a real sign-in against the provider',
  '/login/code': 'reachable only in the middle of a sign-in by code',
  '/login/second-factor': 'reachable only in the middle of a sign-in',
  '/sign-in-account/reset': 'reachable only with the link of a reset mail',
};

/** Static files a page loads: the build's bundles, fonts and pictures. */
const STATIC_FILE = /\.(css|js|mjs|map|woff2?|ttf|png|svg|ico|jpe?g|webp|gif|avif|webmanifest)$/;

/**
 * Whether a page may make a same-origin `GET` to `pathname`: a console page of `ROUTES` (a
 * document, or its React Server Components payload), or a static file. Anything else, an API,
 * a route handler that acts on a `GET` (sign-in, an OAuth callback, `/r/*`, a download), is
 * refused by the capture's browser, whatever pressed it.
 */
export function mayRequest(pathname: string): boolean {
  if (pathname.startsWith('/_next/')) return true;
  if (STATIC_FILE.test(pathname)) return true;
  return matchRoute(pathname) !== null;
}

/** The pattern a path matches, or null when the tool must not open it. */
export function matchRoute(pathname: string): RoutePattern | null {
  const segments = pathname.split('/').filter(Boolean);
  // A literal pattern wins over one with a parameter (`/missions/new` over `/missions/:id`).
  let best: { route: RoutePattern; literals: number } | null = null;
  for (const route of ROUTES) {
    const parts = route.pattern.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    let literals = 0;
    const fits = parts.every((part, i) => {
      if (part.startsWith(':')) return segments[i] !== '';
      literals += 1;
      return part === segments[i];
    });
    if (fits && (best === null || literals > best.literals)) best = { route, literals };
  }
  return best?.route ?? null;
}

/** The path and the kept search parameters: what makes a screen distinct. */
export function screenKey(url: URL, route: RoutePattern): string {
  const kept = new URLSearchParams();
  const names = new Set([
    ...(route.keep ?? []),
    ...(route.states ?? []).flatMap((state) => [...new URLSearchParams(state).keys()]),
  ]);
  for (const name of names) {
    const value = url.searchParams.get(name);
    if (value !== null) kept.set(name, value);
  }
  const query = kept.toString();
  return query ? `${url.pathname}?${query}` : url.pathname;
}

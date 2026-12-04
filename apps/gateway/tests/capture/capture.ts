/**
 * The capture itself: open the console's pages in a browser, read-only, and keep a picture
 * of each at each width and theme, with an index (handbook screen-capture).
 *
 * Read-only is held by the browser, not by good intentions: every request but a GET or a
 * HEAD is refused before it leaves (the refused ones are written in the index, so a page that
 * tries to write on load is named), a request to another origin is refused, and the crawler
 * follows only the paths of `ROUTES`. What a page's own server code does on a GET is the
 * gateway's: no page of the console writes on a read (checked against the demo's store,
 * handbook screen-capture).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from '@playwright/test';

import {
  DIALOGS,
  matchRoute,
  ROUTES,
  screenKey,
  type DialogOpener,
  type RoutePattern,
} from './routes';

export type Theme = 'light' | 'dark';

export interface CaptureOptions {
  /** The gateway's origin, `https://gateway.example.com` or `http://localhost:3210`. */
  readonly origin: string;
  /** Playwright storage state holding the person's session; null captures the public pages only. */
  readonly storageState: string | null;
  readonly widths: readonly number[];
  readonly themes: readonly Theme[];
  /** Where the pictures and the index go. */
  readonly outDir: string;
  /** Keep a video of each pass (one per width and theme), for a demo. */
  readonly video: boolean;
  /** Only the patterns that match (a substring of the pattern), for a quick run. */
  readonly only: string | null;
  readonly log: (line: string) => void;
}

/** One picture, as the index lists it. */
export interface Shot {
  readonly file: string;
  readonly pattern: string;
  readonly path: string;
  /** The page whose link led here; null for a page opened directly. */
  readonly from: string | null;
  /** Where the browser ended: another path when the page sent it away (`/login`, `/`). */
  readonly landed: string;
  readonly status: number | null;
  readonly title: string;
  readonly dialog: string | null;
  readonly width: number;
  readonly theme: Theme;
  readonly audience: RoutePattern['audience'];
  /** Requests the page tried that the capture refused (method and path). */
  readonly refused: readonly string[];
  /** Errors the page wrote on its console. */
  readonly errors: readonly string[];
}

const HEIGHT = 900;

/** `/missions/abc/edit` → `missions-abc-edit`; `/` → `home`. */
function slug(key: string): string {
  const base = key
    .replace(/^\//, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return (base || 'home').slice(0, 120);
}

/** A context that refuses every write and every other origin, and notes what it refused. */
async function readOnlyContext(
  browser: Browser,
  options: CaptureOptions,
  theme: Theme,
  width: number,
  videoDir: string | null,
  refused: string[],
): Promise<BrowserContext> {
  const origin = new URL(options.origin);
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    colorScheme: theme,
    ...(options.storageState ? { storageState: options.storageState } : {}),
    ...(videoDir ? { recordVideo: { dir: videoDir, size: { width, height: HEIGHT } } } : {}),
    // Push would ask a permission and post a subscription: neither is wanted here.
    serviceWorkers: 'block',
  });
  // The person's choice of theme is a cookie of the gateway (`vaubaan_theme`); set it to the
  // pass's theme for this browser only.
  await context.addCookies([
    { name: 'vaubaan_theme', value: theme, url: origin.origin, sameSite: 'Lax' },
  ]);
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const sameOrigin = url.origin === origin.origin;
    if (!sameOrigin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) {
      refused.push(`${method} ${url.origin} (another origin)`);
      await route.abort('blockedbyclient');
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      refused.push(`${method} ${url.pathname}`);
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return context;
}

/** Opens a path and waits until it is drawn with its fonts. */
async function open(page: Page, origin: string, path: string): Promise<number | null> {
  const response = await page.goto(new URL(path, origin).href, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return response?.status() ?? null;
}

/** The page's main heading, or its document title. */
async function titleOf(page: Page): Promise<string> {
  const h1 = page.locator('h1').first();
  if ((await h1.count()) > 0) return (await h1.innerText()).trim().slice(0, 200);
  return (await page.title()).trim();
}

/** The same-origin paths a page links to that the tool may open. */
async function linksOf(page: Page, origin: string): Promise<URL[]> {
  const hrefs = await page.$$eval('a[href]', (anchors) =>
    anchors.map((a) => (a as HTMLAnchorElement).href),
  );
  const found: URL[] = [];
  for (const href of hrefs) {
    let url: URL;
    try {
      url = new URL(href, origin);
    } catch {
      continue;
    }
    if (url.origin !== new URL(origin).origin) continue;
    if (matchRoute(url.pathname) === null) continue;
    found.push(url);
  }
  return found;
}

/** A screen to take: a path and the pattern it matched. */
interface Target {
  readonly key: string;
  readonly route: RoutePattern;
  readonly from: string | null;
}

/**
 * Walks the console from its static pages, following the links whose path the tool may
 * open, up to each pattern's limit. Done once, at the first width: the paths do not depend
 * on it.
 */
async function discover(
  page: Page,
  options: CaptureOptions,
  audience: RoutePattern['audience'],
): Promise<Target[]> {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const targets: Target[] = [];
  const queue: string[] = [];

  const consider = (url: URL, from: string | null): void => {
    const route = matchRoute(url.pathname);
    if (!route || route.audience !== audience) return;
    if (options.only && !route.pattern.includes(options.only)) return;
    const key = screenKey(url, route);
    if (seen.has(key)) return;
    const count = counts.get(route.pattern) ?? 0;
    if (count >= route.limit) return;
    seen.add(key);
    counts.set(route.pattern, count + 1);
    targets.push({ key, route, from });
    queue.push(key);
  };

  for (const route of ROUTES) {
    if (route.seed) consider(new URL(route.seed, options.origin), null);
  }
  // Public pages are not crawled: their links lead to a sign-in.
  if (audience === 'public') return targets;

  while (queue.length > 0) {
    const key = queue.shift()!;
    await open(page, options.origin, key);
    for (const url of await linksOf(page, options.origin)) consider(url, key);
  }
  options.log(`  ${targets.length} screens found`);
  return targets;
}

/**
 * Presses the button that opens `dialog`, takes the dialog and leaves it open for the caller to
 * close. Only a button whose name is exactly the opener's, and never a submit button.
 */
async function openDialog(
  page: Page,
  options: CaptureOptions,
  folder: string,
  name: string,
  dialog: DialogOpener,
): Promise<{ file: string; title: string; dialog: string } | null> {
  const button = page.getByRole('button', { name: dialog.button, exact: true }).first();
  if ((await button.count()) === 0 || !(await button.isVisible())) return null;
  if ((await button.getAttribute('type')) === 'submit') {
    throw new Error(`"${dialog.button}" is a submit button: not pressed`);
  }
  await button.click({ timeout: 5_000 });
  const shown = page.getByRole('dialog').first();
  await shown.waitFor({ state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(300);
  const file = join(folder, `${name}--${dialog.name}.png`);
  // The window only: a dialog and its backdrop are fixed to it, not to the page.
  await page.screenshot({ path: join(options.outDir, file) });
  const heading = await shown
    .getByRole('heading')
    .first()
    .innerText({ timeout: 2_000 })
    .catch(() => dialog.name);
  return { file, title: heading.trim(), dialog: dialog.name };
}

/** Takes every target at one width and theme; returns what it took. */
async function pass(
  browser: Browser,
  options: CaptureOptions,
  audience: RoutePattern['audience'],
  targets: readonly Target[] | null,
  width: number,
  theme: Theme,
): Promise<{ shots: Shot[]; targets: readonly Target[] }> {
  const folder = `${audience}-${width}-${theme}`;
  const dir = join(options.outDir, folder);
  mkdirSync(dir, { recursive: true });
  const refused: string[] = [];
  const context = await readOnlyContext(
    browser,
    { ...options, storageState: audience === 'public' ? null : options.storageState },
    theme,
    width,
    options.video ? join(options.outDir, 'video', folder) : null,
    refused,
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 300));
  });

  const list = targets ?? (await discover(page, options, audience));
  const shots: Shot[] = [];
  for (const target of list) {
    refused.length = 0;
    errors.length = 0;
    const name = slug(target.key);
    const base = {
      pattern: target.route.pattern,
      path: target.key,
      from: target.from,
      width,
      theme,
      audience,
    };
    let status: number | null = null;
    let landed = target.key;
    let title = '';
    try {
      status = await open(page, options.origin, target.key);
      const at = new URL(page.url());
      landed = `${at.pathname}${at.search}`;
      const file = join(folder, `${name}.png`);
      await page.screenshot({ path: join(options.outDir, file), fullPage: true });
      title = await titleOf(page);
      shots.push({
        ...base,
        file,
        landed,
        status,
        title,
        dialog: null,
        refused: [...refused],
        errors: [...errors],
      });
    } catch (err) {
      // One page that fails is named in the index; the others are still taken.
      options.log(
        `  ${target.key}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
      );
      shots.push({
        ...base,
        file: '',
        landed,
        status,
        title,
        dialog: null,
        refused: [...refused],
        errors: [...errors, 'not captured'],
      });
      continue;
    }
    for (const dialog of DIALOGS.filter((d) => d.pattern === target.route.pattern)) {
      refused.length = 0;
      try {
        const shot = await openDialog(page, options, folder, name, dialog);
        if (shot)
          shots.push({
            ...base,
            ...shot,
            landed,
            status,
            refused: [...refused],
            errors: [...errors],
          });
      } catch (err) {
        options.log(
          `  ${target.key} (${dialog.name}): ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
        );
      }
      await page.keyboard.press('Escape').catch(() => undefined);
    }
  }
  await context.close();
  return { shots, targets: list };
}

/** Runs every pass and writes the index (`index.json`, `index.md`). */
export async function capture(browser: Browser, options: CaptureOptions): Promise<Shot[]> {
  mkdirSync(options.outDir, { recursive: true });
  const audiences: RoutePattern['audience'][] = options.storageState
    ? ['public', 'signed-in']
    : ['public'];
  const shots: Shot[] = [];
  for (const audience of audiences) {
    let targets: readonly Target[] | null = null;
    for (const theme of options.themes) {
      for (const width of options.widths) {
        options.log(`${audience} · ${width} px · ${theme}`);
        const done = await pass(browser, options, audience, targets, width, theme);
        targets = done.targets;
        shots.push(...done.shots);
        // Written after each pass: a run stopped halfway keeps what it took.
        writeIndex(options, shots);
      }
    }
  }
  writeIndex(options, shots);
  return shots;
}

function writeIndex(options: CaptureOptions, shots: readonly Shot[]): void {
  writeFileSync(
    join(options.outDir, 'index.json'),
    `${JSON.stringify({ origin: options.origin, taken_at: new Date().toISOString(), shots }, null, 2)}\n`,
  );
  const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    `# Screens of ${options.origin}`,
    '',
    `${shots.length} pictures, taken ${new Date().toISOString()}.`,
    '',
    '| Picture | Page | Path | Linked from | Dialog | Width | Theme | Landed | Status | Refused | Errors |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...shots
      .map((s) =>
        [
          `[${cell(s.title || s.pattern)}](${s.file})`,
          `\`${s.pattern}\``,
          `\`${cell(s.path)}\``,
          s.from ? `\`${cell(s.from)}\`` : '',
          s.dialog ?? '',
          String(s.width),
          s.theme,
          s.landed === s.path ? '' : `\`${cell(s.landed)}\``,
          String(s.status ?? ''),
          cell(s.refused.join(', ')),
          String(s.errors.length || ''),
        ].join(' | '),
      )
      .map((row) => `| ${row} |`),
    '',
  ];
  writeFileSync(join(options.outDir, 'index.md'), lines.join('\n'));
}

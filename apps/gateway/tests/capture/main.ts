/**
 * `npm run capture -- <options>` — a picture of every screen of a gateway, read-only
 * (handbook screen-capture).
 *
 *   --origin <url>             the gateway (`https://…`, or `http://localhost:3210` for the demo)
 *   --out <folder>             where the pictures and the index go (outside the repository)
 *   --session-cookie <file>    a file holding the value of the person's session cookie
 *   --storage-state <file>     a Playwright storage state holding a session (kept as it is)
 *   --demo <alice|bob|carol>   sign a demo person in instead (demo mode only)
 *   --widths 1440,1024,390     default 1440
 *   --themes light,dark        default light
 *   --only <text>              only the page patterns containing it (`/missions`)
 *   --video                    keep a video of each pass, for a demo
 *   --pages-only               the pages alone, without opening their controls
 *
 * Without a session it takes the public pages only. Lives under `tests/`: never in the image.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { chromium } from '@playwright/test';

import { capture, type Theme } from './capture';
import { demoSignIn, sessionFromCookie } from './session';

const say = (line: string): void => void process.stdout.write(`${line}\n`);

function list<T extends string | number>(
  text: string | undefined,
  fallback: T[],
  read: (s: string) => T,
): T[] {
  return text ? text.split(',').map((s) => read(s.trim())) : fallback;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      origin: { type: 'string' },
      out: { type: 'string' },
      'session-cookie': { type: 'string' },
      'storage-state': { type: 'string' },
      demo: { type: 'string' },
      widths: { type: 'string' },
      themes: { type: 'string' },
      only: { type: 'string' },
      video: { type: 'boolean', default: false },
      'pages-only': { type: 'boolean', default: false },
    },
  });
  if (!values.origin || !values.out) {
    throw new Error('usage: npm run capture -- --origin <url> --out <folder> [options]');
  }
  const origin = new URL(values.origin).origin;
  const local = ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
  if (values.demo && !local) throw new Error('--demo signs in on a local demo instance only');
  const outDir = resolve(values.out);
  const widths = list(values.widths, [1440], (s) => {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 320) throw new Error(`not a width: ${s}`);
    return n;
  });
  const themes = list<Theme>(values.themes, ['light'], (s) => {
    if (s !== 'light' && s !== 'dark') throw new Error(`not a theme: ${s}`);
    return s;
  });

  mkdirSync(outDir, { recursive: true });
  // The session stays next to the pictures for the run only, readable by this user only.
  const statePath = join(outDir, '.session-state.json');
  const browser = await chromium.launch();
  try {
    let storageState: string | null = null;
    if (values.demo) {
      say(`Signing ${values.demo} in on the demo…`);
      await demoSignIn(browser, origin, values.demo, statePath);
      storageState = statePath;
    } else if (values['storage-state']) {
      storageState = resolve(values['storage-state']);
    } else if (values['session-cookie']) {
      sessionFromCookie(origin, values['session-cookie'], statePath);
      storageState = statePath;
    }
    const { shots, notes } = await capture(browser, {
      origin,
      storageState,
      widths,
      themes,
      outDir,
      video: values.video ?? false,
      only: values.only ?? null,
      pagesOnly: values['pages-only'] ?? false,
      log: say,
    });
    const refused = shots.filter((s) => s.refused.length > 0).length;
    const away = shots.filter((s) => s.landed !== s.path).length;
    say(`${shots.length} pictures in ${outDir} (index.md), ${notes.length} controls listed.`);
    if (refused > 0) say(`${refused} pictures of pages that tried to write: see "Refused".`);
    if (away > 0) say(`${away} pages sent the browser elsewhere: see "Landed".`);
  } finally {
    await browser.close();
    rmSync(statePath, { force: true });
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

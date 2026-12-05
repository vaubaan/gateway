/**
 * The controls of a page, opened one by one so that every choice the console offers is in a
 * picture (handbook screen-capture): the options of each list, the folded sections, the tabs,
 * the choices of each radio group, the filters, the menus and their items, and what each other
 * button shows (a dialog, a confirmation, the next step of a picker).
 *
 * Opened, never submitted: a submit button, a button of a dialog's footer (the act: Add, Save,
 * Confirm, Cancel) and a Copy button are never pressed. Whatever is pressed, the browser of the
 * capture refuses every request that is not the GET of a page or a static file
 * (`capture.ts`, `mayRequest`), so nothing reaches the server that could act on it. After each
 * control the page is opened again, so the next one starts from the page as the server drew it.
 */
import { join } from 'node:path';

import type { Page } from '@playwright/test';

/** One control as the index lists it. */
export interface ControlNote {
  readonly path: string;
  readonly pattern: string;
  /** `select`, `fold`, `tab`, `choice`, `filter`, `menu`, `item`, `button`, prefixed by the dialog it is in. */
  readonly kind: string;
  readonly name: string;
  /** The options it offers, the selected one marked `●`. */
  readonly options: readonly string[];
  /** What it gave: `picture`, `nothing visible`, `went to /x`, `refused …`, `left: …`, `failed: …`. */
  readonly outcome: string;
  readonly file: string | null;
}

/** A picture taken of a control, before the caller adds what it knows of the page. */
export interface ControlShot {
  readonly file: string;
  readonly control: string;
  readonly options: readonly string[];
  readonly title: string;
  readonly refused: readonly string[];
}

export interface ExploreInput {
  readonly page: Page;
  readonly outDir: string;
  /** The pass's folder, relative to `outDir`. */
  readonly folder: string;
  /** The page's picture name, without `.png`. */
  readonly name: string;
  readonly path: string;
  readonly pattern: string;
  /** Opens the page again as the server draws it. */
  readonly reload: () => Promise<void>;
  /** The requests refused so far on this page; the explorer reads what each control adds. */
  readonly refused: string[];
  /** The controls already taken on a page of the same pattern, by signature. */
  readonly seen: Set<string>;
}

/** What the listing script returns for one control. */
interface Found {
  readonly kind: 'select' | 'fold' | 'tab' | 'choice' | 'filter' | 'menu' | 'button';
  readonly id: string;
  readonly name: string;
  readonly options: string[];
  /** For a choice or a filter: one id per option, and whether it is the one on. */
  readonly ids: string[];
  readonly on: boolean[];
}

/** A step replayed after a reload to come back to a dialog: list, then click a tagged control. */
type Step = (page: Page) => Promise<void>;

const SETTLE_MS = 400;
const MAX_DIALOG_DEPTH = 2;

/**
 * Lists and tags (`data-capture`) the controls of the page, or of its open dialog when `scope`
 * is `dialog`. A string, not a function: it runs in the page as written, without the helpers a
 * compiler may add around a function.
 */
const LIST_SOURCE = String.raw`(([scope, prefix]) => {
  const dialogs = Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]'));
  const root = scope === 'dialog' ? dialogs[dialogs.length - 1] : document.querySelector('main') || document.body;
  if (!root) return [];
  const inDialog = (el) => scope !== 'dialog' && !!el.closest('[role=dialog],[role=alertdialog]');
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const nameOf = (el) => clean(el.getAttribute('aria-label') || el.innerText || el.textContent);
  const labelOf = (el) => {
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    const by = el.getAttribute('aria-labelledby');
    if (by) return clean(by.split(' ').map((id) => document.getElementById(id)?.textContent).join(' '));
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label) return clean(label.textContent);
    }
    const wrap = el.closest('label');
    if (wrap) return clean(wrap.textContent);
    return clean(el.getAttribute('name') || el.getAttribute('value') || '');
  };
  let footer = null;
  if (scope === 'dialog') {
    const last = root.lastElementChild;
    if (last && String(last.className).includes('border-t')) footer = last;
  }
  const out = [];
  let n = 0;
  const tag = (el, kind) => {
    const id = prefix + kind + '-' + n++;
    el.setAttribute('data-capture', id);
    return id;
  };
  const one = (kind, el, name, options) => out.push({ kind, id: tag(el, kind), name, options: options || [], ids: [], on: [] });

  for (const el of root.querySelectorAll('select')) {
    if (inDialog(el) || !visible(el)) continue;
    one('select', el, labelOf(el), Array.from(el.options).map((o) => (o.selected ? '● ' : '') + clean(o.text)));
  }
  if (scope !== 'dialog') {
    const folded = Array.from(root.querySelectorAll('details:not([open]), button[aria-expanded="false"]:not([aria-haspopup])'))
      .filter((el) => !inDialog(el) && (el.tagName === 'DETAILS' || visible(el)));
    if (folded.length > 0) one('fold', root, folded.length + ' folded', []);
  }
  for (const el of root.querySelectorAll('[role=tab]')) {
    if (inDialog(el) || !visible(el) || el.getAttribute('aria-selected') === 'true') continue;
    one('tab', el, nameOf(el));
  }
  const groups = new Map();
  for (const el of root.querySelectorAll('input[type=radio]')) {
    if (inDialog(el) || el.disabled) continue;
    const key = el.name || (el.closest('[role=radiogroup]') && el.closest('[role=radiogroup]').id) || 'radio';
    if (!groups.has(key)) {
      const set = el.closest('fieldset, [role=radiogroup]');
      const legend = set && (set.getAttribute('aria-label') || (set.querySelector('legend') && set.querySelector('legend').textContent));
      groups.set(key, { kind: 'choice', id: tag(el, 'choice'), name: clean(legend || el.name), options: [], ids: [], on: [] });
    }
    const g = groups.get(key);
    g.options.push((el.checked ? '● ' : '') + labelOf(el));
    g.ids.push(tag(el, 'option'));
    g.on.push(el.checked);
  }
  out.push(...groups.values());
  const filters = new Map();
  for (const el of root.querySelectorAll('button[aria-pressed]')) {
    if (inDialog(el) || !visible(el)) continue;
    const box = el.closest('[role=group]') || el.parentElement;
    if (!filters.has(box)) filters.set(box, { kind: 'filter', id: tag(box, 'filter'), name: clean(box.getAttribute('aria-label') || ''), options: [], ids: [], on: [] });
    const g = filters.get(box);
    const on = el.getAttribute('aria-pressed') === 'true';
    g.options.push((on ? '● ' : '') + nameOf(el));
    g.ids.push(tag(el, 'option'));
    g.on.push(on);
  }
  out.push(...filters.values());
  const menus = scope === 'dialog'
    ? root.querySelectorAll('[aria-haspopup=menu]')
    : document.querySelectorAll('[aria-haspopup=menu], header button[aria-expanded], nav button[aria-expanded], aside button[aria-expanded]');
  for (const el of menus) {
    if (inDialog(el) || !visible(el)) continue;
    one('menu', el, nameOf(el));
  }
  const deny = /^(copy|cancel|close|back|confirm|save|delete|remove|revoke|stop|sign out|log out|send|submit|apply|done|yes)\b/i;
  for (const el of root.querySelectorAll('button')) {
    if (el.type !== 'button' || el.disabled || inDialog(el) || !visible(el)) continue;
    if (el.hasAttribute('aria-expanded') || el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-pressed')) continue;
    if (el.getAttribute('role') === 'tab' || el.closest('[role=menu]') || el.hasAttribute('data-capture')) continue;
    if (footer && footer.contains(el)) continue;
    const name = nameOf(el);
    if (!name || /^copy\b/i.test(name) || (scope === 'dialog' && deny.test(name))) continue;
    one('button', el, name);
  }
  return out;
})`;

const at = (id: string): string => `[data-capture="${id}"]`;

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'control'
  );
}

async function list(page: Page, scope: 'page' | 'dialog', prefix: string): Promise<Found[]> {
  return page.evaluate<Found[]>(`${LIST_SOURCE}(${JSON.stringify([scope, prefix])})`);
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(SETTLE_MS);
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
}

/** The open dialog, if one is drawn. */
async function openDialog(page: Page): Promise<string | null> {
  const dialog = page.locator('[role=dialog],[role=alertdialog]').last();
  if ((await dialog.count()) === 0 || !(await dialog.isVisible())) return null;
  const title = await dialog
    .getByRole('heading')
    .first()
    .innerText({ timeout: 1_000 })
    .catch(async () => (await dialog.innerText()).split('\n')[0] ?? '');
  return title.trim().slice(0, 120);
}

async function textOf(page: Page): Promise<string> {
  return page.evaluate<string>(
    `(() => { const d = Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).pop(); return (d || document.querySelector('main') || document.body).innerText; })()`,
  );
}

/** Explores the controls of one page; returns the pictures and what each control gave. */
export async function explore(
  input: ExploreInput,
): Promise<{ shots: ControlShot[]; notes: ControlNote[] }> {
  const { page } = input;
  const shots: ControlShot[] = [];
  const notes: ControlNote[] = [];
  const used = new Set<string>();

  const fileFor = (label: string): string => {
    let base = `${input.name}--${slug(label)}`;
    for (let i = 2; used.has(base); i++) base = `${input.name}--${slug(label)}-${i}`;
    used.add(base);
    return join(input.folder, `${base}.png`);
  };
  const note = (
    kind: string,
    name: string,
    options: readonly string[],
    outcome: string,
    file: string | null = null,
  ): void => {
    notes.push({ path: input.path, pattern: input.pattern, kind, name, options, outcome, file });
  };
  /** Takes a picture; `full` for the whole page, else the window. */
  const take = async (
    label: string,
    control: string,
    options: readonly string[],
    full: boolean,
    refusedFrom: number,
  ): Promise<string> => {
    const file = fileFor(label);
    await page.screenshot({ path: join(input.outDir, file), fullPage: full });
    const title = (await openDialog(page)) ?? control;
    shots.push({
      file,
      control,
      options,
      title,
      refused: input.refused.slice(refusedFrom),
    });
    return file;
  };
  const replay = async (steps: readonly Step[]): Promise<void> => {
    await input.reload();
    for (const step of steps) await step(page);
  };
  /** Skips a control already taken on a page of this pattern. */
  const fresh = (kind: string, found: Found): boolean => {
    // A group of choices is known by its options alone: the trust levels of every card of a
    // mission are one control, taken once.
    const options = found.options.map((o) => o.replace(/^● /, '')).join('|');
    const grouped = found.kind === 'choice' || found.kind === 'filter';
    const signature = grouped ? `${kind}|${options}` : `${kind}|${found.name}|${options}`;
    if (input.seen.has(signature)) return false;
    input.seen.add(signature);
    return true;
  };
  const failed = (kind: string, name: string, err: unknown): void =>
    note(
      kind,
      name,
      [],
      `failed: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
    );

  /**
   * After a click: what appeared. A dialog is walked, another page is named, anything else
   * that changed is taken at window size.
   */
  const outcomeOf = async (
    kind: string,
    found: Found,
    before: { url: string; text: string },
    steps: readonly Step[],
    depth: number,
    refusedFrom: number,
  ): Promise<void> => {
    const label = `${kind}-${found.name}`;
    const refusedNow = input.refused.slice(refusedFrom);
    if (page.url() !== before.url) {
      note(kind, found.name, found.options, `went to ${new URL(page.url()).pathname}`);
      return;
    }
    const dialog = await openDialog(page);
    if (dialog !== null && (depth === 0 || (await textOf(page)) !== before.text)) {
      const file = await take(label, `${kind}: ${found.name}`, found.options, false, refusedFrom);
      note(kind, found.name, found.options, 'picture', file);
      if (depth < MAX_DIALOG_DEPTH) await walkDialog(steps, depth + 1, `${kind}: ${found.name}`);
      return;
    }
    const menu = page.locator('[role=menu]').last();
    if ((await menu.count()) > 0 && (await menu.isVisible())) {
      const file = await take(label, `${kind}: ${found.name}`, found.options, false, refusedFrom);
      note(kind, found.name, found.options, 'picture', file);
      return;
    }
    if ((await textOf(page)) !== before.text) {
      const file = await take(label, `${kind}: ${found.name}`, found.options, false, refusedFrom);
      note(kind, found.name, found.options, 'picture', file);
      return;
    }
    note(
      kind,
      found.name,
      found.options,
      refusedNow.length > 0 ? `refused ${refusedNow.join(', ')}` : 'nothing visible',
    );
  };

  /** Inside the dialog `steps` opened: its lists, its choices, the buttons of its body. */
  const walkDialog = async (
    steps: readonly Step[],
    depth: number,
    parent: string,
  ): Promise<void> => {
    const prefix = `d${depth}-`;
    const found = await list(page, 'dialog', prefix);
    for (const control of found) {
      const kind = `${parent} › ${control.kind}`;
      if (control.kind === 'select') {
        note(kind, control.name, control.options, 'listed');
        continue;
      }
      if (control.kind === 'choice' || control.kind === 'filter') {
        if (!fresh(kind, control)) continue;
        for (let i = 0; i < control.ids.length; i++) {
          if (control.on[i]) continue;
          const option = control.options[i] ?? String(i);
          try {
            await replay(steps);
            await list(page, 'dialog', prefix);
            const from = input.refused.length;
            await page.locator(at(control.ids[i]!)).evaluate((el) => (el as HTMLElement).click());
            await settle(page);
            const file = await take(
              `${option}-${control.name}`,
              `${kind}: ${option}`,
              control.options,
              false,
              from,
            );
            note(kind, `${option} · ${control.name}`, control.options, 'picture', file);
          } catch (err) {
            failed(kind, option, err);
          }
        }
        continue;
      }
      if (control.kind === 'button' || control.kind === 'tab' || control.kind === 'menu') {
        if (!fresh(kind, control)) continue;
        try {
          await replay(steps);
          await list(page, 'dialog', prefix);
          const before = { url: page.url(), text: await textOf(page) };
          const from = input.refused.length;
          const step: Step = async (p) => {
            await list(p, 'dialog', prefix);
            await p.locator(at(control.id)).click({ timeout: 5_000 });
            await settle(p);
          };
          await step(page);
          await outcomeOf(kind, control, before, [...steps, step], depth, from);
        } catch (err) {
          failed(kind, control.name, err);
        }
      }
    }
  };

  // A page drawn with its dialog open (Share an account): the page behind it cannot be
  // reached, the dialog is the page.
  const drawnOpen = await openDialog(page);
  if (drawnOpen !== null) {
    await walkDialog([], 1, `dialog: ${drawnOpen}`);
    return { shots, notes };
  }
  const found = await list(page, 'page', '');
  for (const control of found) {
    const kind = control.kind;
    try {
      if (kind === 'select') {
        if (!fresh(kind, control)) continue;
        await list(page, 'page', '');
        // Unfolded in place: the list drawn as a box of its options, the page around it.
        const box = page.locator(at(control.id));
        await box.evaluate((el) => {
          const select = el as HTMLSelectElement;
          select.size = Math.min(select.options.length, 12);
          select.style.height = 'auto';
          select.style.width = 'auto';
          select.style.maxWidth = 'none';
          select.style.backgroundImage = 'none';
        });
        await box.scrollIntoViewIfNeeded();
        const from = input.refused.length;
        const file = await take(
          `select-${control.name}`,
          `select: ${control.name}`,
          control.options,
          false,
          from,
        );
        note(kind, control.name, control.options, 'picture', file);
        await input.reload();
        continue;
      }
      if (kind === 'fold') {
        const from = input.refused.length;
        await page.evaluate(
          `(() => { for (const d of document.querySelectorAll('details:not([open])')) d.open = true; })()`,
        );
        // A section unfolded may hold another folded one: three rounds at most.
        for (let round = 0; round < 3; round++) {
          const folded = page.locator(
            'main button[aria-expanded="false"]:not([aria-haspopup]):visible',
          );
          const count = await folded.count();
          if (count === 0) break;
          for (let i = 0; i < count; i++) {
            await folded
              .first()
              .click({ timeout: 5_000 })
              .catch(() => undefined);
          }
          await settle(page);
        }
        const file = await take('unfolded', `unfolded: ${control.name}`, [], true, from);
        note(kind, control.name, [], 'picture', file);
        await input.reload();
        continue;
      }
      if (kind === 'tab') {
        if (!fresh(kind, control)) continue;
        const from = input.refused.length;
        await list(page, 'page', '');
        await page.locator(at(control.id)).click({ timeout: 5_000 });
        await settle(page);
        const file = await take(`tab-${control.name}`, `tab: ${control.name}`, [], true, from);
        note(kind, control.name, [], 'picture', file);
        await input.reload();
        continue;
      }
      if (kind === 'choice' || kind === 'filter') {
        if (!fresh(kind, control)) continue;
        for (let i = 0; i < control.ids.length; i++) {
          if (control.on[i]) continue;
          const option = (control.options[i] ?? String(i)).replace(/^● /, '');
          await list(page, 'page', '');
          const before = { url: page.url(), text: await textOf(page) };
          const from = input.refused.length;
          const step: Step = async (p) => {
            await list(p, 'page', '');
            const target = p.locator(at(control.ids[i]!));
            if (kind === 'choice') {
              await target.scrollIntoViewIfNeeded().catch(() => undefined);
              await target.evaluate((el) => (el as HTMLElement).click());
            } else {
              await target.click({ timeout: 5_000 });
            }
            await settle(p);
          };
          await step(page);
          await outcomeOf(
            kind,
            { ...control, name: `${option} · ${control.name || kind}` },
            before,
            [step],
            0,
            from,
          );
          await input.reload();
        }
        continue;
      }
      if (kind === 'menu') {
        if (!fresh(kind, control)) continue;
        const open: Step = async (p) => {
          await list(p, 'page', '');
          await p.locator(at(control.id)).click({ timeout: 5_000 });
          await settle(p);
        };
        const from = input.refused.length;
        await open(page);
        const file = await take(`menu-${control.name}`, `menu: ${control.name}`, [], false, from);
        // Each item that acts in the page (not a link): pressed, and what it opens taken.
        const items = await page
          .locator(
            '[role=menu] [role=menuitem]:not(a):not([aria-disabled=true]):not([data-disabled])',
          )
          .allInnerTexts();
        note(kind, control.name, items, 'picture', file);
        for (const item of items) {
          const name = item.split('\n')[0]!.trim();
          if (!name || !fresh('item', { ...control, name, options: [] })) continue;
          try {
            await replay([open]);
            const before = { url: page.url(), text: await textOf(page) };
            const itemFrom = input.refused.length;
            const press: Step = async (p) => {
              await open(p);
              await p
                .locator('[role=menu] [role=menuitem]:not(a)')
                .filter({ hasText: name })
                .first()
                .click({ timeout: 5_000 });
              await settle(p);
            };
            await page
              .locator('[role=menu] [role=menuitem]:not(a)')
              .filter({ hasText: name })
              .first()
              .click({ timeout: 5_000 });
            await settle(page);
            await outcomeOf(
              'item',
              { ...control, name: `${control.name} › ${name}`, options: [] },
              before,
              [press],
              0,
              itemFrom,
            );
          } catch (err) {
            failed('item', name, err);
          }
        }
        await input.reload();
        continue;
      }
      if (kind === 'button') {
        if (!fresh(kind, control)) continue;
        await list(page, 'page', '');
        const before = { url: page.url(), text: await textOf(page) };
        const from = input.refused.length;
        const step: Step = async (p) => {
          await list(p, 'page', '');
          await p.locator(at(control.id)).click({ timeout: 5_000 });
          await settle(p);
        };
        await step(page);
        await outcomeOf(kind, control, before, [step], 0, from);
        await input.reload();
      }
    } catch (err) {
      failed(kind, control.name, err);
      await input.reload().catch(() => undefined);
    }
  }
  return { shots, notes };
}

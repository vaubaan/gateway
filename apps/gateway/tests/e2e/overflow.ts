/**
 * What of a page runs over its box: the check the layout spec runs on every page it visits
 * (`layout-long-data.spec.ts`, docs/tests/e2e-tests.md).
 *
 * The document's own sideways scroll (`expectNoSidewaysScroll` in `shell.spec.ts`) misses
 * most of it: a text pushed out of a grid column, a title squeezed to a word per line, a
 * counter that never gives way all stay inside a document of the window's width. So this
 * reads every element: one whose content is wider than its box while its overflow is visible
 * runs over its neighbours, and one that scrolls with its scroll bar hidden cuts its content
 * without a sign. Only the innermost element of a nest is named, the one to fix.
 *
 * Left out: what is drawn nowhere (`display: none`, `visibility: hidden`), what is clipped to
 * nothing on purpose (the visually hidden headers of a table on a phone), and what is meant to
 * scroll (`pre`, `textarea`, a box whose scroll bar shows).
 */
import { expect, type Page } from '@playwright/test';

export interface Overflow {
  /** The element, as `tag [data-testid] vb-marker`. */
  readonly element: string;
  /** How many pixels of its content run over its box. */
  readonly excess: number;
  /** The start of its text, to find it on the screenshot. */
  readonly text: string;
}

/** The elements of the page whose content runs over their box, innermost first. */
export async function overflowsOf(page: Page): Promise<Overflow[]> {
  return page.evaluate(() => {
    // Sub-pixel rounding and the 1–3 px of a focus ring or a font's overhang are not a defect.
    const TOLERANCE = 3;
    const hidden = (el: Element): boolean => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.display === 'none' || style.visibility === 'hidden') return true;
        // Visually hidden on purpose: clipped to nothing (`vbn-sr-only`, a phone table's head).
        if (/inset\(50%\)/.test(style.clipPath)) return true;
      }
      return false;
    };
    const over: Element[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.closest('pre, textarea, svg, script, style, template')) continue;
      const box = el as HTMLElement;
      if (box.clientWidth === 0 && box.clientHeight === 0) continue;
      if (box.scrollWidth - box.clientWidth <= TOLERANCE) continue;
      const style = getComputedStyle(el);
      if (style.display === 'contents') continue;
      const runsOver = style.overflowX === 'visible';
      // A box that scrolls without showing it can: what it cuts looks like the end.
      const cutsUnseen =
        (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
        style.scrollbarWidth === 'none';
      if ((runsOver || cutsUnseen) && !hidden(el)) over.push(el);
    }
    return over
      .filter((el) => !over.some((other) => other !== el && el.contains(other)))
      .map((el) => {
        const box = el as HTMLElement;
        const testId = el.getAttribute('data-testid');
        const marker = Array.from(el.classList).find((name) => name.startsWith('vb-'));
        return {
          element: [el.tagName.toLowerCase(), testId && `[data-testid=${testId}]`, marker]
            .filter(Boolean)
            .join(' '),
          excess: box.scrollWidth - box.clientWidth,
          text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
        };
      });
  });
}

/** Nothing of the page runs over its box, and the page does not scroll sideways. */
export async function expectNoOverflow(page: Page, where: string): Promise<void> {
  const width = page.viewportSize()?.width;
  const found = await overflowsOf(page);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  const lines = found.map((o) => `${o.element}: ${o.excess}px over — “${o.text}”`);
  if (sideways > 0) lines.push(`the page scrolls sideways by ${sideways}px`);
  expect.soft(lines, `${where} at ${width}px`).toEqual([]);
}

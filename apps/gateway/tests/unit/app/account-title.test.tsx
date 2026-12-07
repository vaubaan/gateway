/**
 * The account's name as its page title (`AccountTitle`): renamed by a double-click
 * on it or by the pencil beside it, never through a menu.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { AccountTitle } from '@/app/(app)/accounts/[id]/account-title';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const HREF = '/accounts/acc-1?rename=1';

describe('the account title', () => {
  it('offers a pencil, named for the account, that opens the rename form', () => {
    const html = renderToStaticMarkup(<AccountTitle name="GitHub Acme" renameHref={HREF} />);
    const pencil = /<a [^>]*>/.exec(html)?.[0] ?? '';
    expect(pencil).toContain('href="/accounts/acc-1?rename=1"');
    expect(pencil).toContain('aria-label="Rename GitHub Acme"');
    expect(html).toContain('title="Double-click to rename"');
  });

  it('opens the rename form on a double-click of the name', () => {
    const element = AccountTitle({ name: 'GitHub Acme', renameHref: HREF }) as ReactElement<{
      onDoubleClick: () => void;
    }>;
    element.props.onDoubleClick();
    expect(push).toHaveBeenCalledWith(HREF);
  });

  it('is plain text when the account cannot be renamed', () => {
    const html = renderToStaticMarkup(<AccountTitle name="GitHub Acme" renameHref={null} />);
    expect(html).toBe('GitHub Acme');
  });
});

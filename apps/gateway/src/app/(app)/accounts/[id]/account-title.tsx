'use client';

/**
 * The account's name as the page title: a double-click on it, or the pencil that
 * shows on hover or focus, unfolds the rename form (`?rename=1`). No menu.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { ACCOUNT_ACTIONS } from '@/lib/vocabulary';

const styles = {
  name: 'group inline-flex items-center gap-2 cursor-text',
  pen: 'inline-flex items-center justify-center size-7 rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground',
};

export function AccountTitle({ name, renameHref }: { name: string; renameHref: string | null }) {
  const router = useRouter();
  if (!renameHref) return <>{name}</>;
  return (
    // The pencil is the keyboard's way in; the double-click is a shortcut for the pointer.
    <span
      className={styles.name}
      title={ACCOUNT_ACTIONS.renameByDoubleClick}
      onDoubleClick={() => router.push(renameHref)}
      data-testid="account-title"
    >
      {name}
      <Link
        href={renameHref}
        className={styles.pen}
        aria-label={`${ACCOUNT_ACTIONS.rename} ${name}`}
        data-testid="account-rename"
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      </Link>
    </span>
  );
}

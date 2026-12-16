'use client';

/**
 * The platform mission form's one line when the Vaubaan account's root label allows
 * nothing yet (spec §4.2, "the platform management mission … every macro-action at Careful"):
 * the owner opens it at Careful from here, an owner's act written as any edit of the account's
 * rules (`POST /api/accounts/<id>/sorting/open`, audited), then the form reads it again. A label
 * that has rights is never opened from here: the server refuses it.
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui';
import { postJson } from '@/lib/http/post-json';
import { SORTING_WORDS } from '@/lib/vocabulary';

import styles from '../missions.styles';

export function OpenAccountLabel({ accountId, word }: { accountId: string; word: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    const answer = await postJson(`/api/accounts/${encodeURIComponent(accountId)}/sorting/open`, {
      label: '*root',
      level: 'careful',
    });
    setBusy(false);
    if (answer.ok) router.refresh();
    else setError(answer.message);
  }

  return (
    <p data-testid="open-account-label">
      {SORTING_WORDS.accountClosed(word)}{' '}
      <Button size="sm" loading={busy} onClick={() => void open()}>
        {SORTING_WORDS.openAtCareful}
      </Button>
      {error !== null && (
        <span role="alert" className={styles.refused}>
          {' '}
          {error}
        </span>
      )}
    </p>
  );
}

'use client';
/**
 * The form that adds a messaging address (Settings → Notifications). It posts the form's
 * fields itself because the answer may carry a generic address's signing secret, shown
 * here once and nowhere else (spec §4.2 bis): copied, then the page reloads as after any
 * other addition (`?done=address-added`). A refusal goes back to the page as a code
 * (`?problem=<code>&status=<n>`), never with the address.
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button, Callout, SecretBox } from '@/components/ui';
import { NOTIFICATION_WORDS } from '@/lib/vocabulary';

const WORDS = NOTIFICATION_WORDS.addresses;

/** What the add route answers (`channel-handlers.ts`). */
function answerOf(body: unknown): {
  readonly secret: string | null;
  readonly label: string;
  readonly problem: string | null;
  readonly status: number | null;
} {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const address =
    typeof record.address === 'object' && record.address !== null
      ? (record.address as Record<string, unknown>)
      : {};
  return {
    secret: typeof record.signing_secret === 'string' ? record.signing_secret : null,
    label: typeof address.label === 'string' ? address.label : '',
    problem: typeof record.problem === 'string' ? record.problem : null,
    status: typeof record.status === 'number' ? record.status : null,
  };
}

export function AddAddressForm({
  action,
  page,
  className,
  children,
}: {
  /** The add route. */
  action: string;
  /** Settings → Notifications, where an outcome is read. */
  page: string;
  className?: string;
  /** The form's fields and its button. */
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<{ secret: string; label: string } | null>(null);

  function back(query: string) {
    router.push(`${page}?${query}`);
    router.refresh();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const fields = new URLSearchParams();
      for (const [name, value] of new FormData(event.currentTarget)) {
        if (typeof value === 'string') fields.append(name, value);
      }
      const response = await fetch(action, { method: 'POST', body: fields });
      const answer = answerOf(await response.json().catch(() => null));
      if (response.ok && answer.secret !== null) {
        setRevealed({ secret: answer.secret, label: answer.label });
        return;
      }
      if (response.ok) return back('done=address-added');
      const status = answer.status === null ? '' : `&status=${answer.status}`;
      back(`problem=${encodeURIComponent(answer.problem ?? 'invalid-address')}${status}`);
    } catch {
      // expected: the gateway could not be reached; the page says the test failed
      back('problem=test-failed');
    } finally {
      setBusy(false);
    }
  }

  if (revealed) {
    return (
      <Callout
        tone="info"
        title={WORDS.secretTitle(revealed.label)}
        testId="address-secret"
        action={
          <Button
            size="sm"
            onClick={() => {
              setRevealed(null);
              back('done=address-added');
            }}
          >
            {WORDS.secretDone}
          </Button>
        }
      >
        <SecretBox value={revealed.secret} label={WORDS.secretLabel} testId="signing-secret" />
        <p>{WORDS.secretNote}</p>
      </Callout>
    );
  }

  return (
    <form
      method="post"
      action={action}
      className={className}
      onSubmit={(event) => void submit(event)}
      aria-busy={busy}
      data-testid="address-add-form"
    >
      {children}
    </form>
  );
}

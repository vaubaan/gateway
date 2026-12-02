'use client';

/**
 * The email and password fields of the sign-in form, with "Remember my email": ticked at
 * a sign-in, the address is kept in this browser (`localStorage`, a convenience of one
 * device, never the password) and fills the field at the next visit, the focus then on
 * the password; unticked, it is forgotten. It lengthens no session. Unticked by default.
 * The form stays a plain HTML form: without script it signs in as before, remembering
 * nothing.
 */
import { useEffect, useRef, useState } from 'react';

import { Checkbox, Field, Input } from '@/components/ui';

/** The `localStorage` key of the remembered address. */
export const REMEMBERED_EMAIL_KEY = 'vaubaan:sign-in-email';

function readRemembered(): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_EMAIL_KEY);
  } catch {
    // expected: storage refused (private mode, policy): nothing is remembered.
    return null;
  }
}

function writeRemembered(email: string | null): void {
  try {
    if (email) window.localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
    else window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    // expected: storage refused: not remembered, the sign-in goes on.
  }
}

export function SignInFields() {
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const remembered = readRemembered();
    if (remembered && email.current && password.current) {
      if (!email.current.value) email.current.value = remembered;
      setRemember(true);
      password.current.focus();
    }
  }, []);

  useEffect(() => {
    const form = email.current?.form;
    if (!form) return;
    const onSubmit = () => writeRemembered(remember ? (email.current?.value.trim() ?? null) : null);
    form.addEventListener('submit', onSubmit);
    return () => form.removeEventListener('submit', onSubmit);
  }, [remember]);

  return (
    <>
      <Field label="Email address" htmlFor="local-email">
        <Input
          ref={email}
          id="local-email"
          name="email"
          type="email"
          autoComplete="username"
          required
          autoFocus
        />
      </Field>
      <Field label="Password" htmlFor="local-password">
        <Input
          ref={password}
          id="local-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </Field>
      <Checkbox
        className="mt-3"
        checked={remember}
        onChange={(event) => setRemember(event.target.checked)}
        data-testid="remember-email"
      >
        Remember my email
      </Checkbox>
    </>
  );
}

'use client';

/**
 * A whole number typed as a person writes it: a plain text box, no up and down arrows, that
 * may be emptied while typing (`20`, `100`, `1000` typed as they read, never a `0` forced in).
 *
 * It keeps what is typed; the page hears the number on every keystroke (`null` while the text
 * is not a whole number within `min`..`max`), so a save that needs it stays off. The box is
 * marked invalid, with what it expects, only once the person leaves it. In a server form
 * (`name`, `defaultValue`) the browser refuses to send an invalid value: the box sets its
 * validity message as it changes.
 */
import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';

import { Input, type InputProps } from './Input.tsx';

export interface NumberInputProps extends Omit<
  InputProps,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'
> {
  /** The number the page holds; `null`, `''` or `NaN` for none. Typing never rewrites it. */
  value?: number | string | null;
  /** In a server form, the value it starts from. */
  defaultValue?: number | string;
  min?: number;
  max?: number;
  /** The number typed, or `null` while it is not a whole number within the bounds. */
  onValueChange?: (value: number | null) => void;
}

/** The whole number a text reads as within the bounds, or `null`. */
export function wholeNumberOf(text: string, min?: number, max?: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return null;
  if (min !== undefined && value < min) return null;
  if (max !== undefined && value > max) return null;
  return value;
}

/** What the box expects, said when it is invalid: "A whole number from 1 to 720". */
export function expectedNumber(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `A whole number from ${min} to ${max}`;
  if (min !== undefined) return `A whole number, ${min} or more`;
  if (max !== undefined) return `A whole number, ${max} or less`;
  return 'A whole number';
}

function heldOf(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  {
    value,
    defaultValue,
    min,
    max,
    onValueChange,
    onBlur,
    required,
    title,
    'aria-invalid': markedInvalid,
    ...rest
  },
  forwarded,
) {
  const own = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState(() => String(value ?? defaultValue ?? ''));
  const [left, setLeft] = useState(false);
  const parsed = wholeNumberOf(text, min, max);
  // Every number field needs a number: empty is invalid too, once the person leaves it.
  const invalid = parsed === null;
  const message = expectedNumber(min, max);
  const shownInvalid = (left && invalid) || markedInvalid === true || markedInvalid === 'true';

  // The page changed the number itself ("Set every row to"): show it. What is being typed and
  // reads as the same number, or as none, stays as typed.
  const held = heldOf(value);
  useEffect(() => {
    if (value === undefined) return;
    setText((current) =>
      wholeNumberOf(current, min, max) === held ? current : held === null ? current : String(held),
    );
  }, [held, value, min, max]);

  useEffect(() => {
    own.current?.setCustomValidity(invalid ? message : '');
  }, [invalid, message]);

  const ref = useCallback(
    (node: HTMLInputElement | null) => {
      own.current = node;
      if (typeof forwarded === 'function') forwarded(node);
      else if (forwarded) forwarded.current = node;
    },
    [forwarded],
  );

  return (
    <Input
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      required={required}
      value={text}
      {...rest}
      aria-invalid={shownInvalid || undefined}
      title={left && invalid ? message : title}
      onChange={(event) => {
        setText(event.target.value);
        onValueChange?.(wholeNumberOf(event.target.value, min, max));
      }}
      onBlur={(event) => {
        setLeft(true);
        onBlur?.(event);
      }}
    />
  );
});

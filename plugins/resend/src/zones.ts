/**
 * Recipient addresses — pure helpers shared by `parts` and the executor.
 *
 * Spec : docs/spec/resend.md §4.
 *
 * Addresses are parsed, not string-sliced : `"Alice <alice@acme.com>"` is
 * `alice@acme.com`, the address `parts` puts each recipient part on. An address
 * that does not parse is reported as malformed, so the call is refused instead
 * of being split on a guess.
 */

export interface EmailAddress {
  /** Lower-cased `local@domain`. */
  readonly address: string;
  /** Lower-cased domain part. */
  readonly domain: string;
}

// RFC 5322 is far wider ; this accepts what Resend accepts in practice and
// rejects anything with whitespace, brackets, a list separator or a missing
// domain label.
//
// One string must be one address. The field is split on the address this
// parser returns and sent to Resend as the string it was given, so a string
// a mail API could read as several recipients — `x@evil.example, Bob
// <bob@acme.com>` — would be decided on one address and delivered to another.
// The display name therefore takes no `,` `;` `@` `"` `\`, no angle bracket
// and no control character (a line break there is a header break), and the
// local part no `,` or `;`. A caller who wants several recipients passes an
// array : each item is parsed, and decided, on its own.
const ADDRESS =
  /^[^\s<>@",;]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const ANGLE_FORM = /^[^<>,;@"\\\u0000-\u001f\u007f]*<([^<>]+)>$/;

/** `"Acme <noreply@acme.com>"` or `noreply@acme.com` → the address ; `null` when malformed. */
export function parseAddress(value: unknown): EmailAddress | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const angle = ANGLE_FORM.exec(trimmed);
  const bare = (angle ? angle[1]! : trimmed).trim();
  // nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes (measured: 20 000 chars in < 1 ms)
  if (!ADDRESS.test(bare)) return null;
  const address = bare.toLowerCase();
  return { address, domain: address.slice(address.lastIndexOf('@') + 1) };
}

export type RecipientsOutcome =
  { readonly recipients: readonly EmailAddress[] } | { readonly denied: string };

/**
 * The union of `to`, `cc` and `bcc` (each a string or a list of strings).
 * Refuses a field of another shape or an address that does not parse.
 */
export function collectRecipients(args: Readonly<Record<string, unknown>>): RecipientsOutcome {
  const out: EmailAddress[] = [];
  for (const field of ['to', 'cc', 'bcc'] as const) {
    const value = args[field];
    if (value === undefined || value === null) continue;
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      const parsed = parseAddress(item);
      if (!parsed) return { denied: `${field}: malformed address '${String(item)}'` };
      out.push(parsed);
    }
  }
  return { recipients: out };
}

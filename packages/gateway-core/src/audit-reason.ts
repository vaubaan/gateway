/**
 * The reason of a structural rejection as the audit keeps it: argument values replaced, the
 * whole bounded. Moved out of `pipeline.ts` unchanged, for the file-size budget.
 */
/** Longest structural reason an audit entry keeps. */
export const AUDIT_REASON_MAX_LENGTH = 500;
/** What stands for an argument value in the audit copy of a reason. */
export const ARGUMENT_PLACEHOLDER = '[argument]';
/** Shorter values are not looked for: they would match inside ordinary words. */
const MIN_ARGUMENT_VALUE_LENGTH = 3;

/** Every string in the arguments, and every finite number as text, at any depth. */
function argumentValues(args: unknown, out: Set<string>): Set<string> {
  if (typeof args === 'string') {
    if (args.length >= MIN_ARGUMENT_VALUE_LENGTH) out.add(args);
  } else if (typeof args === 'number') {
    const text = String(args);
    if (Number.isFinite(args) && text.length >= MIN_ARGUMENT_VALUE_LENGTH) out.add(text);
  } else if (Array.isArray(args)) {
    for (const item of args) argumentValues(item, out);
  } else if (typeof args === 'object' && args !== null) {
    for (const member of Object.values(args)) argumentValues(member, out);
  }
  return out;
}

/**
 * The reason of a structural rejection as the audit keeps it (spec §6, §8: the audit
 * holds the fingerprint of the arguments, never the arguments). A plugin's denial
 * may quote the value it refuses — `path: 'secrets/prod.env' is not …` — which is
 * right for the caller, who sent it, and wrong for an entry others read for as long
 * as retention says. Every argument value found in the reason is replaced, longest
 * first, and the whole is bounded.
 */
export function auditReason(reason: string, args: unknown): string {
  // One pass, longest first, so a short value is never found in a placeholder already written;
  // only the values the reason holds make the pattern (the arguments can be large).
  const values = [...argumentValues(args, new Set())]
    .filter((value) => value.length <= reason.length && reason.includes(value))
    .sort((a, b) => b.length - a.length);
  const kept =
    values.length === 0
      ? reason
      : reason.replace(
          // nosemgrep: detect-non-literal-regexp -- an alternation of escaped literals, no quantifier: linear
          new RegExp(
            values.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
            'g',
          ),
          ARGUMENT_PLACEHOLDER,
        );
  return kept.length > AUDIT_REASON_MAX_LENGTH
    ? `${kept.slice(0, AUDIT_REASON_MAX_LENGTH - 1)}…`
    : kept;
}

/**
 * The order of every list a person picks from or looks through by name (the
 * services to connect, the reference, the accounts of "+ Add an account"):
 * alphabetical, case and accents aside, "Fly 2" before "Fly 10".
 */
const COLLATOR = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** A sorted copy of `items` by `nameOf`; equal names keep their order. */
export function alphabetical<T>(items: readonly T[], nameOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => COLLATOR.compare(nameOf(a), nameOf(b)));
}

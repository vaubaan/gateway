/**
 * A name for the catch-all label the labels migration wrote (spec surfaces §4.2: "a catch-all
 * label the migration named "unlabelled" that holds rights shows a suggested name, made from
 * what it holds, applied only when an owner saves"; intent "Read what the move to labels left
 * open"). Pure: the rules page shows it, nothing writes it but an owner's save, as any rename.
 */
import { LABEL_NAME_RE } from './labels';

/** The names the migration gave its catch-all label (`CATCH_ALL_NAMES` of migrate-labels). */
export const CATCH_ALL_LABEL_NAMES: readonly string[] = [
  'unlabelled',
  'unlabelled-items',
  'unlabelled-resources',
];

/** `Vaubaan App` → `vaubaan-app`: a label name, or `null` when nothing of it is left. */
export function labelNameOf(text: string): string | null {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 40)
    .replace(/[-_]+$/g, '');
  return LABEL_NAME_RE.test(slug) ? slug : null;
}

/**
 * The suggested name of a label, or `null`: only for a catch-all name of the migration's on a
 * label holding rights. Its single resource's name (`telemetry`), else the account's name
 * (`vaubaan-app`), else `all-` and the resources' word (`all-branches`); a name another label
 * of the account has is passed over.
 */
export function suggestedName(input: {
  readonly name: string;
  readonly hasRights: boolean;
  /** The names of the resources the rules put in it now. */
  readonly resources: readonly string[];
  readonly accountName: string;
  /** How the plugin says its resources, plural (`branches`). */
  readonly resourcesWord: string;
  /** The names of the account's other labels. */
  readonly taken: readonly string[];
}): string | null {
  if (!CATCH_ALL_LABEL_NAMES.includes(input.name) || !input.hasRights) return null;
  const [single] = input.resources;
  const candidates = [
    input.resources.length === 1 && single !== undefined ? labelNameOf(single) : null,
    labelNameOf(input.accountName),
    labelNameOf(`all-${input.resourcesWord}`),
  ];
  return (
    candidates.find(
      (c): c is string => c !== null && c !== input.name && !input.taken.includes(c),
    ) ?? null
  );
}

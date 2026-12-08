/**
 * The labels of a service's page (risk model §4.4), read off the plugin's `paths` and
 * catalog: where the label that qualifies a permission comes from, and each label the
 * catalog names in words. Imports the plugin SDK at run time, like `./info`.
 */
import {
  labelledLevels,
  NOT_LABELLED,
  qualifyingLevels,
  readsLabelsOnPath,
  type PathsDeclaration,
  type ServicePlugin,
  type ServiceWord,
} from '@vaubaan/plugin-sdk';
import type { RiskEntry } from '@vaubaan/shared';

/**
 * Where the label that qualifies a permission comes from (risk model §4.4), read off the
 * plugin's `paths`: a service label read on each call (`call`, Vercel's environments), a
 * service label discovery gives the item (`discovery`, Stripe's mode), the owner's labels
 * of a level that qualifies permissions (`owner`, Gmail's correspondents), or none.
 */
export type LabelSource = 'call' | 'discovery' | 'owner' | 'none';

export interface LabelsInfo {
  readonly source: LabelSource;
  /** Every service label an entry of the catalog can be accepted in, in the order the catalog first names them. */
  readonly serviceLabels: readonly string[];
  /** The service's word for the level its labels sit on ("environment", "mode"); `null` when it has none. */
  readonly serviceWord: ServiceWord | null;
  /** The level whose owner's labels qualify permissions, in the service's word; `null` when none. */
  readonly qualifyingWord: ServiceWord | null;
  /** `plane.entity` of each entity a label sits on, the service's or a person's. */
  readonly carriers: readonly string[];
}

/** The labels a catalog entry names: its acceptable ones, then those it overrides. */
export function labelsNamedBy(entry: RiskEntry): string[] {
  return [
    ...new Set([...(entry.acceptable_in_envs ?? []), ...Object.keys(entry.vector_overrides ?? {})]),
  ];
}

/**
 * A label a catalog names, in words, from the plugin's `paths`: a service label with the
 * word of its level ("the environment production"), `unlabelled` on a level that qualifies
 * permissions as "anyone not labelled"; any other name as it is. Pure.
 */
export function labelWords(
  paths: Pick<PathsDeclaration, 'levels' | 'serviceLabels' | 'userLabels'>,
  label: string,
): string {
  const service = (paths.serviceLabels ?? []).find((l) => l.name === label);
  if (service) {
    const level = paths.levels.find((l) => l.entity === service.level);
    return `the ${level?.word.one ?? 'label'} ${service.word ?? service.name}`;
  }
  if (label === NOT_LABELLED && qualifyingLevels(paths).length > 0) return 'anyone not labelled';
  return label;
}

/** Where the labels that qualify a permission come from, read off the plugin's `paths`. */
export function labelsInfo(plugin: ServicePlugin): LabelsInfo {
  const labelled = new Set(labelledLevels(plugin.paths));
  const serviceLabels = [
    ...new Set(plugin.catalog.risks.flatMap((r) => r.acceptable_in_envs ?? [])),
  ];
  const wordOf = (entity: string | undefined): ServiceWord | null =>
    plugin.paths.levels.find((level) => level.entity === entity)?.word ?? null;
  const [qualifying] = qualifyingLevels(plugin.paths);
  const qualifyingWord = wordOf(qualifying);
  const qualified = plugin.catalog.risks.some((r) => r.qualified_by !== undefined);
  const source: LabelSource = qualified
    ? 'owner'
    : serviceLabels.length === 0
      ? 'none'
      : readsLabelsOnPath(plugin.paths)
        ? 'call'
        : 'discovery';
  return {
    source,
    serviceLabels,
    serviceWord: wordOf(plugin.paths.serviceLabels?.[0]?.level),
    qualifyingWord: qualified ? qualifyingWord : null,
    carriers: plugin.dataModel.planes.flatMap((plane) =>
      plane.entities.filter((e) => labelled.has(e.name)).map((e) => `${plane.slug}.${e.name}`),
    ),
  };
}

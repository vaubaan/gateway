/**
 * An SDK 6 plugin's actions as the catalog the rights editor, the templates and the mission
 * pages read (risk model §4.6): one entry per action, its facts as the vector, its type as the
 * level (root's actions at `root`), its default limit as the base quota, and one group per
 * action, so a template writes each action from its own row. No fallback: no catch-all action
 * exists (ADR fallback-risk-only-when-uncategorized). The decision never reads it: it judges
 * parts on the label's action ids (`parts-gateway.ts`).
 *
 * A plugin that declares no actions (SDK 5.x) shows an empty catalog: its calls are declined
 * (`NO_PARTS_PLUGIN_REASON`), nothing of its 5.x `catalog` is read.
 *
 * A bridge while the screens still read a catalog: it goes with the 5.x contract.
 */
import { rootTypeOf, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { ROOT_LEVEL, type MacroAction, type RiskCatalog, type RiskEntry } from '@vaubaan/shared';

type CatalogSource = Pick<ServicePlugin, 'id' | 'actions' | 'resourceTypes'>;

/** Built once per plugin: the callers cache what they derive by catalog. */
const BUILT = new WeakMap<CatalogSource, RiskCatalog>();

/** The catalog of a plugin: its actions' (SDK 6); empty when it declares none (SDK 5.x). */
export function catalogOfPlugin(plugin: CatalogSource): RiskCatalog {
  const built = BUILT.get(plugin);
  if (built) return built;
  const catalog =
    plugin.actions === undefined || plugin.resourceTypes === undefined
      ? { service: plugin.id, risks: [], macro_actions: [] }
      : catalogOfActions(plugin, plugin.actions, plugin.resourceTypes);
  BUILT.set(plugin, catalog);
  return catalog;
}

function catalogOfActions(
  plugin: CatalogSource,
  actions: NonNullable<ServicePlugin['actions']>,
  resourceTypes: NonNullable<ServicePlugin['resourceTypes']>,
): RiskCatalog {
  const root = rootTypeOf(resourceTypes)?.id;
  const levelOf = (type: string): string => (type === root ? ROOT_LEVEL : type);
  const risks: RiskEntry[] = actions.map((action) => ({
    id: action.id,
    label: action.label,
    reason: action.reason,
    matches: `${plugin.id}.${action.type}.W`,
    vector: action.facts,
    fallback: false,
    ...(action.deprecated === true ? { deprecated: true } : {}),
    ...(action.rateCeiling
      ? {
          infra_limits: {
            calls_per_minute_max: Math.max(
              1,
              Math.floor((action.rateCeiling.calls * 60) / action.rateCeiling.windowSeconds),
            ),
          },
        }
      : {}),
  }));
  const macro_actions: MacroAction[] = actions
    .filter((action) => action.deprecated !== true)
    .map((action) => ({
      id: action.id,
      label: action.label,
      description: action.reason,
      level: levelOf(action.type),
      entries: [
        {
          risk_id: action.id,
          quota: action.defaultLimit.limit,
          rate_limit: {
            max: action.defaultLimit.limit,
            window_seconds: action.defaultLimit.periodSeconds,
          },
        },
      ],
    }));
  return { service: plugin.id, risks, macro_actions };
}

/**
 * The actions each level decides: root's, then each type's (`SortingCatalogView.level_scope`).
 * A plugin of one type, the root (vaubaan): its user labels hold that type (`labelPathsOf`) and
 * its resource sits in one of them (`labelledRootTypeOf`), so that type decides every action,
 * root's included, as the engine reads a part on the label holding its resource.
 */
export function levelScopeOfActions(
  plugin: Required<Pick<ServicePlugin, 'actions' | 'resourceTypes'>>,
): Record<string, string[]> {
  const root = rootTypeOf(plugin.resourceTypes)?.id;
  const only = plugin.resourceTypes.length === 1 ? plugin.resourceTypes[0]?.id : undefined;
  const scope: Record<string, string[]> = { [ROOT_LEVEL]: [] };
  for (const type of plugin.resourceTypes)
    if (type.id !== root || type.id === only) scope[type.id] = [];
  for (const action of plugin.actions) {
    scope[action.type === root ? ROOT_LEVEL : action.type]?.push(action.id);
    if (only !== undefined) scope[only]?.push(action.id);
  }
  return scope;
}

/**
 * What one resource of a service is called on a page: the words of the types right under the
 * plugin's root, as its resource types declare them ("branch" / "branches"; several joined:
 * "domain or list"), the root's own when nothing hangs from it, or "item" for a plugin that
 * is gone or declares no resource types (SDK 5.x).
 * Every view model that carries it is filled from here, so a page never meets a service
 * without a noun.
 *
 * Pure; read by the server modules that fill the view models.
 */
import { rootTypeOf, type ResourceType, type ServiceWord } from '@vaubaan/plugin-sdk';

/** The noun of a service whose plugin is gone: the gateway's own plain word, never "resource". */
export const RESOURCE_NOUN_FALLBACK: ServiceWord = Object.freeze({
  one: 'item',
  other: 'items',
});

/** The words of the root's children, else the root's, else `RESOURCE_NOUN_FALLBACK`. */
export function resourceNounOf(
  plugin: { readonly resourceTypes?: readonly ResourceType[] } | null,
): ServiceWord {
  const types = plugin?.resourceTypes ?? [];
  const root = rootTypeOf(types);
  if (root === undefined) return RESOURCE_NOUN_FALLBACK;
  const children = types.filter((type) => type.parent === root.id);
  const words = (children.length > 0 ? children : [root]).map((type) => type.word);
  return {
    one: words.map((word) => word.one).join(' or '),
    other: words.map((word) => word.other).join(' and '),
  };
}

/**
 * What one resource of a service is called on a page: the word of the level a mission
 * ticks, as the plugin declares it on its paths (`grantWord` of `paths.grant`;
 * "repository" / "repositories"), or "item" for a plugin that is gone.
 * Every view model that carries it is filled from here, so a page never meets a service
 * without a noun.
 *
 * Pure; read by the server modules that fill the view models.
 */
import { grantWord, type ServicePlugin, type ServiceWord } from '@vaubaan/plugin-sdk';

/** The noun of a service whose plugin is gone: the gateway's own plain word, never "resource". */
export const RESOURCE_NOUN_FALLBACK: ServiceWord = Object.freeze({
  one: 'item',
  other: 'items',
});

/** The word of the plugin's granted level, else `RESOURCE_NOUN_FALLBACK` (a plugin that is gone). */
export function resourceNounOf(plugin: Pick<ServicePlugin, 'paths'> | null): ServiceWord {
  return plugin ? grantWord(plugin.paths) : RESOURCE_NOUN_FALLBACK;
}

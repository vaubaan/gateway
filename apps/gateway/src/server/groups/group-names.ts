/**
 * Names the groups for the pages (intent "See my directory's teams by their names";
 * handbook authentication, "Entra ID group names"): which groups come from an Entra ID
 * tenant is read from the sign-in providers configured now, and each group is named by
 * `groupNaming` (`lib/groups/group-naming.ts`). Built once by the composition root as
 * `root.groupNames`; the services that write a group's name into a sentence take it.
 */
import { groupNaming, groupNamingText, type GroupNaming } from '../../lib/groups/group-naming';
import { entraTenantOf, type SignInProvider } from '../config/sign-in';
import type { Clock } from '../store/clock';
import type { GroupRecord } from '../store/types';

export interface GroupNames {
  naming(group: GroupRecord): Promise<GroupNaming>;
  /** In the order of `groups`. */
  namings(groups: readonly GroupRecord[]): Promise<GroupNaming[]>;
  /** One line of text, where no link fits (`groupNamingText`). */
  text(group: GroupRecord): Promise<string>;
}

export interface GroupNamesDeps {
  /** The sign-in providers configured now (`SignInProvidersService.views`). */
  readonly signInProviders: () => Promise<
    readonly Pick<SignInProvider, 'id' | 'kind' | 'issuer'>[]
  >;
  readonly clock: Clock;
}

/** The ids of the sign-in providers that are an Entra ID tenant. */
export function entraSignInProviderIds(
  signInProviders: readonly Pick<SignInProvider, 'id' | 'kind' | 'issuer'>[],
): ReadonlySet<string> {
  return new Set(
    signInProviders
      .filter((p) => p.kind === 'oidc' && entraTenantOf(p.issuer) !== null)
      .map((p) => p.id),
  );
}

export function createGroupNames(deps: GroupNamesDeps): GroupNames {
  async function namings(groups: readonly GroupRecord[]): Promise<GroupNaming[]> {
    if (groups.length === 0) return [];
    const entra = entraSignInProviderIds(await deps.signInProviders());
    const now = deps.clock.now();
    return groups.map((group) =>
      groupNaming(
        group,
        group.source === 'idp' && group.signInProvider !== null && entra.has(group.signInProvider),
        now,
      ),
    );
  }
  async function naming(group: GroupRecord): Promise<GroupNaming> {
    const [named] = await namings([group]);
    if (!named) throw new Error('group naming: one group in, none out');
    return named;
  }
  return {
    naming,
    namings,
    text: async (group) => groupNamingText(await naming(group)),
  };
}

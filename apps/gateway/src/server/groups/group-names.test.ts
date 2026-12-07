/**
 * `root.groupNames`: which groups are Entra ID's is read from the sign-in providers
 * configured now, by their issuer; every other group is named as it always was.
 */
import { describe, expect, it } from 'vitest';

import { ManualClock } from '../store/clock';
import type { GroupRecord } from '../store/types';
import { createGroupNames, entraSignInProviderIds } from './group-names';

const ID = '3f2a1c4e-0000-4000-8000-00000000abcd';
const PROVIDERS = [
  {
    id: 'entra',
    kind: 'oidc' as const,
    issuer: new URL('https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0'),
  },
  { id: 'okta', kind: 'oidc' as const, issuer: new URL('https://acme.okta.com') },
  {
    id: 'common',
    kind: 'oidc' as const,
    issuer: new URL('https://login.microsoftonline.com/common/v2.0'),
  },
  { id: 'github', kind: 'github' as const, issuer: new URL('https://github.com') },
];

function group(overrides: Partial<GroupRecord>): GroupRecord {
  return {
    id: 'g1',
    name: ID,
    source: 'idp',
    signInProvider: 'entra',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('group names — Entra ID groups by their directory’s name', () => {
  it('an Entra ID tenant’s sign-in provider is told by its issuer', () => {
    expect([...entraSignInProviderIds(PROVIDERS)]).toEqual(['entra']);
  });

  it('names an Entra group by its directory, and any other group as today', async () => {
    const names = createGroupNames({
      signInProviders: async () => PROVIDERS,
      clock: new ManualClock(new Date('2026-12-07T00:00:00.000Z')),
    });
    const [entraRead, entraNever, okta, local] = await names.namings([
      group({ displayName: 'Platform', nameState: 'read' }),
      group({ id: 'g2' }),
      group({ id: 'g3', signInProvider: 'okta' }),
      group({ id: 'g4', name: 'reviewers', source: 'local', signInProvider: null }),
    ]);
    expect(entraRead?.label).toBe('Platform');
    expect(entraNever?.kind).toBe('not-read-yet');
    expect(okta).toMatchObject({ kind: 'name', label: ID });
    expect(local).toMatchObject({ kind: 'name', label: 'reviewers' });
    expect(await names.text(group({}))).toBe(`${ID} (name not read yet)`);
  });
});

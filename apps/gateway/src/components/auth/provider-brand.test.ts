import { describe, expect, it } from 'vitest';

import type { SignInProviderView } from '@/server/auth';

import { providerBrandOf } from './provider-brand';

// Only the fields the function reads matter here.
const view = (fields: Record<string, unknown>) => fields as unknown as SignInProviderView;
const oidc = (issuer: string) => view({ kind: 'oidc', issuer: new URL(issuer) });

describe('providerBrandOf', () => {
  it("names the provider of Vaubaan's installed-app clients", () => {
    for (const installed of ['google', 'microsoft', 'github'] as const) {
      expect(
        providerBrandOf(view({ kind: 'oidc', issuer: new URL('https://x.test'), installed })),
      ).toBe(installed);
    }
  });

  it('recognises a provider an administrator configured by its issuer', () => {
    expect(providerBrandOf(oidc('https://accounts.google.com'))).toBe('google');
    expect(providerBrandOf(oidc('https://login.microsoftonline.com/tenant-id/v2.0'))).toBe(
      'microsoft',
    );
    expect(providerBrandOf(view({ kind: 'github', issuer: new URL('https://github.com') }))).toBe(
      'github',
    );
  });

  it('gives no logo to any other provider, nor to email and password', () => {
    expect(providerBrandOf(oidc('https://keycloak.example.com/realms/acme'))).toBeNull();
    expect(providerBrandOf(oidc('https://accounts.google.com.evil.test'))).toBeNull();
    expect(providerBrandOf(view({ kind: 'local' }))).toBeNull();
  });
});

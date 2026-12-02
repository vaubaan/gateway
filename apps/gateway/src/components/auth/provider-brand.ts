/**
 * Which brand's logo a sign-in provider's button carries (style guide §1: a sign-in
 * provider's own logo is not decoration). Vaubaan's installed-app clients name their
 * provider; a sign-in provider an administrator configured is recognised by its issuer:
 * Google's, Microsoft Entra ID's (any tenant, any national cloud), or GitHub (github.com or
 * an Enterprise Server). Any other carries no logo: its name alone.
 */
import type { SignInProviderView } from '@/server/auth';

export type ProviderBrand = 'google' | 'microsoft' | 'github';

const GOOGLE_HOSTS: ReadonlySet<string> = new Set(['accounts.google.com']);
const MICROSOFT_HOSTS: ReadonlySet<string> = new Set([
  'login.microsoftonline.com',
  'login.microsoftonline.us',
  'login.partner.microsoftonline.cn',
  'sts.windows.net',
]);

export function providerBrandOf(signInProvider: SignInProviderView): ProviderBrand | null {
  if (signInProvider.kind === 'local') return null;
  if (signInProvider.installed) return signInProvider.installed;
  if (signInProvider.kind === 'github') return 'github';
  const host = signInProvider.issuer.host;
  if (GOOGLE_HOSTS.has(host)) return 'google';
  if (MICROSOFT_HOSTS.has(host)) return 'microsoft';
  return null;
}

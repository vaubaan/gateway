/**
 * The sign-in buttons carry their provider's official logo (intent "Recognise each
 * sign-in provider by its own logo"): Google and Microsoft in their own colours, GitHub in
 * the button's ink, all hidden from assistive technology so the button's name stays
 * "Continue with …".
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { InstalledSignIn } from '@/components/auth/InstalledSignIn';
import { ProviderLogo } from '@/components/auth/ProviderLogo';

const providers = [
  { id: 'google', name: 'Google', brand: 'google' as const },
  { id: 'microsoft', name: 'Microsoft', brand: 'microsoft' as const },
  { id: 'github', name: 'GitHub', brand: 'github' as const },
  { id: 'acme', name: 'Acme SSO', brand: null },
];

describe('the logos of the sign-in buttons', () => {
  const html = renderToStaticMarkup(
    <InstalledSignIn providers={providers} purpose="sign-in" returnTo="/" primary />,
  );

  it('puts each provider’s official logo before "Continue with …", and none on another', () => {
    for (const brand of ['google', 'microsoft', 'github']) {
      expect(html).toContain(`data-provider-logo="${brand}"`);
    }
    expect(html.match(/data-provider-logo=/g)).toHaveLength(3);
    expect(html).toMatch(/data-provider-logo="google"[\s\S]*Continue with Google/);
  });

  it('keeps Google’s and Microsoft’s colours; GitHub takes the ink off the accent', () => {
    for (const colour of ['#EA4335', '#4285F4', '#FBBC05', '#34A853'])
      expect(html).toContain(colour);
    for (const colour of ['#F25022', '#7FBA00', '#00A4EF', '#FFB900'])
      expect(html).toContain(colour);
    expect(renderToStaticMarkup(<ProviderLogo brand="github" />)).toContain('fill="currentColor"');
  });

  it('hides the logo from assistive technology, so the button is named by its words', () => {
    const logo = renderToStaticMarkup(<ProviderLogo brand="google" />);
    expect(logo).toMatch(/^<span aria-hidden="true"/);
  });

  it('sets the logo of the primary button on a white tile', () => {
    expect(renderToStaticMarkup(<ProviderLogo brand="google" onAccent />)).toContain('bg-white');
    expect(renderToStaticMarkup(<ProviderLogo brand="google" />)).not.toContain('bg-white');
  });
});

/**
 * The token guide of the connect page (`TokenGuide`), rendered to static
 * markup from a `ConnectableService`: how wide to grant and why, the steps
 * with their menu path drawn as a bar, page, command and screenshot, the documentation, the
 * expiry by who knows it; the permissions by name and access, without the
 * tools they serve; under a preset, what it covers, grouped by the service's
 * categories, nothing to tick.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  expiryWords,
  permissionGroups,
  permissionLines,
  TokenGuide,
} from '@/components/accounts/TokenGuide';
import type { ConnectableService, TokenGuideView } from '@/server/accounts';

const GUIDE: TokenGuideView = {
  steps: [
    {
      do: 'Open the tokens page.',
      url: 'https://service.example.com/tokens',
      path: ['Settings', 'Developer settings', 'Tokens'],
      figure: null,
    },
    { do: 'Run the command.', code: 'acme tokens create --all', figure: null },
    {
      do: 'Tick the permissions below.',
      screenshot: 'token-form.webp',
      figure: {
        url: '/reference/acme/connect/token-form.webp',
        alt: 'The new token form',
        attribution: 'Acme docs, 2026-11 · from docs.acme.example (CC BY 4.0)',
      },
    },
    { do: 'Copy the token and paste it here.', figure: null },
  ],
  reach: {
    what: 'Repository access',
    grant: 'All repositories',
    why: 'Each mission narrows what an agent may do.',
  },
  permissions: [
    { name: 'Contents', access: 'read', category: null },
    { name: 'Contents', access: 'read-write', category: null },
    { name: 'Metadata', access: 'read', category: null },
  ],
  noChoice: null,
  preset: null,
  accessWords: null,
  expiry: { kind: 'service-reports' },
  docsUrl: 'https://service.example.com/docs/tokens',
};

function service(
  guide: TokenGuideView,
  alternatives: ConnectableService['alternatives'] = [],
): ConnectableService {
  return {
    id: 'acme',
    displayName: 'Acme',
    description: null,
    icon: null,
    resource_noun: { one: 'resource', other: 'resources' },
    kind: 'api-key',
    redirects: false,
    viaBroker: false,
    brokerAttested: null,
    viaInstalledClient: false,
    fields: [],
    alternatives,
    createUrl: 'https://service.example.com/tokens',
    label: 'personal access token',
    guide,
    unavailable: null,
  };
}

describe('the token guide of the connect page', () => {
  const html = renderToStaticMarkup(
    <TokenGuide serviceName="Acme" service={service(GUIDE)} formId="f" />,
  );

  it('says how wide to grant, and why, above the steps', () => {
    expect(html).toContain('Repository access: All repositories');
    expect(html.indexOf('Each mission narrows')).toBeLessThan(
      html.indexOf('Open the tokens page.'),
    );
  });

  it("draws the menus as one bar that starts with the service's name, before the sentence", () => {
    const segments = [...html.matchAll(/data-testid="guide-path-segment">([^<]*)</g)].map(
      (m) => m[1],
    );
    expect(segments).toEqual(['Settings', 'Developer settings', 'Tokens']);
    expect(html).toMatch(
      /<ol class="path [^"]*" aria-label="Where to click at Acme"><li[^>]*>Acme<\/li>/,
    );
    expect(html.indexOf('Developer settings')).toBeLessThan(html.indexOf('Open the tokens page.'));
    expect(html).toContain('›');
  });

  it('makes the last menu, where to click, stand out from the plain ones', () => {
    expect(html).toMatch(
      /class="vb-tokenguide-pathTarget[^"]*" data-testid="guide-path-segment">Tokens</,
    );
    expect(html).toMatch(
      /class="vb-tokenguide-pathSegment[^"]*" data-testid="guide-path-segment">Settings</,
    );
  });

  it('shows a screenshot under its step, with its provenance, and none elsewhere', () => {
    const figures = [...html.matchAll(/<figure[^>]*>(.*?)<\/figure>/g)].map((m) => m[1] ?? '');
    expect(figures).toHaveLength(1);
    expect(figures[0]).toMatch(
      /<img src="\/reference\/acme\/connect\/token-form\.webp" alt="The new token form" loading="lazy"\/>/,
    );
    expect(figures[0]).toContain(
      '<figcaption>Acme docs, 2026-11 · from docs.acme.example (CC BY 4.0)</figcaption>',
    );
    expect(html.indexOf('Tick the permissions below.')).toBeLessThan(html.indexOf('<figure'));
  });

  it('links a step to its page and shows its command as code to copy', () => {
    expect(html).toMatch(
      /Open the tokens page\. \(<a href="https:\/\/service\.example\.com\/tokens"/,
    );
    expect(html).toMatch(
      /<pre[^>]*aria-label="Command to copy"[^>]*><code>acme tokens create --all<\/code>/,
    );
  });

  it('links the service documentation and asks to tick every permission', () => {
    expect(html).toContain('href="https://service.example.com/docs/tokens"');
    expect(html).toContain('Tick all of them');
  });

  it('lists each permission once, by name and access, without the tools it serves', () => {
    expect(permissionLines(GUIDE.permissions)).toEqual([
      { name: 'Contents', write: true },
      { name: 'Metadata', write: false },
    ]);
    const permissions = html.slice(html.indexOf('data-testid="token-permissions"'));
    expect(permissions.match(/>Contents</g)).toHaveLength(1);
    expect(permissions).toContain('read and write');
    expect(permissions).toContain('>Metadata<');
    expect(permissions).not.toMatch(/\bfor [A-Z]/);
  });

  it('says nothing of a choice the service offers', () => {
    expect(html).not.toContain('data-testid="token-no-choice"');
  });

  it("says in the plugin's words that the service's token offers no permission choice", () => {
    const sentence = 'A Railway token has no permission to choose: it opens its whole workspace.';
    const noChoice = renderToStaticMarkup(
      <TokenGuide
        serviceName="Acme"
        service={service({ ...GUIDE, permissions: [], noChoice: sentence })}
        formId="f"
      />,
    );
    expect(noChoice).toContain(sentence);
    expect(noChoice).not.toContain('data-testid="token-permissions"');
  });

  it('words the expiry by who knows it', () => {
    expect(expiryWords('Acme', { kind: 'service-reports' })).toMatch(/tells this gateway the date/);
    expect(expiryWords('Acme', { kind: 'person-types', recommendedDays: 90 })).toMatch(
      /about 90 days at Acme\. Acme does not tell this gateway the date/,
    );
    expect(expiryWords('Acme', { kind: 'none', reason: 'Delete it to end it.' })).toBe(
      'Delete it to end it.',
    );
  });
});

describe('the token guide of a key with alternatives', () => {
  const alternatives = [
    {
      id: 'team',
      label: 'Team',
      fields: ['team_id'],
      steps: [{ do: 'Copy the Team ID.', figure: null }],
    },
    {
      id: 'project',
      label: 'One project',
      help: 'A token scoped to one project.',
      fields: ['project_id'],
      steps: [{ do: 'Copy the Project ID.', figure: null }],
    },
  ];
  const html = renderToStaticMarkup(
    <TokenGuide
      serviceName="Acme"
      service={service(GUIDE, alternatives)}
      chosen="project"
      formId="connect-form"
    />,
  );

  it('starts with a radio bound to the form, the chosen one checked', () => {
    const radios = [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio).toContain('name="alternative"');
      expect(radio).toContain('form="connect-form"');
    }
    expect(radios[0]).toContain('value="team"');
    expect(radios[0]).not.toContain('checked');
    expect(radios[1]).toContain('value="project"');
    expect(radios[1]).toContain('checked=""');
    expect(html).toContain('A token scoped to one project.');
    expect(html.indexOf('type="radio"')).toBeLessThan(html.indexOf('Copy the Team ID.'));
  });

  it('says the scope once: the choice, without the note that would repeat it', () => {
    expect(html).not.toContain('data-testid="token-reach"');
  });

  it("puts each alternative's steps in its panel, before the shared steps", () => {
    expect(html).toMatch(/<li data-alternative-panel="0">Copy the Team ID\./);
    expect(html).toMatch(/<li data-alternative-panel="1">Copy the Project ID\./);
    expect(html.indexOf('Copy the Project ID.')).toBeLessThan(
      html.indexOf('Open the tokens page.'),
    );
    expect(html).toMatch(/<li><ol class="path [^"]*"[^>]*>.*?<\/ol>Open the tokens page\./);
  });
});

describe('the token guide of a service whose steps choose a preset', () => {
  const guide: TokenGuideView = {
    ...GUIDE,
    preset: 'Full access',
    accessWords: { read: 'Read only', readWrite: 'Read and write' },
    permissions: [
      { name: 'Project settings', access: 'read', category: 'Project' },
      { name: 'Database', access: 'read', category: 'Database' },
      { name: 'Advisors', access: 'read', category: 'Project' },
      { name: 'Migrations', access: 'read-write', category: 'Database' },
    ],
  };
  const html = renderToStaticMarkup(
    <TokenGuide serviceName="Acme" service={service(guide)} formId="f" />,
  );
  const permissions = html.slice(html.indexOf('data-testid="token-permissions"'));

  it('asks to tick nothing: the preset sets every permission', () => {
    expect(html).not.toContain('Permissions to tick');
    expect(html).not.toContain('Tick all of them');
    expect(permissions).toContain('What Full access covers');
    expect(permissions).toContain('Nothing to tick: Full access sets every permission.');
  });

  it('lists what the preset covers folded, for reference', () => {
    expect(permissions).toContain('data-testid="token-preset-covers"');
    expect(permissions).toContain('aria-expanded="false"');
    expect(permissions).toContain('Show the 4 permissions the tools use');
    expect(permissions).toMatch(/<div id="[^"]*" class="[^"]*" hidden="">/);
  });

  it("groups the permissions under the service's categories, in the order the plugin gives", () => {
    expect(permissionGroups(guide.permissions).map((g) => g.category)).toEqual([
      'Project',
      'Database',
    ]);
    expect(permissions.indexOf('>Project<')).toBeLessThan(permissions.indexOf('>Advisors<'));
    expect(permissions.indexOf('>Advisors<')).toBeLessThan(permissions.indexOf('>Database<'));
    expect(permissions.indexOf('>Database<')).toBeLessThan(permissions.indexOf('>Migrations<'));
  });

  it("words each access in the service's words", () => {
    expect(permissions).toContain('Read only');
    expect(permissions).toContain('Read and write');
    expect(permissions).not.toContain('>read and write<');
  });

  it('keeps the list to tick for a service whose guide names no preset', () => {
    expect(permissionGroups(GUIDE.permissions)).toEqual([
      { category: null, lines: permissionLines(GUIDE.permissions) },
    ]);
  });
});

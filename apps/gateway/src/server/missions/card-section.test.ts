import { githubPlugin } from '@vaubaan/plugin-github';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { PluginRegistry, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { missionCardSection } from './card-section';

const publicUrl = new URL('https://gateway.acme.example');
const items = [{ ref: 'acme/app', name: 'acme/app' }];

function withCard(missionCard: ServicePlugin['missionCard']): PluginRegistry {
  return new PluginRegistry([{ ...githubPlugin, missionCard }]);
}

describe('missionCardSection', () => {
  it("gives GitHub's card the git remote of its repository, at this gateway", () => {
    const section = missionCardSection({
      registry: new PluginRegistry([githubPlugin]),
      publicUrl,
      service: 'github',
      items,
    });
    expect(section).toEqual({
      title: 'Git remote',
      lines: [
        { text: 'acme/app', value: 'https://gateway.acme.example/git/github/acme/app.git' },
        { text: 'The mission key is the password; nothing else is needed.' },
      ],
    });
  });

  it('is null for a plugin without a section, or one it does not serve', () => {
    const registry = new PluginRegistry([vercelPlugin]);
    expect(missionCardSection({ registry, publicUrl, service: 'vercel', items })).toBeNull();
    expect(missionCardSection({ registry, publicUrl, service: 'github', items })).toBeNull();
  });

  it('draws nothing of a section past the limits, nor of one that throws', () => {
    const long = withCard(() => ({ title: 'x'.repeat(41), lines: [{ text: 'a' }] }));
    expect(missionCardSection({ registry: long, publicUrl, service: 'github', items })).toBeNull();
    const twoLines = withCard(() => ({ title: 'Remote', lines: [{ text: 'a\nb' }] }));
    expect(
      missionCardSection({ registry: twoLines, publicUrl, service: 'github', items }),
    ).toBeNull();
    const throwing = withCard(() => {
      throw new Error('boom');
    });
    expect(
      missionCardSection({ registry: throwing, publicUrl, service: 'github', items }),
    ).toBeNull();
  });

  it('keeps only the fields of a line', () => {
    const extra = withCard(() => ({
      title: 'Remote',
      lines: [{ text: 'a', value: 'b', html: '<b>' } as never],
    }));
    expect(missionCardSection({ registry: extra, publicUrl, service: 'github', items })).toEqual({
      title: 'Remote',
      lines: [{ text: 'a', value: 'b' }],
    });
  });
});

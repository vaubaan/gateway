import type { ResourceType } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { RESOURCE_NOUN_FALLBACK, resourceNounOf } from './resource-noun';

const type = (id: string, one: string, other: string, parent?: string): ResourceType => ({
  id,
  word: { one, other },
  ...(parent !== undefined ? { parent } : {}),
});

/**
 * Every plugin of the repository's noun. Four changed when the noun left the 5.x paths for
 * the resource types (lot 7 step 4, supervisor's N1): asana project -> workspace, gmail
 * mailbox -> correspondent, railway environment -> project, vaubaan account -> gateway account.
 */
const NOUNS: Readonly<Record<string, string>> = {
  asana: 'workspace/workspaces',
  axonaut: 'company file/company files',
  brevo: 'domain or list/domains and lists',
  caldav: 'calendar/calendars',
  'cloudflare-dns': 'zone/zones',
  context7: 'library index/library indexes',
  fly: 'app/apps',
  github: 'branch/branches',
  'github-org': 'secret or variable/secrets and variables',
  'github-projects': 'project/projects',
  gmail: 'correspondent/correspondents',
  'google-calendar': 'calendar/calendars',
  'google-drive': 'drive or folder/drives or folders',
  'meta-ads': 'ad account/ad accounts',
  miro: 'board/boards',
  mux: 'environment/environments',
  notion: 'teamspace or private space/teamspaces and private spaces',
  onedrive: 'drive or folder/drives or folders',
  outlook: 'mailbox or calendar/mailboxes and calendars',
  posthog: 'project/projects',
  railway: 'project/projects',
  resend: 'domain or segment/domains and segments',
  ssh: 'host/hosts',
  stripe: 'mode/modes',
  supabase: 'project/projects',
  'upstash-redis': 'database/databases',
  vaubaan: 'gateway account/gateway accounts',
  vercel: 'project/projects',
};

describe('resourceNounOf', () => {
  it('is the word of the type right under the root, not of the types below it', () => {
    const types = [
      type('repository', 'repository', 'repositories'),
      type('branch', 'branch', 'branches', 'repository'),
      type('file', 'file', 'files', 'branch'),
    ];
    expect(resourceNounOf({ resourceTypes: types })).toEqual({ one: 'branch', other: 'branches' });
  });

  it('joins the words of several types under the root', () => {
    const types = [
      type('account', 'account', 'accounts'),
      type('domain', 'domain', 'domains', 'account'),
      type('list', 'list', 'lists', 'account'),
    ];
    expect(resourceNounOf({ resourceTypes: types })).toEqual({
      one: 'domain or list',
      other: 'domains and lists',
    });
  });

  it("is the root's word when nothing hangs from it", () => {
    const types = [type('account', 'gateway account', 'gateway accounts')];
    expect(resourceNounOf({ resourceTypes: types })).toEqual({
      one: 'gateway account',
      other: 'gateway accounts',
    });
  });

  it('falls back to item / items for a plugin that is gone or declares no resource types', () => {
    expect(resourceNounOf(null)).toBe(RESOURCE_NOUN_FALLBACK);
    expect(resourceNounOf({})).toBe(RESOURCE_NOUN_FALLBACK);
  });

  it('names what each plugin of the repository reaches, the four changed by SDK 6 included', () => {
    expect(
      Object.fromEntries(
        REPOSITORY_PLUGINS.map((plugin) => {
          const noun = resourceNounOf(plugin);
          return [plugin.id, `${noun.one}/${noun.other}`];
        }),
      ),
    ).toEqual(NOUNS);
  });
});

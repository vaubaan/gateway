import { describe, expect, it } from 'vitest';

import {
  cleanName,
  echoOfForm,
  editableMetadataKeys,
  serviceLabelOf,
  parseListValue,
  readCredentialFields,
  readCredentialForm,
  resolveReturnTo,
  storedTypesOf,
  usableResourcesOf,
  type FormFields,
} from './input';
import { API_KEY_SPEC, PUBLIC_URL } from '../../../tests/support/accounts/testing';

describe('readCredentialFields', () => {
  it('trims, splits secret from visible values and skips blank optional fields', () => {
    const read = readCredentialFields(API_KEY_SPEC.fields, {
      token: '  tok-123  ',
      team_id: 'team_abc',
      note: '   ',
      unknown: 'ignored',
    });
    expect(read.problems).toEqual([]);
    expect(read.values).toEqual({ token: 'tok-123', team_id: 'team_abc' });
    expect(read.visible).toEqual({ team_id: 'team_abc' });
  });

  it('names every problem by field label and never echoes a value', () => {
    const read = readCredentialFields(API_KEY_SPEC.fields, { token: '', team_id: 'nope-SECRET' });
    expect(read.problems).toEqual([
      'Access token is required',
      'Team ID does not have the expected format',
    ]);
    expect(read.problems.join(' ')).not.toContain('nope-SECRET');
    // The same problems by field, for a form that marks the field itself.
    expect(read.invalid).toEqual({ token: 'required', team_id: 'format' });
  });
});

describe('echoOfForm — what a refused form is drawn with again', () => {
  it('keeps the name and the non-secret values, and never a secret', () => {
    const echo = echoOfForm(
      API_KEY_SPEC,
      { token: 'tok-SECRET-VALUE', team_id: 'not-a-team', note: '  for the audit  ' },
      '  Acme   sandbox ',
    );
    expect(echo).toEqual({
      name: 'Acme sandbox',
      // A value in error is kept too: the person corrects it instead of typing it again.
      values: { team_id: 'not-a-team', note: 'for the audit' },
      invalid: { team_id: 'format' },
    });
    expect(JSON.stringify(echo)).not.toContain('tok-SECRET-VALUE');
  });

  it('says which field is missing, and keeps nothing of a field left blank', () => {
    expect(echoOfForm(API_KEY_SPEC, { team_id: 'team_abc' }, null)).toEqual({
      name: '',
      values: { team_id: 'team_abc' },
      invalid: { token: 'required' },
    });
  });
});

describe('readCredentialForm — a key with alternatives (a team or one project)', () => {
  const FORM: FormFields = {
    fields: [
      { name: 'token', label: 'Access token', secret: true },
      { name: 'team_id', label: 'Team ID', secret: false, pattern: '^team_[a-z]+$' },
      { name: 'project_id', label: 'Project ID', secret: false },
    ],
    alternatives: [
      { id: 'team', label: 'Team', fields: ['team_id'], steps: [{ do: 'a' }] },
      { id: 'project', label: 'One project', fields: ['project_id'], steps: [{ do: 'b' }] },
    ],
  };

  it('reads the shared fields and the chosen one, and drops the others', () => {
    const read = readCredentialForm(
      FORM,
      { token: 'tok', team_id: 'team_abc', project_id: 'prj_1' },
      'project',
    );
    expect(read.problems).toEqual([]);
    expect(read.alternative).toBe('project');
    expect(read.values).toEqual({ token: 'tok', project_id: 'prj_1' });
    expect(read.visible).toEqual({ project_id: 'prj_1' });
  });

  it("requires the chosen alternative's fields, not the other's", () => {
    const read = readCredentialForm(FORM, { token: 'tok', team_id: 'team_abc' }, 'project');
    expect(read.problems).toEqual(['Project ID is required']);
    expect(read.invalid).toEqual({ project_id: 'required' });
  });

  it('without a choice, takes the only alternative whose fields hold a value', () => {
    const read = readCredentialForm(FORM, { token: 'tok', team_id: 'team_abc' }, null);
    expect(read.problems).toEqual([]);
    expect(read.alternative).toBe('team');
    expect(read.values).toEqual({ token: 'tok', team_id: 'team_abc' });
  });

  it('refuses no choice with no field, the fields of both, or an unknown choice', () => {
    expect(readCredentialForm(FORM, { token: 'tok' }, '').problems).toEqual([
      'choose Team or One project',
    ]);
    expect(
      readCredentialForm(FORM, { token: 'tok', team_id: 'team_a', project_id: 'prj_1' }, null)
        .problems,
    ).toEqual(['choose Team or One project, not both: fill the fields of one']);
    expect(readCredentialForm(FORM, { token: 'tok', team_id: 'team_a' }, 'org').problems).toEqual([
      'choose Team or One project',
    ]);
  });

  it('a refused form comes back with its choice, never the secret', () => {
    const echo = echoOfForm(FORM, { token: 'tok-SECRET', project_id: '' }, 'x', 'project');
    expect(echo).toEqual({
      name: 'x',
      values: {},
      invalid: { project_id: 'required' },
      alternative: 'project',
    });
  });

  it('a spec without alternatives reads every field, as before', () => {
    const read = readCredentialForm(API_KEY_SPEC, { token: 'tok', team_id: 'team_abc' }, 'team');
    expect(read.alternative).toBeNull();
    expect(read.values).toEqual({ token: 'tok', team_id: 'team_abc' });
  });
});

describe('resolveReturnTo — return URL limited to public_url', () => {
  it('accepts a path and an absolute URL of the public origin', () => {
    expect(resolveReturnTo('/missions/new?step=2#c', PUBLIC_URL)).toBe('/missions/new?step=2#c');
    expect(resolveReturnTo('https://gateway.example.com/accounts', PUBLIC_URL)).toBe('/accounts');
    expect(resolveReturnTo('accounts', PUBLIC_URL)).toBe('/accounts');
  });

  it.each([
    'https://evil.example.net/accounts',
    '//evil.example.net/x',
    '/\\evil.example.net/x',
    'http://gateway.example.com/accounts',
    'https://gateway.example.com:8443/x',
    'https://gateway.example.com.evil.example.net/',
    'https://gateway.example.com@evil.example.net/',
    'javascript:alert(1)',
    'data:text/html,x',
    // normalise to a path starting with `//`: another origin once used as a Location
    '/.//a//evil.example.net/x',
    '/x/..//a//evil.example.net',
    'https://gateway.example.com//a//evil.example.net',
    // a browser strips tab / LF / CR before parsing
    '/\t/evil.example.net/x',
    '/\n/evil.example.net/x',
    '/\r\\evil.example.net/x',
  ])('refuses %j', (raw) => {
    expect(resolveReturnTo(raw, PUBLIC_URL)).toBeNull();
  });

  it('answers null for an absent value', () => {
    expect(resolveReturnTo(null, PUBLIC_URL)).toBeNull();
    expect(resolveReturnTo('', PUBLIC_URL)).toBeNull();
  });
});

describe('owner edits', () => {
  it('normalizes an account or resource name', () => {
    expect(cleanName('  My \n GitHub  ')).toBe('My GitHub');
    expect(cleanName('   ')).toBeNull();
    expect(cleanName('x'.repeat(200))).toHaveLength(80);
  });

  it('reads the service label discovery gives, in the label grammar, or none', () => {
    expect(serviceLabelOf(' Live ')).toBe('live');
    expect(serviceLabelOf('pre-prod-2')).toBe('pre-prod-2');
    expect(serviceLabelOf('')).toBeNull();
    expect(serviceLabelOf('2prod')).toBeNull();
    expect(serviceLabelOf('prod*')).toBeNull();
    expect(serviceLabelOf('prod staging')).toBeNull();
  });

  it('offers only string-list metadata keys for editing', () => {
    expect(
      editableMetadataKeys({
        kind: 'domain',
        domain_id: 'd_1',
        internal_domains: [],
        allowlist_addresses: ['a@example.com'],
        mixed: ['a', 1],
        nested: { a: [] },
      }),
    ).toEqual(['allowlist_addresses', 'internal_domains']);
    expect(editableMetadataKeys(null)).toEqual([]);
  });

  it('parses a list value, lower-cased and de-duplicated', () => {
    expect(parseListValue('Acme.com, example.org\n acme.com')).toEqual({
      ok: true,
      list: ['acme.com', 'example.org'],
    });
    expect(parseListValue('   ')).toEqual({ ok: true, list: [] });
    expect(parseListValue('x'.repeat(300)).ok).toBe(false);
    expect(
      parseListValue(Array.from({ length: 201 }, (_, i) => `d${i}.example.com`).join(' ')).ok,
    ).toBe(false);
  });
});

describe('usableResourcesOf', () => {
  it('keeps a level an SDK 5.x plugin grants and drops any other', () => {
    const { usable } = usableResourcesOf(
      'brevo',
      [
        { service: 'brevo', ref: '12', displayName: 'news', level: 'list' },
        { service: 'brevo', ref: '13', displayName: 'odd', level: 'campaign' },
        { service: 'brevo', ref: 'acme.com', displayName: 'acme.com' },
      ],
      { types: ['domain', 'list'], required: false },
    );
    expect(usable.map((r) => [r.ref, r.level])).toEqual([
      ['12', 'list'],
      ['13', null],
      ['acme.com', null],
    ]);
  });

  it('gives an SDK 5.x plugin granting one level that level where it lists none, as the rules read it', () => {
    const { usable } = usableResourcesOf(
      'depot',
      [
        { service: 'depot', ref: 'a', displayName: 'a' },
        { service: 'depot', ref: 'b', displayName: 'b', level: 'region' },
        { service: 'depot', ref: 'c', displayName: 'c', level: 'space' },
      ],
      { types: ['space'], required: false },
    );
    expect(usable.map((r) => [r.ref, r.level])).toEqual([
      ['a', 'space'],
      ['b', 'space'],
      ['c', 'space'],
    ]);
    expect(
      usableResourcesOf('depot', [{ service: 'depot', ref: 'a', displayName: 'a' }], {
        types: [],
        required: false,
      }).usable[0]?.level,
    ).toBeNull();
  });

  it("stores an SDK 6 resource's type, parent and non-empty rule fields (migration 0080)", () => {
    const types = storedTypesOf({
      resourceTypes: [{ id: 'repository' }, { id: 'branch' }],
      paths: { grant: ['root'] },
    });
    expect(types).toEqual({ types: ['repository', 'branch'], required: true });
    const { usable } = usableResourcesOf(
      'github',
      [
        {
          service: 'github',
          ref: 'ada/shop:main',
          displayName: 'main',
          type: 'branch',
          parent: 'ada/shop',
          fields: { protection: 'protected', empty: '' },
        },
        { service: 'github', ref: 'ada/shop', displayName: 'shop', type: 'repository' },
      ],
      types,
    );
    expect(usable.map((r) => [r.ref, r.level, r.parentRef, r.fields])).toEqual([
      ['ada/shop:main', 'branch', 'ada/shop', { protection: 'protected' }],
      ['ada/shop', 'repository', null, null],
    ]);
  });
  it("leaves out an SDK 6 resource naming none of its plugin's types, or one it does not declare: no rule could catch it", () => {
    const stored = storedTypesOf({ resourceTypes: [{ id: 'project' }] });
    const { usable, unusable } = usableResourcesOf(
      'vercel',
      [
        { service: 'vercel', ref: 'prj_1', displayName: 'web', type: 'project' },
        // No type: even on a plugin declaring one, SDK 6 names it.
        { service: 'vercel', ref: 'prj_2', displayName: 'api' },
        // A type the plugin does not declare.
        { service: 'vercel', ref: 'prj_3', displayName: 'docs', type: 'team' },
        // The 5.x field is not read from an SDK 6 plugin.
        { service: 'vercel', ref: 'prj_4', displayName: 'blog', level: 'project' },
      ],
      stored,
    );
    expect(usable.map((r) => [r.ref, r.level])).toEqual([['prj_1', 'project']]);
    expect(unusable).toBe(3);
  });
});

/**
 * The qualifier conversion of a ported plugin (porting/qualifiers.yaml; handbook
 * plugin-sdk-6-porting, "Qualified rights"): every 5.x qualifier names the label its rights go
 * to, never a silent fallback to the base id.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { ServicePlugin } from '../../src/plugin.ts';
import { formerQualifiersOf, parseQualifiers, qualifiersIssues } from '../../src/qualifiers.ts';
import { assertQualifiers } from '../../src/testing/index.ts';

const VERCEL = `service: vercel
qualifiers:
  - qualifier: prod
    label: production
    type: environment
    name: production
  - qualifier: preview
    label: preview
    type: environment
    name: preview
  - qualifier: development
    label: development
    type: environment
    name: development
`;

const resourceTypes = [
  { id: 'team' },
  { id: 'project', parent: 'team' },
  { id: 'environment', parent: 'project', fields: [{ name: 'target' }] },
];

const catalog = {
  risks: [
    { id: 'vercel.deploy', acceptable_in_envs: ['preview', 'development', 'prod'] },
    { id: 'vercel.project-read' },
  ],
};

const declaration = (formerQualifiers: readonly string[]) => ({
  service: 'vercel',
  resourceTypes,
  formerQualifiers,
});

describe('formerQualifiersOf — the words a 5.x declaration qualifies risks with', () => {
  it("reads the catalog's acceptable_in_envs and, while they last, the service labels", () => {
    expect(formerQualifiersOf({ catalog })).toEqual(['development', 'preview', 'prod']);
    expect(
      formerQualifiersOf({
        catalog: { risks: [] },
        paths: { serviceLabels: [{ name: 'live' }, { name: 'test' }] },
      }),
    ).toEqual(['live', 'test']);
  });

  it('reads a definition of any shape without throwing', () => {
    expect(formerQualifiersOf({})).toEqual([]);
    expect(formerQualifiersOf({ catalog: { risks: 'none' }, paths: { serviceLabels: 3 } })).toEqual(
      [],
    );
  });
});

describe('parseQualifiers — the file', () => {
  it('reads a rule on the name and one on a field', () => {
    expect(parseQualifiers(VERCEL).qualifiers[0]).toEqual({
      qualifier: 'prod',
      label: 'production',
      type: 'environment',
      field: 'name',
      value: 'production',
    });
    const stripe = parseQualifiers(
      'service: stripe\nqualifiers:\n  - { qualifier: live, label: live, type: account, field: mode, value: live }\n',
    );
    expect(stripe.qualifiers[0]).toMatchObject({ field: 'mode', value: 'live' });
  });

  it('refuses an entry giving both or neither of name and field/value', () => {
    const one = (entry: string) => () =>
      parseQualifiers(`service: x\nqualifiers:\n  - { qualifier: q, label: l, type: t${entry} }\n`);
    expect(one('')).toThrow(/either name, or field and value/);
    expect(one(', name: n, field: f, value: v')).toThrow(/either name, or field and value/);
    expect(one(', field: f')).toThrow(/field and value, both words/);
    expect(() => parseQualifiers('service: x\n')).toThrow(/not a qualifier conversion/);
  });
});

describe('qualifiersIssues — against the declaration', () => {
  it('passes when each former qualifier names a label of a declared type', () => {
    expect(
      qualifiersIssues(parseQualifiers(VERCEL), declaration(['development', 'preview', 'prod'])),
    ).toEqual([]);
  });

  it('fails on a former qualifier with no entry: its rights would widen to the base id', () => {
    expect(
      qualifiersIssues(
        parseQualifiers(VERCEL),
        declaration(['development', 'preview', 'prod', 'staging']),
      ),
    ).toEqual([
      "qualifier 'staging': the SDK 5 declaration qualifies risks with it, and no entry says the label its rights go to",
    ]);
  });

  it('fails on a stray word, a twin, a bad label, an unknown type or field, a pattern', () => {
    const text = `service: vercel
qualifiers:
  - { qualifier: prod, label: production, type: environment, name: production }
  - { qualifier: prod, label: Prod Env, type: environment, name: 'prod*' }
  - { qualifier: beta, label: beta, type: deployment, name: beta }
  - { qualifier: preview, label: preview, type: environment, field: branch, value: preview }
`;
    expect(qualifiersIssues(parseQualifiers(text), declaration(['preview', 'prod']))).toEqual([
      "qualifier 'prod': given twice",
      "qualifier 'prod': a label's name (lowercase, at most 40 characters): 'prod env'",
      "qualifier 'prod': 'prod*' is a pattern, not a value",
      "qualifier 'beta': the SDK 5 declaration qualifies no risk with it",
      "qualifier 'beta': no resource type 'deployment'",
      "qualifier 'preview': 'branch' is no rule field of 'environment'",
    ]);
    expect(
      qualifiersIssues(parseQualifiers(VERCEL.replace('vercel', 'stripe')), declaration([])),
    ).toContain("service is 'stripe', not 'vercel'");
  });
});

describe('assertQualifiers — in a plugin sdk6 test', () => {
  const dirs: string[] = [];
  const pluginDir = (file?: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'qualifiers-'));
    dirs.push(dir);
    if (file !== undefined) {
      mkdirSync(join(dir, 'porting'));
      writeFileSync(join(dir, 'porting', 'qualifiers.yaml'), file);
    }
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const plugin = (risks: unknown) =>
    ({ id: 'vercel', resourceTypes, catalog: { risks } }) as unknown as ServicePlugin;

  it('gives the conversion, and nothing for a plugin that qualifies nothing', () => {
    expect(assertQualifiers(pluginDir(VERCEL), plugin(catalog.risks))?.qualifiers).toHaveLength(3);
    expect(assertQualifiers(pluginDir(), plugin([{ id: 'vercel.deploy' }]))).toBeNull();
  });

  it('fails when a plugin that qualifies risks has no file', () => {
    expect(() => assertQualifiers(pluginDir(), plugin(catalog.risks))).toThrow(
      /porting\/qualifiers\.yaml: missing; the SDK 5 declaration qualifies risks with development, preview, prod/,
    );
  });

  it('reads the source catalog, which keeps the qualifiers the built one drops', () => {
    const dir = pluginDir();
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src', 'risk-catalog.yaml'),
      'service: vercel\nrisks:\n  - id: vercel.deploy\n    acceptable_in_envs: [prod]\n',
    );
    expect(() => assertQualifiers(dir, plugin([{ id: 'vercel.deploy' }]))).toThrow(
      /qualifies risks with prod/,
    );
  });

  it('fails on an issue, naming the file', () => {
    const risks = [{ id: 'vercel.deploy', acceptable_in_envs: ['prod', 'staging'] }];
    expect(() => assertQualifiers(pluginDir(VERCEL), plugin(risks))).toThrow(
      /vercel: porting\/qualifiers\.yaml:[\s\S]*qualifier 'staging'/,
    );
  });
});

/**
 * Structural test (ADR one-place-to-authorize-services-token-first, amended
 * 2026-10-31): every plugin the image ships with a token way guides the
 * person completely — the token page, steps to act on, how wide to grant and
 * why, the permissions or what the token opens, who knows the expiry, the
 * service's documentation — and checks the token before anything is stored.
 *
 * Read from the plugins the image ships (`compose/shipped-plugins.ts`), not
 * from a list kept here. `definePlugin` refuses an incomplete guide; this
 * holds the shipped ones to the parts a definition cannot judge: a step is an
 * imperative sentence, the reach says the mission narrows it (wide, or for
 * GitHub the repositories the missions will use: amendment 2026-11-13), the
 * last step ends at the paste, a secret field exists.
 */
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const TOKEN_PLUGINS = REPOSITORY_PLUGINS.flatMap((plugin) =>
  plugin.credential.kind === 'api-key' ? [[plugin.id, plugin.credential] as const] : [],
);

type TokenSpec = (typeof TOKEN_PLUGINS)[number][1];

/** What a check finds in every shipped token way, each finding prefixed with the plugin's id. */
function eachTokenWay(check: (spec: TokenSpec) => string[]): string[] {
  expect(TOKEN_PLUGINS.length, 'the image ships no token way').toBeGreaterThan(0);
  return TOKEN_PLUGINS.flatMap(([id, spec]) => check(spec).map((found) => `${id}: ${found}`));
}

/** A step starts with the verb of what to do, never with a note about the service. */
const IMPERATIVE =
  /^(?:Add|Check|Choose|Copy|Create|Generate|Grant|Leave|Name|Open|Paste|Reveal|Run|Share|Sign|Switch|Tick|Type|Use)\b/;

/** What the guides used to ask: the narrowest grant (ADR one-place-to-authorize-services-token-first, amended). */
const NARROW =
  /\bonly the [a-z ]+ (?:the )?(?:missions?|agents?) (?:need|may)|\bnothing else\b|\bpreferable\b|\bas needed\b/i;

describe('every shipped token way guides the person and checks the token', () => {
  it('the image ships token ways at all', () => {
    expect(TOKEN_PLUGINS.length).toBeGreaterThan(0);
  });

  it('links the token page and names what the person creates', () => {
    const offenders = eachTokenWay((spec) => [
      ...(/^https:\/\//.test(spec.createUrl) ? [] : [`createUrl ${spec.createUrl} is not https`]),
      ...(/^\S/.test(spec.label) ? [] : [`label "${spec.label}" starts blank`]),
      ...(/^https:\/\//.test(spec.guide.docsUrl)
        ? []
        : [`guide.docsUrl ${spec.guide.docsUrl} is not https`]),
    ]);
    expect(offenders, 'token ways without their token page, label or docs').toEqual([]);
  });

  it('lists steps to act on, the last one at the paste', () => {
    const offenders = eachTokenWay((spec) => {
      const alternativeSteps = (spec.alternatives ?? []).flatMap((alt) => alt.steps);
      const last = spec.guide.steps.at(-1)?.do ?? '';
      return [
        ...[...alternativeSteps, ...spec.guide.steps]
          .filter((step) => !IMPERATIVE.test(step.do))
          .map((step) => `not a step to act on: "${step.do}"`),
        ...(/paste/i.test(last) ? [] : [`the last step is not the paste: "${last}"`]),
      ];
    });
    expect(offenders, 'guide steps').toEqual([]);
  });

  it('says how wide to grant and that the mission narrows it', () => {
    const offenders = eachTokenWay((spec) => {
      const words = [
        spec.guide.reach.grant,
        ...spec.guide.steps.map((step) => step.do),
        ...(spec.alternatives ?? []).flatMap((alt) => [
          alt.help ?? '',
          ...alt.steps.map((step) => step.do),
        ]),
        ...spec.fields.map((field) => field.help ?? ''),
      ];
      return [
        ...(/mission/.test(spec.guide.reach.why) ? [] : ['reach.why does not name the mission']),
        ...words
          .filter((text) => NARROW.test(text))
          .map((text) => `asks a narrow grant: "${text}"`),
      ];
    });
    expect(offenders, 'guides that do not grant wide and let the mission narrow').toEqual([]);
  });

  it('says who knows the expiry', () => {
    const offenders = eachTokenWay((spec) =>
      ['service-reports', 'person-types', 'none'].includes(spec.guide.expiry.kind)
        ? []
        : [`expiry.kind ${spec.guide.expiry.kind}`],
    );
    expect(offenders, 'guides that do not say who knows the expiry').toEqual([]);
  });

  it('checks the token at paste and never shows it back', () => {
    const offenders = eachTokenWay((spec) => [
      ...(typeof spec.verify === 'function' ? [] : ['no verify']),
      ...(spec.fields.some((field) => field.secret) ? [] : ['no secret field']),
    ]);
    expect(offenders, 'token ways that do not check the token or show it back').toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import {
  catchingRule,
  conditionHolds,
  labelOfResource,
  resourceFields,
  ruleMatches,
  withLabelLevels,
  type SortingRule,
} from './sorting';

const branch = (name: string) =>
  resourceFields({ ref: `acme/app:${name}`, displayName: name }, (field) =>
    field === 'type' ? (name.startsWith('preview') ? 'preview' : 'main') : null,
  );

const prod: SortingRule = {
  labelId: 'prod',
  operator: 'or',
  conditions: [
    { field: 'name', glob: 'main', negated: false },
    { field: 'name', glob: 'release/*', negated: false },
  ],
};
const featNotLegacy: SortingRule = {
  labelId: 'dev',
  operator: 'and',
  conditions: [
    { field: 'name', glob: 'feat/*', negated: false },
    { field: 'name', glob: 'feat/legacy', negated: true },
  ],
};
const rest: SortingRule = {
  labelId: null,
  operator: 'or',
  conditions: [{ field: 'name', glob: '*', negated: false }],
};

describe('ordered rules sort resources into disjoint labels', () => {
  it('puts a resource in the label of the first rule that matches it', () => {
    expect(labelOfResource([prod, featNotLegacy, rest], branch('main'))).toBe('prod');
    expect(labelOfResource([prod, featNotLegacy, rest], branch('release/2.0'))).toBe('prod');
    expect(labelOfResource([prod, featNotLegacy, rest], branch('feat/login'))).toBe('dev');
  });

  it('lets a later rule catch what an earlier one leaves, and the order decide an overlap', () => {
    const everything: SortingRule = { ...rest, labelId: 'all' };
    expect(labelOfResource([everything, prod], branch('main'))).toBe('all');
    expect(labelOfResource([prod, everything], branch('main'))).toBe('prod');
    expect(catchingRule([prod, everything], branch('feat/x'))).toBe(1);
  });

  it('negates one condition with `!` and joins them with one operator', () => {
    expect(ruleMatches(featNotLegacy, branch('feat/legacy'))).toBe(false);
    expect(labelOfResource([prod, featNotLegacy, rest], branch('feat/legacy'))).toBeNull();
  });

  it('leaves a resource no rule matches in no label, and a rule may send it there', () => {
    expect(labelOfResource([prod], branch('dependabot/x'))).toBeNull();
    expect(catchingRule([prod], branch('dependabot/x'))).toBe(-1);
    expect(catchingRule([prod, rest], branch('dependabot/x'))).toBe(1);
  });

  it('reads the identifier and a field the plugin declares', () => {
    const byRef: SortingRule = {
      labelId: 'app',
      operator: 'or',
      conditions: [{ field: 'identifier', glob: 'acme/app:*', negated: false }],
    };
    const previews: SortingRule = {
      labelId: 'preview',
      operator: 'and',
      conditions: [{ field: 'type', glob: 'preview', negated: false }],
    };
    expect(labelOfResource([byRef], branch('anything'))).toBe('app');
    expect(labelOfResource([previews], branch('preview-42'))).toBe('preview');
    expect(labelOfResource([previews], branch('main'))).toBeNull();
  });

  it('matches no glob on a field the resource lacks, so its negation holds', () => {
    const read = resourceFields({ ref: 'r', displayName: 'n' });
    expect(conditionHolds({ field: 'mode', glob: '*', negated: false }, read)).toBe(false);
    expect(conditionHolds({ field: 'mode', glob: 'live', negated: true }, read)).toBe(true);
  });

  it('never matches a rule without conditions', () => {
    expect(ruleMatches({ labelId: 'x', operator: 'and', conditions: [] }, branch('main'))).toBe(
      false,
    );
  });

  it("catches with a rule only the resources of its label's type, on an account with two", () => {
    const of = (name: string, level: string | null) =>
      resourceFields({ ref: name, displayName: name }, (field) =>
        field === 'level' ? level : null,
      );
    const every: SortingRule = {
      labelId: 'domains',
      operator: 'or',
      conditions: [{ field: 'name', glob: '*', negated: false }],
    };
    const [typed, open] = withLabelLevels([every, { ...every, labelId: 'other' }], (id) =>
      id === 'domains' ? 'domain' : null,
    );
    expect(typed).toEqual({ ...every, level: 'domain' });
    expect(open).toEqual({ ...every, labelId: 'other' });
    expect(labelOfResource([typed!], of('acme.com', 'domain'))).toBe('domains');
    expect(labelOfResource([typed!], of('newsletter', 'list'))).toBeNull();
    // A resource whose type discovery has not given yet is caught by no typed rule.
    expect(labelOfResource([typed!], of('old', null))).toBeNull();
    expect(labelOfResource([typed!, open!], of('newsletter', 'list'))).toBe('other');
  });
});

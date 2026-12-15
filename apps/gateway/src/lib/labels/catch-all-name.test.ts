import { describe, expect, it } from 'vitest';

import { labelNameOf, suggestedName } from './catch-all-name';

const base = {
  name: 'unlabelled',
  hasRights: true,
  resources: ['main', 'feature/billing'],
  accountName: 'Vaubaan App',
  resourcesWord: 'branches',
  taken: [] as string[],
};

describe('the suggested name of a catch-all label', () => {
  it('is its single resource, else the account, else all- and the resources word', () => {
    expect(suggestedName({ ...base, resources: ['Telemetry'] })).toBe('telemetry');
    expect(suggestedName(base)).toBe('vaubaan-app');
    expect(suggestedName({ ...base, taken: ['vaubaan-app'] })).toBe('all-branches');
    expect(suggestedName({ ...base, accountName: '***' })).toBe('all-branches');
  });

  it('is none for another name, a label with no rights, or when every name is taken', () => {
    expect(suggestedName({ ...base, name: 'prod' })).toBeNull();
    expect(suggestedName({ ...base, hasRights: false })).toBeNull();
    expect(suggestedName({ ...base, taken: ['vaubaan-app', 'all-branches'] })).toBeNull();
    expect(suggestedName({ ...base, name: 'unlabelled-items' })).toBe('vaubaan-app');
  });

  it('makes a label name of any text', () => {
    expect(labelNameOf('Équipe Data — Prod!')).toBe('equipe-data-prod');
    expect(labelNameOf('—')).toBeNull();
    expect(labelNameOf('x'.repeat(60))).toHaveLength(40);
  });
});

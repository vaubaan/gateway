import { createRegistry } from '@vaubaan/plugin-sdk';
import type { DataModel } from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { hasSeveralPlanes, OTHER_PLANE, planesOfPatterns, riskPlanesOf } from './planes';

const entity = (name: string, parent: string | null = 'root') => ({
  name,
  parent,
  cardinalities: ['bounded' as const],
  description: name,
});

/** Two planes that share their root, as Supabase's do. */
const MODEL: DataModel = {
  service: 'acme',
  planes: [
    { slug: 'db', entities: [entity('root', null), entity('table'), entity('db-function')] },
    {
      slug: 'files',
      entities: [entity('root', null), entity('bucket'), entity('signed-url', 'bucket')],
    },
  ],
};

const registry = createRegistry(REPOSITORY_PLUGINS);
const supabase = registry.get('supabase');
if (!supabase) throw new Error('the supabase plugin is not shipped');

describe('planesOfPatterns', () => {
  it('files a pattern under the plane of its first entity that one plane alone declares', () => {
    expect(planesOfPatterns(MODEL, ['acme.root[**].table[*].W'])).toEqual(['db']);
    expect(planesOfPatterns(MODEL, ['acme.root[**].bucket[**].signed-url[**].R'])).toEqual([
      'files',
    ]);
  });

  it('answers every plane the patterns reach, in the order of the model', () => {
    expect(
      planesOfPatterns(MODEL, ['acme.root[**].bucket[**].W', 'acme.root[**].table[*].W']),
    ).toEqual(['db', 'files']);
  });

  it('answers "other" for a pattern that names no entity of a single plane, never a guess', () => {
    expect(planesOfPatterns(MODEL, ['acme.**.R'])).toEqual([OTHER_PLANE]);
    expect(planesOfPatterns(MODEL, ['acme.root[**].W'])).toEqual([OTHER_PLANE]);
    expect(planesOfPatterns(MODEL, ['not a pattern'])).toEqual([OTHER_PLANE]);
  });
});

describe('the planes of the shipped plugins', () => {
  it('offers a plane control for a model with several planes only', () => {
    expect(hasSeveralPlanes(supabase.plugin.dataModel)).toBe(true);
    expect(riskPlanesOf(supabase.plugin.dataModel, supabase.plugin.catalog)).not.toBeNull();
    const github = registry.get('github');
    expect(github && riskPlanesOf(github.plugin.dataModel, github.plugin.catalog)).toBeNull();
  });

  it('files every Supabase risk under a plane, and the two catch-alls under "other"', () => {
    const planes = riskPlanesOf(supabase.plugin.dataModel, supabase.plugin.catalog);
    expect(planes?.planes).toEqual(['account', 'db', 'storage', 'auth', 'functions', OTHER_PLANE]);
    expect(planes?.by_risk['supabase.migration-write']).toEqual(['db']);
    expect(planes?.by_risk['supabase.storage.bulk-object-write']).toEqual(['storage']);
    expect(planes?.by_risk['supabase.auth.generate-link']).toEqual(['auth']);
    expect(planes?.by_risk['supabase.function-secret-write']).toEqual(['functions']);
    const other = Object.entries(planes?.by_risk ?? {})
      .filter(([, slugs]) => slugs.includes(OTHER_PLANE))
      .map(([id]) => id);
    expect(other).toEqual(['supabase.read-data', 'supabase.uncategorized-write']);
  });
});

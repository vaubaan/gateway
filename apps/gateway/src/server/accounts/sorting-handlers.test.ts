/**
 * The body of an edit of an account's sorting, as the handlers read it: a label keeps the
 * resource type the editor sends (intent "Keep each label to one resource type").
 */
import { describe, expect, it } from 'vitest';

import { draftOf } from './sorting-handlers';

describe('draftOf', () => {
  const body = (label: unknown) => ({ revision: 'r1', labels: [label], rules: [] });

  it('keeps the resource type a label is sent with, and none when it has none', () => {
    expect(draftOf(body({ id: 'L1', name: 'domains', level: 'domain' }))?.labels).toEqual([
      { id: 'L1', name: 'domains', level: 'domain' },
    ]);
    expect(draftOf(body({ name: 'new', level: null }))?.labels).toEqual([{ name: 'new' }]);
    expect(draftOf(body({ name: 'new' }))?.labels).toEqual([{ name: 'new' }]);
  });

  it('refuses a type that is not a string', () => {
    expect(draftOf(body({ name: 'x', level: 3 }))).toBeNull();
  });
});

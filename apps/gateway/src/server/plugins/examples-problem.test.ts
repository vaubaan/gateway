/**
 * The health check of a version on trial (`examplesProblem`): the plugin's own examples split
 * with its `parts`; a plugin that declares no example passes. A plugin without `parts` never
 * reaches it: the loader refuses it (`loader.test.ts`, "a build without resource types").
 */
import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { examplesProblem } from './installed';

const TYPES = [{ id: 'account', word: 'account', nameWord: 'name' }];
const EXAMPLE = { acme__list: [{ args: { space: 'main' } }] };

const plugin = (over: Partial<Record<string, unknown>>): ServicePlugin =>
  ({ id: 'acme', ...over }) as unknown as ServicePlugin;

describe('the health check of a version on trial', () => {
  it('passes a plugin with parts() that declares no example', () => {
    expect(examplesProblem(plugin({ resourceTypes: TYPES, parts: () => ({ parts: [] }) }))).toBe(
      null,
    );
  });

  it('passes when every example splits, and names the first whose split throws', () => {
    const fine = plugin({
      resourceTypes: TYPES,
      examples: EXAMPLE,
      parts: () => ({ declined: 'no such space' }),
    });
    expect(examplesProblem(fine)).toBeNull();
    const broken = plugin({
      resourceTypes: TYPES,
      examples: EXAMPLE,
      parts: () => {
        throw new TypeError('boom');
      },
    });
    expect(examplesProblem(broken)).toBe('splitting its example of acme__list threw: boom');
  });
});

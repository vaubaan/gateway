/**
 * The store's catalog index over the plugin registry: what a label's rights may name. A
 * right carries no rate: the plugin's ceiling is applied at the call (`execution/ceiling.ts`).
 */
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import flyPlugin from '@vaubaan/plugin-fly';
import { describe, expect, it } from 'vitest';

import { assertKnownRiskIds } from '../store/catalog-index';
import { UnknownRiskIdError } from '../store/errors';
import { RegistryCatalogIndex } from './registry';

const index = new RegistryCatalogIndex(new PluginRegistry([flyPlugin]));

describe('RegistryCatalogIndex', () => {
  it('knows the risks of its plugins, and no other', () => {
    expect(index.has('fly.read-org')).toBe(true);
    expect(index.has('fly.no-such-risk')).toBe(false);
    expect(index.has('nope.read')).toBe(false);
  });

  it('holds a right to the catalog, as the store does at write time', () => {
    expect(() => assertKnownRiskIds(index, ['fly.read-org'])).not.toThrow();
    expect(() => assertKnownRiskIds(index, ['fly.no-such-risk'])).toThrow(UnknownRiskIdError);
  });
});

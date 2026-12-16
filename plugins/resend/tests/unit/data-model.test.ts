import { describe, expect, test } from 'vitest';
import { grantWord, labelledLevels } from '@vaubaan/plugin-sdk';

import { resendDataModel, resendPaths } from '../../src/index.ts';

const entities = resendDataModel.planes[0]!.entities;
const entity = (name: string) => entities.find((e) => e.name === name)!;

describe('resendDataModel', () => {
  test('one plane (email)', () => {
    expect(resendDataModel.service).toBe('resend');
    expect(resendDataModel.planes.map((p) => p.slug)).toEqual(['email']);
  });

  test('the roots are the two resource kinds, the account-level contact and email, and the listings', () => {
    expect(
      entities
        .filter((e) => e.parent === null)
        .map((e) => e.name)
        .sort(),
    ).toEqual(['broadcasts', 'contact', 'domain', 'domains', 'email', 'segment', 'segments']);
  });

  test('domain and segment are the granted levels — the resources the owner labels', () => {
    expect(resendPaths.grant).toEqual(['domain', 'segment']);
    expect(labelledLevels(resendPaths)).toEqual(['domain', 'segment']);
    expect(grantWord(resendPaths)).toEqual({
      one: 'domain or segment',
      other: 'domains and segments',
    });
  });

  test('the sending markers hang under the domain, membership and broadcasts under the segment', () => {
    for (const name of ['dns-record', 'to-zone', 'recipient-count']) {
      expect(entity(name).parent, name).toBe('domain');
    }
    for (const name of ['member', 'broadcast']) {
      expect(entity(name).parent, name).toBe('segment');
    }
  });

  test('cardinalities : resources bounded, history unbounded, markers bounded', () => {
    expect(entity('domain').cardinalities).toEqual(['bounded']);
    expect(entity('segment').cardinalities).toEqual(['bounded']);
    for (const name of ['email', 'contact', 'broadcast', 'member']) {
      expect(entity(name).cardinalities, name).toEqual(['unbounded']);
    }
    for (const name of ['to-zone', 'recipient-count', 'dns-record']) {
      expect(entity(name).cardinalities, name).toEqual(['bounded']);
    }
  });

  test('there is no account root and no separate batch entity', () => {
    expect(entities.find((e) => e.name === 'account')).toBeUndefined();
    expect(entities.find((e) => e.name === 'batch')).toBeUndefined();
  });
});

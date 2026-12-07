import { describe, expect, test } from 'vitest';
import { labelledLevels } from '@vaubaan/plugin-sdk';

import { gmailDataModel, gmailPaths } from '../../src/index.ts';

describe('gmailDataModel — referential integrity', () => {
  test('declares exactly one plane (mailbox)', () => {
    expect(gmailDataModel.planes).toHaveLength(1);
    expect(gmailDataModel.planes[0]!.slug).toBe('mailbox');
  });

  test('mailbox is the plane root, the level a mission ticks and the owner labels', () => {
    const mailbox = gmailDataModel.planes[0]!.entities.find((e) => e.name === 'mailbox');
    expect(mailbox?.parent).toBe('account');
    expect(gmailPaths.grant).toEqual(['mailbox']);
    expect(labelledLevels(gmailPaths)).toEqual(['mailbox']);
  });

  test('declares the 4 synthetic risk-zone markers under mailbox', () => {
    const entities = gmailDataModel.planes[0]!.entities;
    const synthetic = ['from-zone', 'to-zone', 'bulk-marker', 'sensitive-label'];
    for (const slug of synthetic) {
      const e = entities.find((x) => x.name === slug);
      expect(e, `synthetic entity '${slug}' must be declared`).toBeDefined();
      expect(e!.parent).toBe('mailbox');
    }
  });

  test('thread cardinality is unbounded (potentially infinite history)', () => {
    const thread = gmailDataModel.planes[0]!.entities.find((e) => e.name === 'thread');
    expect(thread).toBeDefined();
    expect(thread!.cardinalities).toContain('unbounded');
  });
});

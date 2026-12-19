import { describe, expect, test } from 'vitest';
import { labelledLevels, qualifyingLevels } from '@vaubaan/plugin-sdk';

import { gmailDataModel, gmailPaths } from '../../src/index.ts';

describe('gmailDataModel — referential integrity', () => {
  test('declares exactly one plane (mailbox)', () => {
    expect(gmailDataModel.planes).toHaveLength(1);
    expect(gmailDataModel.planes[0]!.slug).toBe('mailbox');
  });

  test('mailbox is the plane root and the level a mission ticks ; the correspondents qualify nothing (SDK 6)', () => {
    const mailbox = gmailDataModel.planes[0]!.entities.find((e) => e.name === 'mailbox');
    expect(mailbox?.parent).toBe('account');
    expect(gmailPaths.grant).toEqual(['mailbox']);
    // SDK 6: no qualifying level; the correspondents are a resource type (resource-types.ts).
    expect(labelledLevels(gmailPaths)).toEqual(['mailbox']);
    expect(qualifyingLevels(gmailPaths)).toEqual([]);
    expect(gmailPaths.ruleCanName).toEqual([]);
  });

  test('declares the 5 synthetic markers and the correspondents under mailbox', () => {
    const entities = gmailDataModel.planes[0]!.entities;
    const synthetic = [
      'from-zone',
      'to-zone',
      'send-zone',
      'bulk-marker',
      'sensitive-label',
      'correspondent',
    ];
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

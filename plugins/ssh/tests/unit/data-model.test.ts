import { describe, expect, test } from 'vitest';
import { grantWord, labelledLevels } from '@vaubaan/plugin-sdk';

import { sshDataModel } from '../../src/data-model.ts';
import { sshPaths } from '../../src/paths.ts';

describe('sshDataModel — referential integrity', () => {
  test('one plane ; the host is the only labelled level ; every marker hangs under the command', () => {
    expect(sshDataModel.planes).toHaveLength(1);
    const entities = sshDataModel.planes[0]!.entities;
    expect(labelledLevels(sshPaths)).toEqual(['host']);
    expect(grantWord(sshPaths)).toEqual({ one: 'host', other: 'hosts' });
    const byName = new Map(entities.map((e) => [e.name, e]));
    expect(byName.get('host')?.parent).toBeNull();
    expect(byName.get('command')?.parent).toBe('host');
    const markers = entities.filter((e) => e.name !== 'host' && e.name !== 'command');
    expect(markers.length).toBeGreaterThan(0);
    for (const marker of markers) expect(marker.parent, marker.name).toBe('command');
  });
});

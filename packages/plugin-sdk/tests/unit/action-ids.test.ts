/**
 * `actionIdsOfYaml`: the ids of an uploaded archive's `actions.yaml`, read without the
 * plugin's resource types, for the host to compare a version with the running one.
 */
import { describe, expect, it } from 'vitest';

import { ActionsError, actionIdsOfYaml } from '../../src/index.ts';

const DOC = [
  'service: acme',
  'actions:',
  '  - id: acme.read-things',
  '    type: space',
  '  - id: acme.legacy-export',
  '    deprecated: true',
  '  - id: acme.thing-write',
  '    deprecated: false',
].join('\n');

function findings(text: string): readonly string[] {
  try {
    actionIdsOfYaml(text, 'actions.yaml');
  } catch (error) {
    if (error instanceof ActionsError) return error.issues;
    throw error;
  }
  return [];
}

describe('actionIdsOfYaml', () => {
  it('reads the service, every id in order, and the deprecated ones', () => {
    expect(actionIdsOfYaml(DOC)).toEqual({
      service: 'acme',
      ids: ['acme.read-things', 'acme.legacy-export', 'acme.thing-write'],
      deprecated: ['acme.legacy-export'],
    });
  });

  it('refuses what is not a document of actions', () => {
    expect(findings('service: [')).toEqual([expect.stringMatching(/^not YAML: /)]);
    expect(findings('risks: []')).toEqual(['a document { service, actions: [...] }']);
  });

  it('refuses an id of another service, a malformed id, an id twice and a deprecated that is no boolean', () => {
    const text = [
      'service: acme',
      'actions:',
      '  - id: other.read',
      '  - id: acme.Read',
      '  - type: space',
      '  - id: acme.read',
      '  - id: acme.read',
      '  - id: acme.write',
      '    deprecated: yes-please',
    ].join('\n');
    expect(findings(text)).toEqual([
      "actions[0].id: 'other.read' is no action id of 'acme'",
      "actions[1].id: 'acme.Read' is no action id of 'acme'",
      "actions[2].id: 'undefined' is no action id of 'acme'",
      "actions[4].id: 'acme.read' is declared twice",
      'actions[5].deprecated: a boolean when present',
    ]);
  });
});

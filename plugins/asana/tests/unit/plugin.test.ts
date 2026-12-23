/**
 * Mandatory suite of the `asana` plugin : the SDK kit's identifier proof and
 * the identity (`sdk6.test.ts` runs the split's coverage and the use cases).
 * No network : `execute` runs against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { PAT_FIELD, TOOL } from '../../src/identity.ts';
import { asanaPlugin } from '../../src/index.ts';
import { TOKEN, project, world } from './fixtures.ts';
import { SAMPLES } from './samples.ts';

describe('asana plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(asanaPlugin, SAMPLES, {
      resources: [project],
      routes: world(),
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { [PAT_FIELD]: TOKEN }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(asanaPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getTask, argument: 'task_gid' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getProject, argument: 'project' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.listTasks, argument: 'section' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.createTask, argument: 'parent' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.deleteTask, argument: 'task_gid' });
  });

  test('the tools are the TOOL table, in order, and the credential is one secret field', () => {
    expect(asanaPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(asanaPlugin.credential).toMatchObject({
      kind: 'api-key',
      fields: [{ name: PAT_FIELD, secret: true }],
    });
  });
});

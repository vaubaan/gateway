/**
 * The guards of the github-org reader, proved on the SDK 6 path (lot 7, step 17b): each
 * property a 5.x classifier test proved, now checked on `parts()` and on `execute`, which
 * reads the call with the same reader (`readOrgCall`). A call the reader refuses is declined
 * by `parts()` and refused by `execute` with the same sentence, before any request.
 */
import { describe, expect, test } from 'vitest';

import type { ExecuteContext, PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import underTest, {
  EXAMPLE_ORGANIZATION,
  EXAMPLE_SECRET,
  EXAMPLE_VARIABLE,
  NAME_SHAPE,
  ORGANIZATION_FIELD,
  REPOSITORIES_NEED_SELECTED,
  TOKEN_FIELD,
  TOOL,
  VALUE_SHAPE,
  githubOrgPlugin,
} from '../../src/index.ts';

const RESOURCES: readonly Resource[] = [EXAMPLE_ORGANIZATION, EXAMPLE_SECRET, EXAMPLE_VARIABLE];
/** A value no decline or refusal may hold. */
const VALUE = 'npm_SECRET-VALUE-MARKER-41c7';

const partsOf = (tool: string, args: Record<string, unknown>): PartsOutcome =>
  githubOrgPlugin.parts(tool, args, RESOURCES);

const ctx = (fetch: MockFetch): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { [TOKEN_FIELD]: `github_pat_${'a'.repeat(40)}`, [ORGANIZATION_FIELD]: 'acme' },
      metadata: {},
    },
    fetch,
    resources: [EXAMPLE_SECRET, EXAMPLE_VARIABLE],
  });

/**
 * `parts()` declines the call with `declined`, and `execute`, given no route at all, refuses
 * it with the same sentence led by the tool's name: nothing is sent.
 */
async function expectDeclinedAndRefused(
  tool: string,
  args: Record<string, unknown>,
  declined: string,
): Promise<void> {
  expect(partsOf(tool, args)).toEqual({ declined });
  const fetch = mockFetch([]);
  const result = await githubOrgPlugin.execute(ctx(fetch), tool, args);
  expect(result.isError).toBe(true);
  expect((result.content[0] as { text: string }).text).toBe(`${tool}: ${declined}`);
  expect(fetch.calls).toEqual([]);
}

describe('a secret or variable name GitHub takes, and a value of 1 byte to 48 KiB, never quoted', () => {
  test.each(['GITHUB_TOKEN', 'github_x', '1ABC', 'NPM-TOKEN', '../X', 'A'.repeat(256)])(
    'the name %s is declined and refused, nothing sent',
    async (name) => {
      await expectDeclinedAndRefused(TOOL.setSecret, { name, value: VALUE }, NAME_SHAPE);
    },
  );

  test('an empty, oversized or non-string value is declined and refused without its content', async () => {
    const big = `${VALUE}${'x'.repeat(48 * 1024)}`;
    for (const tool of [TOOL.setSecret, TOOL.setVariable]) {
      for (const value of ['', big, 42, undefined]) {
        await expectDeclinedAndRefused(tool, { name: 'A', value }, VALUE_SHAPE);
      }
    }
    expect(VALUE_SHAPE).not.toContain(VALUE);
  });
});

describe("repositories name who reads a secret or a variable only with visibility 'selected'", () => {
  test.each([
    [TOOL.setSecret, { visibility: 'all', repositories: ['acme/web'] }],
    [TOOL.setSecret, { visibility: 'private', repositories: ['acme/web'] }],
    [TOOL.setSecret, { repositories: ['acme/web'] }],
    [TOOL.setVariable, { visibility: 'all', repositories: [] }],
  ])('%s with %o is declined and refused, nothing sent', async (tool, reach) => {
    await expectDeclinedAndRefused(
      tool,
      { name: 'DEPLOY_KEY', value: VALUE, ...reach },
      REPOSITORIES_NEED_SELECTED,
    );
  });

  test("the same repositories with visibility 'selected' split on the secret's reach", () => {
    expect(
      partsOf(TOOL.setSecret, {
        name: 'DEPLOY_KEY',
        value: VALUE,
        visibility: 'selected',
        repositories: ['acme/web'],
      }),
    ).toHaveProperty('parts');
  });
});

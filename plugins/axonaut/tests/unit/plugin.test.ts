/**
 * Mandatory suite of the `axonaut` plugin : the SDK kit's identifier proof,
 * the identity and the version (`sdk6.test.ts` runs the split's coverage and
 * the use cases). No network : `execute` runs against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, TOOL } from '../../src/identity.ts';
import { axonautPlugin } from '../../src/index.ts';
import { KEY, SAMPLES, account } from './fixtures.ts';

describe('axonaut plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(axonautPlugin, SAMPLES, {
      resources: [account],
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: KEY }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(axonautPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.getCompany,
      argument: 'company_id',
    });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.deleteTask, argument: 'task_id' });
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.setQuotationOutcome,
      argument: 'quotation_id',
    });
  });

  test('the tools are the TOOL table, in order, and the credential is one secret field', () => {
    expect(axonautPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    // Every tool takes the account, and declares no bank or mandate field.
    for (const tool of axonautPlugin.tools) {
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      expect(properties, tool.name).toContain('account');
      expect(properties.filter((p) => /iban|bic|mandate|sepa|custom_fields/i.test(p))).toEqual([]);
    }
    expect(axonautPlugin.credential).toMatchObject({
      kind: 'api-key',
      fields: [{ name: API_KEY_FIELD, secret: true }],
    });
  });
});

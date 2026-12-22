/**
 * Mandatory suite of the `axonaut` plugin : the SDK kit (well-formed, no
 * wildcard, catalog coverage, data model, the identifier proof), the
 * macro-actions at their trust levels, the identity and the version.
 * No network : `execute` runs against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { catalogPathIssues } from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { axonautCatalog, axonautPlugin } from '../../src/index.ts';
import { KEY, SAMPLES, account } from './fixtures.ts';

describe('axonaut plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none by the fallback', () => {
    const report = assertCatalogCoverage(axonautPlugin);
    assertSlicesOnDataModel(axonautPlugin, SAMPLES, { resources: [account] });
    expect(catalogPathIssues(axonautPlugin)).toEqual([]);
    const named = axonautCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect([...report.risksTouched].sort()).toEqual([...named].sort());
    expect(report.risksTouched).toHaveLength(13);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission its examples reach sits at the company file: nothing at root', () => {
    assertLevelsMatchExamples(axonautPlugin);
    expect(axonautPlugin.paths.root.word.one).toBe('axonaut account');
    expect(axonautPlugin.paths.levels[0]?.word.one).toBe('company file');
    expect(new Set(axonautCatalog.catalog.macro_actions?.map((a) => a.level))).toEqual(
      new Set(['account']),
    );
  });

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

describe('axonaut macro-actions', () => {
  test('four macro-actions, explicit risks, the fallback in none', () => {
    const { risks, macro_actions: actions } = axonautCatalog.catalog;
    expect(actions.map((a) => a.id)).toEqual(['read', 'crm', 'sell', 'clean-up']);
    const fallback = risks.find((r) => r.fallback)?.id;
    for (const entry of actions.flatMap((a) => a.entries)) {
      expect(entry.risk_id).not.toMatch(/[*?[\]]/);
      expect(entry.risk_id).not.toBe(fallback);
    }
  });

  test('at Careful : catalog reads run freely, personal data and costly acts ask, invoices and deletions stay out', () => {
    const policy = policyFromMacroActions(axonautPlugin, {
      read: 'careful',
      crm: 'careful',
      sell: 'careful',
      'clean-up': 'careful',
    });
    const gates = Object.fromEntries(policy.map((line) => [line.risk_id, line.gate]));
    expect(gates).toMatchObject({
      'axonaut.read-sales': 'auto',
      'axonaut.read-work': 'auto',
      'axonaut.read-catalog': 'auto',
      'axonaut.read-crm': 'approval',
      'axonaut.opportunity-write': 'auto',
      'axonaut.work-write': 'auto',
      'axonaut.quotation-create': 'auto',
      'axonaut.crm-write': 'approval',
      'axonaut.opportunity-outcome': 'approval',
      'axonaut.quotation-outcome': 'approval',
      'axonaut.payment-record': 'approval',
    });
    expect(Object.keys(gates)).not.toContain('axonaut.invoice-create');
    expect(Object.keys(gates)).not.toContain('axonaut.delete-record');
    expect(Object.keys(gates)).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });

  test('at Autonomous only the irreversible asks first : invoices and deletions', () => {
    const policy = policyFromMacroActions(axonautPlugin, {
      read: 'autonomous',
      crm: 'autonomous',
      sell: 'autonomous',
      'clean-up': 'autonomous',
    });
    const gated = policy.filter((l) => l.gate === 'approval').map((l) => l.risk_id);
    expect(gated.sort()).toEqual(['axonaut.delete-record', 'axonaut.invoice-create']);
  });
});

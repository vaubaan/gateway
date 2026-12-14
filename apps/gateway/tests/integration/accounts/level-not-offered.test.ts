/**
 * The built-in `level` rule field is hidden until Lot 7 (`FIELDS_NOT_READ_YET`,
 * `sorting-service.ts`): the gateway reads no resource's level yet, so a rule on it would catch
 * nothing. On a Brevo account, whose grant holds two levels (domain, list), the rules page
 * offers neither the field nor the plugin's "by-level" preset that tests it, and a preview or a
 * save naming it is refused, nothing written. The real Brevo plugin over the real root.
 */
import brevoPlugin from '@vaubaan/plugin-brevo';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

describe('the level field on a two-level account', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('is not offered, nor is a preset testing it, and a rule naming it is refused', async () => {
    rig = await executionInstance({ plugins: [brevoPlugin] });
    expect(brevoPlugin.paths?.presets?.map((p) => p.id)).toContain('by-level');
    const account = await rig.root.store.accounts.create({
      service: 'brevo',
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'newsletters',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { apiKey: 'xkeysib-test' },
        metadata: {},
      }),
      metadata: {},
    });

    const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
    const view = await rig.root.accounts.sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    expect(view.value.fields.map((f) => f.name)).not.toContain('level');
    expect(view.value.presets.map((p) => p.id)).not.toContain('by-level');

    const draft = {
      revision: view.value.revision,
      labels: [{ name: 'lists' }],
      rules: [
        {
          label: 'lists',
          operator: 'or' as const,
          future: 'auto' as const,
          conditions: [{ field: 'level', glob: 'list', negated: false }],
        },
      ],
    };
    const before = rig.root.store.accountSorting.sortingOf(account.id);
    expect((await rig.root.accounts.sorting.preview(ada, account.id, draft)).ok).toBe(false);
    expect((await rig.root.accounts.sorting.save(ada, account.id, draft)).ok).toBe(false);
    expect(rig.root.store.accountSorting.sortingOf(account.id)).toEqual(before);
  });
});

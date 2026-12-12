/**
 * A label's pattern leaving names out with `!`, over the real composition root (intent
 * scope-a-mission-with-my-own-labels, "Leave items out of a label by pattern"; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12).
 *
 * What is proven here, on a level the gateway matches itself (Vercel's projects, by name):
 *
 *   - `*, !app` is accepted, and every item but `app` carries the label, read back on
 *     the labels view and on the account's items;
 *   - a pattern of `!` globs only starts from every item;
 *   - a `!` naming nothing is refused.
 *
 * Gmail's refusal (its classifier matches the pattern) is in correspondent-labels.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openAuditRig, type OperatorRig } from '../audit/support';

describe('a label leaving names out with "!"', () => {
  let rig: OperatorRig;

  const vercelId = () => rig.seeded.vercel.account.id;
  const owner = () => ({ user: rig.seeded.ada, groups: [] });
  const labelsOfItems = async () =>
    Object.fromEntries(
      (await rig.root.store.accounts.listResources(vercelId())).map((r) => [
        r.displayName,
        r.labels,
      ]),
    );

  beforeEach(async () => {
    rig = await openAuditRig();
  });

  afterEach(async () => {
    await rig.root.close();
  });

  it('gives the label to every item but the ones a "!" glob names', async () => {
    const labels = rig.root.accounts.service.labels;
    const created = await labels.createLabel(owner(), vercelId(), {
      name: 'not-app',
      pattern: '*, !app',
    });
    expect(created.items.map((item) => item.display_name)).toEqual(['web']);
    expect(await labelsOfItems()).toMatchObject({ app: [], web: ['not-app'] });

    // "!" globs only start from every item.
    await labels.updateLabel(owner(), vercelId(), created.id, { pattern: '!web' });
    expect(await labelsOfItems()).toMatchObject({ app: ['not-app'], web: [] });
  });

  it('refuses a "!" that names nothing', async () => {
    await expect(
      rig.root.accounts.service.labels.createLabel(owner(), vercelId(), {
        name: 'odd',
        pattern: '*, !',
      }),
    ).rejects.toThrow(/a "!" names what it leaves out/);
  });
});

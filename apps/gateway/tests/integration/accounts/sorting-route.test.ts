/**
 * An account's labels and rules edited over HTTP (risk model §4.7, "A label edited in place";
 * intent "Sort what my account holds into labels"): `GET /api/accounts/<id>/sorting`,
 * `POST …/sorting/preview`, `PUT …/sorting`, over the real composition root.
 *
 * What is proven here:
 *
 *   - the view shows each rule with what it catches, each label with the missions picking it,
 *     and a revision;
 *   - a preview of a rule edited in place lists the resources moving in and out and the
 *     missions they reach, and writes nothing;
 *   - a save on the previewed revision keeps a renamed label's id, so the mission keeps
 *     picking it; it is audited;
 *   - a save on a revision another owner saved over is refused "preview again", nothing
 *     written; a label id of another account is refused, never adopted;
 *   - a label missions pick leaves only with `confirm`, the missions in front of the owner;
 *   - only active missions are named: a revoked mission picking a label is neither in its
 *     "picked by" nor in what a preview or a save reaches;
 *   - a rule whose later resources would be "never" or "ask a validator" is stored and read
 *     back as itself (what each does: `future-resources.test.ts`);
 *   - a catch-all label the migration named "unlabelled" that holds rights carries a suggested
 *     name; opening the page writes nothing; saved, the label keeps its id and its missions;
 *   - "an owner" is `AccountValidators.isOwner`, the predicate that names validators: a
 *     co-owner through a share previews and saves; a stranger reads "not found".
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { line } from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';
import { authorityRig, type AuthorityRig } from '../authority/support';
import { sortInto } from '../missions/labelled';
import { sessionHeaders } from '../missions/support';
import type { SortingPreviewView, SortingView } from '../../../src/server/accounts/sorting-service';
import type { UserRecord } from '../../../src/server/store/types';

const READ = 'depot.read';

describe('the sorting of an account over HTTP', () => {
  let rig: AuthorityRig;
  let ids: Record<string, string>;
  let missionId: string;

  beforeEach(async () => {
    rig = await authorityRig();
    ids = sortInto(rig.root, rig.account, {
      staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 3)] } },
      prod: { when: ['identifier app-prod'], with: { policy: [line(READ, 1)] } },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Staging reader',
      accounts: [{ account_id: rig.account.id, labels: ['staging'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    missionId = issued.mission.id;
  });
  afterEach(async () => {
    await rig.close();
  });

  const base = () => `${rig.root.config.publicUrl.origin}/api/accounts/${rig.account.id}/sorting`;
  async function get(user: UserRecord = rig.ada) {
    const headers = await sessionHeaders(rig.root, user);
    return rig.root.accounts.handlers.getSorting(new Request(base(), { headers }), rig.account.id);
  }
  async function send(kind: 'preview' | 'put', body: unknown, user: UserRecord = rig.ada) {
    const headers = await sessionHeaders(rig.root, user, { 'content-type': 'application/json' });
    const init = { headers, body: JSON.stringify(body) };
    return kind === 'preview'
      ? rig.root.accounts.handlers.previewSorting(
          new Request(`${base()}/preview`, { method: 'POST', ...init }),
          rig.account.id,
        )
      : rig.root.accounts.handlers.putSorting(
          new Request(base(), { method: 'PUT', ...init }),
          rig.account.id,
        );
  }
  const revision = () => rig.root.store.accountSorting.revisionOf(rig.account.id);
  const sortingNow = () => rig.root.store.accountSorting.sortingOf(rig.account.id);
  /** Staging widened in place to catch scratch, prod renamed to production. */
  const edit = (over: Record<string, unknown> = {}) => ({
    revision: revision(),
    labels: [
      { id: ids.staging, name: 'staging' },
      { id: ids.prod, name: 'production' },
    ],
    rules: [
      {
        label: 'staging',
        operator: 'or',
        future: 'auto',
        conditions: [
          { field: 'identifier', glob: 'app-staging', negated: false },
          { field: 'identifier', glob: 'scratch', negated: false },
        ],
      },
      {
        label: 'production',
        operator: 'or',
        future: 'auto',
        conditions: [{ field: 'identifier', glob: 'app-prod', negated: false }],
      },
    ],
    ...over,
  });

  it('shows each rule with what it catches, each label with the missions picking it, and a revision', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    expect(view.revision).toBe(revision());
    expect(view.rules.map((r) => [r.label, r.catches])).toEqual([
      ['staging', 1],
      ['prod', 1],
    ]);
    const staging = view.labels.find((l) => l.name === 'staging');
    expect(staging).toMatchObject({ id: ids.staging, resources: 1 });
    expect(staging?.missions).toEqual([{ id: missionId, name: 'Staging reader' }]);
    expect(view.no_label).toBe(1);
    expect(view.fields.map((f) => f.name)).toContain('name');
  });

  it('previews a rule edited in place: what moves in, the missions it reaches; nothing written', async () => {
    const before = sortingNow();
    const response = await send('preview', edit());
    expect(response.status).toBe(200);
    const preview = (await response.json()) as SortingPreviewView;
    expect(preview.moves).toEqual([
      { ref: 'scratch', name: 'scratch', level: null, from: null, to: 'staging' },
    ]);
    expect(preview.missions).toEqual([{ id: missionId, name: 'Staging reader' }]);
    expect(preview.deleting).toEqual([]);
    expect(preview.no_label).toBe(0);
    expect(sortingNow()).toEqual(before);
  });

  it('previews a resource moving out of a picked label', async () => {
    const narrowed = edit({
      rules: [
        {
          label: 'staging',
          operator: 'or',
          future: 'auto',
          conditions: [{ field: 'identifier', glob: 'none-yet', negated: false }],
        },
      ],
    });
    const preview = (await (await send('preview', narrowed)).json()) as SortingPreviewView;
    expect(preview.moves).toHaveLength(2);
    expect(preview.moves).toEqual(
      expect.arrayContaining([
        { ref: 'app-staging', name: 'app-staging', level: null, from: 'staging', to: null },
        { ref: 'app-prod', name: 'app-prod', level: null, from: 'production', to: null },
      ]),
    );
    expect(preview.missions).toEqual([{ id: missionId, name: 'Staging reader' }]);
  });

  it('saves on the previewed revision: a renamed label keeps its id, the mission keeps it; audited', async () => {
    const response = await send('put', edit());
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    expect(view.labels.find((l) => l.name === 'production')?.id).toBe(ids.prod);
    expect(view.resources).toContainEqual({
      ref: 'scratch',
      name: 'scratch',
      label: 'staging',
      rule: 1,
      held: null,
    });
    expect(rig.root.store.accountSorting.pickedLabels(missionId, rig.account.id)).toEqual([
      ids.staging,
    ]);
    // Rights left out of the edit are kept, following their label through the rename.
    expect(
      sortingNow()
        .rights.map((r) => r.labelId)
        .sort(),
    ).toEqual([ids.prod, ids.staging].sort());
    const audited = await rig.adminEntries('account-sorting-changed');
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ user_id: rig.ada.id, object: { id: rig.account.id } });
  });

  it("writes each label's rights as the editor sends them, with the catalog they are written from; audited", async () => {
    const before = (await (await get()).json()) as SortingView;
    expect(before.catalog.risks.map((r) => r.risk_id)).toContain(READ);
    expect(before.catalog.macro_actions.length).toBeGreaterThan(0);
    const right = {
      riskId: READ,
      gate: 'approval',
      quota: 4,
      periodSeconds: 3600,
      rateLimit: 10,
      rateWindowSeconds: 60,
    };
    const response = await send(
      'put',
      edit({
        rights: [
          { label: '*root', ...right },
          { label: 'production', ...right, gate: 'auto' },
        ],
      }),
    );
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    // Staging's rights are left out of the body: it is closed now; "account" opened.
    expect(view.rights).toEqual([
      expect.objectContaining({ label: '*root', riskId: READ, gate: 'approval', quota: 4 }),
      expect.objectContaining({
        label: 'production',
        riskId: READ,
        gate: 'auto',
        periodSeconds: 3600,
      }),
    ]);
    const [entry] = await rig.adminEntries('account-sorting-changed');
    expect(JSON.stringify(entry?.after)).toContain('*root');
    // A risk the account's catalog does not list is refused, nothing written.
    const unknown = await send(
      'put',
      edit({
        revision: view.revision,
        rights: [{ label: 'staging', ...right, riskId: 'depot.nope' }],
      }),
    );
    expect(unknown.status).toBe(400);
    expect(sortingNow().rights).toHaveLength(2);
  });

  it('audits the missions an edit reached: moved resources or changed rights of a label they pick', async () => {
    const reached = async () => {
      const entries = await rig.adminEntries('account-sorting-changed');
      const after = entries[entries.length - 1]?.after as { missions_reached?: unknown };
      return after.missions_reached;
    };
    const right = {
      riskId: READ,
      gate: 'auto',
      quota: 9,
      periodSeconds: 86_400,
      rateLimit: 10,
      rateWindowSeconds: 60,
    };
    const rightsNow = () =>
      sortingNow().rights.map((r) => ({
        label: r.labelId === ids.staging ? 'staging' : 'production',
        riskId: r.riskId,
        gate: r.gate,
        quota: r.quota,
        periodSeconds: r.periodSeconds,
        rateLimit: r.rateLimit,
        rateWindowSeconds: r.rateWindowSeconds,
      }));
    // Staging widened: scratch moves into the label the mission picks.
    expect((await send('put', edit())).status).toBe(200);
    expect(await reached()).toEqual([{ id: missionId, name: 'Staging reader' }]);

    // Only production's rights change: no mission picks it.
    const prodOnly = rightsNow().map((r) => (r.label === 'production' ? { ...r, ...right } : r));
    expect((await send('put', edit({ rights: prodOnly }))).status).toBe(200);
    expect(await reached()).toEqual([]);

    // Staging's rights change, nothing moves: the mission picking it is reached.
    const stagingToo = rightsNow().map((r) =>
      r.label === 'staging' ? { ...r, quota: r.quota + 1 } : r,
    );
    expect((await send('put', edit({ rights: stagingToo }))).status).toBe(200);
    expect(await reached()).toEqual([{ id: missionId, name: 'Staging reader' }]);
  });

  it('names only active missions: a revoked one picking the label is neither "picked by" nor reached', async () => {
    const revoked = await rig.root.missions.service.issue(rig.ada, {
      name: 'Old staging job',
      accounts: [{ account_id: rig.account.id, labels: ['staging'] }],
      expires_at: null,
    });
    if (!revoked.ok) throw new Error(JSON.stringify(revoked));
    await rig.root.missions.service.revoke(rig.ada, revoked.mission.id);

    const view = (await (await get()).json()) as SortingView;
    const staging = view.labels.find((l) => l.name === 'staging');
    expect(staging?.missions).toEqual([{ id: missionId, name: 'Staging reader' }]);

    const preview = (await (await send('preview', edit())).json()) as SortingPreviewView;
    expect(preview.missions).toEqual([{ id: missionId, name: 'Staging reader' }]);

    expect((await send('put', edit())).status).toBe(200);
    const entries = await rig.adminEntries('account-sorting-changed');
    const after = entries[entries.length - 1]?.after as { missions_reached?: unknown };
    expect(after.missions_reached).toEqual([{ id: missionId, name: 'Staging reader' }]);
  });

  it('refuses a save on a revision another owner saved over: "preview again", nothing written', async () => {
    const previewed = edit();
    // Another owner saves in between.
    sortAccount(rig.root.store, rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'] },
        prod: { when: ['identifier app-prod', 'identifier app-later'] },
      },
    });
    const between = sortingNow();
    const response = await send('put', previewed);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'preview-again' });
    expect(sortingNow()).toEqual(between);
    expect(await rig.adminEntries('account-sorting-changed')).toEqual([]);
  });

  it('refuses a label id of another account or an unknown one: never adopted, nothing written', async () => {
    const other = await rig.root.store.accounts.create({
      service: rig.account.service,
      owner: { kind: 'user', id: rig.ada.id },
      displayName: 'Depot other',
      credential: null,
    });
    const theirs = sortAccount(rig.root.store, other.id, { labels: { secret: {} } });
    const before = sortingNow();
    for (const id of [theirs.secret as string, 'no-such-label']) {
      const response = await send(
        'put',
        edit({ labels: [{ id, name: 'staging' }, { name: 'production' }] }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid-input' });
      // The same edit with the label's own id previews: the id is the one fault.
      const previewed = await send(
        'preview',
        edit({
          labels: [
            { id, name: 'staging' },
            { id: ids.prod, name: 'production' },
          ],
        }),
      );
      expect(previewed.status).toBe(400);
      expect(((await previewed.json()) as { message: string }).message).toContain(id);
    }
    expect(sortingNow()).toEqual(before);
    expect(rig.root.store.accountSorting.sortingOf(other.id).labels.map((l) => l.id)).toContain(
      theirs.secret,
    );
  });

  it('takes a picked label out only with confirm, the missions shown first', async () => {
    const without = edit({
      labels: [{ id: ids.prod, name: 'prod' }],
      rules: [],
    });
    const preview = (await (await send('preview', without)).json()) as SortingPreviewView;
    expect(preview.deleting).toEqual([
      { name: 'staging', missions: [{ id: missionId, name: 'Staging reader' }] },
    ]);
    const refused = await send('put', without);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: 'label-held',
      missions: [{ id: missionId, reaches_nothing: true }],
    });
    expect(sortingNow().labels.map((l) => l.id)).toContain(ids.staging);
    const confirmed = await send('put', { ...without, confirm: true });
    expect(confirmed.status).toBe(200);
    expect(rig.root.store.accountSorting.pickedLabels(missionId, rig.account.id)).toEqual([]);
    const audited = await rig.adminEntries('account-sorting-changed');
    expect(audited.at(-1)?.after).toMatchObject({ labels_deleted: ['staging'] });
  });

  it('lets a co-owner through a share preview and save, as setValidators does; a stranger reads "not found"', async () => {
    const ada = await rig.actor(rig.ada);
    await rig.root.shares.service.share(ada, rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
    expect((await get(rig.bob)).status).toBe(200);
    expect((await send('preview', edit(), rig.bob)).status).toBe(200);
    expect((await send('put', edit(), rig.bob)).status).toBe(200);
    expect((await rig.adminEntries('account-sorting-changed'))[0]?.user_id).toBe(rig.bob.id);

    const dan = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });
    const before = sortingNow();
    expect((await get(dan)).status).toBe(404);
    expect((await send('preview', edit(), dan)).status).toBe(404);
    expect((await send('put', edit({ labels: [], rules: [], confirm: true }), dan)).status).toBe(
      404,
    );
    expect(sortingNow()).toEqual(before);
  });

  it.each(['never', 'approval'])(
    'stores a rule whose later resources would be "%s" and reads it back as stored',
    async (future) => {
      const body = edit();
      const asked = { ...body, rules: [{ ...body.rules[0]!, future }, body.rules[1]!] };
      expect((await send('preview', asked)).status).toBe(200);
      expect((await send('put', asked)).status).toBe(200);
      expect(sortingNow().rules[0]?.future).toBe(future);
    },
  );

  it('suggests a name for the catch-all "unlabelled" holding rights; loading writes nothing; saved, the mission keeps it', async () => {
    const named = (name: string) => ({
      ...edit(),
      labels: [
        { id: ids.staging, name },
        { id: ids.prod, name: 'prod' },
      ],
      rules: edit().rules.map((r) => ({
        ...r,
        label: r.label === 'staging' ? name : 'prod',
      })),
    });
    const accountSlug = rig.account.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    expect((await send('put', named('unlabelled'))).status).toBe(200);
    const before = { revision: revision(), sorting: sortingNow() };
    const audited = (await rig.root.store.audit.list({})).length;

    for (let i = 0; i < 2; i++) {
      const view = (await (await get()).json()) as SortingView;
      const byName = new Map(view.labels.map((l) => [l.name, l.suggested_name]));
      // Its resources are app-staging and scratch: the account's name it is.
      expect(byName.get('unlabelled')).toBe(accountSlug);
      expect(byName.get('prod')).toBeNull();
    }
    expect({ revision: revision(), sorting: sortingNow() }).toEqual(before);
    expect(await rig.root.store.audit.list({})).toHaveLength(audited);

    expect((await send('put', named(accountSlug))).status).toBe(200);
    const after = sortingNow();
    expect(after.labels.find((l) => l.id === ids.staging)?.name).toBe(accountSlug);
    expect(rig.root.store.accountSorting.pickedLabels(missionId, rig.account.id)).toEqual([
      ids.staging,
    ]);
    const view = (await (await get()).json()) as SortingView;
    expect(view.labels.find((l) => l.id === ids.staging)?.suggested_name).toBeNull();
  });

  it('refuses a malformed body and a field the plugin does not declare', async () => {
    expect((await send('put', { labels: [] })).status).toBe(400);
    expect(
      (await send('put', edit({ rules: [{ label: 'staging', operator: 'xor', conditions: [] }] })))
        .status,
    ).toBe(400);
    const unknownField = edit({
      rules: [
        {
          label: 'staging',
          operator: 'or',
          future: 'auto',
          conditions: [{ field: 'colour', glob: 'red', negated: false }],
        },
      ],
    });
    expect((await send('preview', unknownField)).status).toBe(400);
    expect((await send('put', unknownField)).status).toBe(400);
  });
});

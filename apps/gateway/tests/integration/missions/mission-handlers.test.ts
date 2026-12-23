/**
 * The Missions HTTP surface over the real root: session,
 * reveal-once response, structured refusals.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import type { GatewayRoot } from '../../../src/server/compose/root';
import type { BootstrapKit, MissionDraft, MissionPreview } from '../../../src/server/missions';
import { branchRef } from '../../support/accounts/github';
import {
  ADA,
  buildTestRoot,
  PUBLIC_URL,
  seedInstance,
  sessionHeaders,
  type SeededInstance,
} from './support';
import { sortInto } from './labelled';

interface IssuedBody {
  mission: { id: string; name: string };
  token: { secret: string; prefix: string };
  kit: BootstrapKit;
}

describe('missions: HTTP handlers', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;

  beforeEach(async () => {
    root = await buildTestRoot();
    // GitHub 6.0.0's shape: the repository acme/app is the root, its branches the resources.
    seeded = await seedInstance(root, ADA.issuer, {
      github: { repository: 'acme/app', branches: ['main', 'web', 'infra'] },
    });
    // `app` holds the branch main with two rights; `work` the other branches at Trusting.
    sortInto(root, seeded.github.account, {
      app: {
        when: ['name main'],
        with: {
          policy: [
            {
              risk_id: 'github.read-code',
              quota: 100,
              gate: 'auto',
            },
            {
              risk_id: 'github.merge-protected',
              quota: 2,
              gate: 'approval',
            },
          ],
        },
      },
      work: {
        when: ['name *'],
        with: {
          trustLevels: {
            'github.read-code': 'trusting',
            'github.branch-write': 'trusting',
            'github.git-push': 'trusting',
            'github.bulk-file-write': 'trusting',
            'github.create-pr': 'trusting',
            'github.branch-delete': 'trusting',
            'github.force-push': 'trusting',
          },
        },
      },
    });
  });
  afterEach(async () => {
    await root.close();
  });

  function draft(overrides: Partial<MissionDraft> = {}): MissionDraft {
    return {
      name: 'Ship the billing page',
      accounts: [{ account_id: seeded.github.account.id, labels: ['work'] }],
      ...overrides,
    };
  }

  function post(path: string, headers: Headers, body?: unknown): Request {
    return new Request(`${PUBLIC_URL}${path}`, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function issue(): Promise<IssuedBody> {
    const res = await root.missions.handlers.issue(
      post('/api/missions', await sessionHeaders(root, seeded.ada), draft()),
    );
    expect(res.status).toBe(201);
    return (await res.json()) as IssuedBody;
  }

  it('issues: 201 with the secret once, the kit, and no-store', async () => {
    const res = await root.missions.handlers.issue(
      post('/api/missions', await sessionHeaders(root, seeded.ada), draft()),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as IssuedBody;
    expect(body.token.secret).toMatch(/^vbn_live_/);
    expect(body.kit.env).toContain(body.token.secret);
    expect(body.kit.mcp_json).toContain(`${PUBLIC_URL}/mcp`);
    expect(body.kit.mcp_json).toContain('${VAUBAAN_MISSION_TOKEN}');
    expect((await root.missions.service.verifyToken(body.token.secret)).outcome).toBe('verified');
    // The secret is not recoverable afterwards.
    const detail = await root.missions.service.get(seeded.ada, body.mission.id);
    expect(JSON.stringify(detail)).not.toContain(body.token.secret);
  });

  it('needs a user session: nobody is 401, the bootstrap operator is 403', async () => {
    const anonymous = new Headers({ origin: PUBLIC_URL, 'content-type': 'application/json' });
    const res = await root.missions.handlers.issue(post('/api/missions', anonymous, draft()));
    expect(res.status).toBe(401);

    const bootstrap = await root.auth.sessions.create({ kind: 'bootstrap' });
    const asBootstrap = new Headers({
      origin: PUBLIC_URL,
      cookie: `${SESSION_COOKIE}=${bootstrap.id}`,
      'content-type': 'application/json',
    });
    const refused = await root.missions.handlers.issue(post('/api/missions', asBootstrap, draft()));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: 'forbidden' });
  });

  it('answers 400 to a body that is not a draft, naming the fields', async () => {
    const headers = await sessionHeaders(root, seeded.ada);
    const notJson = await root.missions.handlers.issue(
      new Request(`${PUBLIC_URL}/api/missions`, { method: 'POST', headers, body: '{nope' }),
    );
    expect(notJson.status).toBe(400);
    const malformed = await root.missions.handlers.issue(
      post('/api/missions', headers, { ...draft(), accepted_risks: ['*'] }),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: 'invalid-draft' });
  });

  it('answers 422 with the preview when the draft exceeds the authority', async () => {
    const res = await root.missions.handlers.issue(
      post('/api/missions', await sessionHeaders(root, seeded.bob), draft()),
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; preview: MissionPreview };
    expect(body.error).toBe('refused');
    expect(body.preview.ok).toBe(false);
    expect(body.preview.issues[0]?.code).toBe('account-unknown');
  });

  it('previews without writing: what passes, the summary, the resolved draft', async () => {
    const res = await root.missions.handlers.preview(
      post(
        '/api/missions/preview',
        await sessionHeaders(root, seeded.ada),
        // An agent's proposal names the service and the labels, not the ids.
        draft({ accounts: [{ service: 'github', labels: ['app'] }] }),
      ),
    );
    expect(res.status).toBe(200);
    const { preview } = (await res.json()) as { preview: MissionPreview };
    expect(preview.ok).toBe(true);
    expect(preview.resolved[0]?.account_id).toBe(seeded.github.account.id);
    const labels = root.store.accountSorting.sortingOf(seeded.github.account.id).labels;
    expect(preview.resolved[0]?.label_ids).toEqual([labels.find((l) => l.name === 'app')?.id]);
    expect(preview.accounts[0]?.reached.map((r) => r.ref)).toEqual([branchRef('acme/app', 'main')]);
    // The rights are the label's, as the account's owners set them.
    expect(preview.accounts[0]?.labels[0]?.rights.map((r) => [r.risk_id, r.gate]).sort()).toEqual([
      ['github.branch-write', 'approval'],
      ['github.read-code', 'auto'],
    ]);
    expect(preview.summary.can).toMatch(/^GitHub "acme-org": 2 risks on "app" \(1 \w+\)/);
    expect(await root.store.missions.listForCreator(seeded.ada.id)).toEqual([]);
  });

  it('rotates: 200 with a new secret, 404 for someone else, 409 once revoked', async () => {
    const issued = await issue();
    const path = `/api/missions/${issued.mission.id}/rotate`;
    const foreign = await root.missions.handlers.rotate(
      post(path, await sessionHeaders(root, seeded.bob)),
      issued.mission.id,
    );
    expect(foreign.status).toBe(404);

    const rotated = await root.missions.handlers.rotate(
      post(path, await sessionHeaders(root, seeded.ada)),
      issued.mission.id,
    );
    expect(rotated.status).toBe(200);
    expect(rotated.headers.get('cache-control')).toBe('no-store');
    const body = (await rotated.json()) as IssuedBody;
    expect(body.token.secret).not.toBe(issued.token.secret);
    expect(body.kit.env).toContain(body.token.secret);
    expect((await root.missions.service.verifyToken(issued.token.secret)).outcome).toBe('retired');

    const revoked = await root.missions.handlers.revoke(
      post(`/api/missions/${issued.mission.id}/revoke`, await sessionHeaders(root, seeded.ada)),
      issued.mission.id,
    );
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({
      mission: { id: issued.mission.id, status: 'revoked' },
      prepared_revoked: [],
    });

    const tooLate = await root.missions.handlers.rotate(
      post(path, await sessionHeaders(root, seeded.ada)),
      issued.mission.id,
    );
    expect(tooLate.status).toBe(409);
    expect(await tooLate.json()).toMatchObject({ error: 'mission-revoked' });
  });

  it('revokes: 404 for a mission that is not the caller’s', async () => {
    const issued = await issue();
    const res = await root.missions.handlers.revoke(
      post(`/api/missions/${issued.mission.id}/revoke`, await sessionHeaders(root, seeded.bob)),
      issued.mission.id,
    );
    expect(res.status).toBe(404);
    expect((await root.missions.service.verifyToken(issued.token.secret)).outcome).toBe('verified');
  });
});

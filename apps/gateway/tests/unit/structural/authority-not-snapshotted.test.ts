/**
 * Structural test (spec §10): "access to a mission is derived from the users of its accounts,
 * never stored" — and the authority it rests on, a user's authority on an account, is
 * recomputed from the account's current users, never from a snapshot.
 *
 * Two halves. Statically, the authority module keeps nothing between two questions: its
 * classes hold their dependencies and no other state, and they reach neither a cache nor the
 * web session (whose `login.groups` is the claim list of the last sign-in, kept for display);
 * the rule of reach (`store/reach.ts`) is pure; no table stores who reaches a mission.
 * Behaviourally, one long-lived instance is asked the same question around changes of the
 * account's users made straight in the store: issuance, the account's user check, and who
 * reaches a mission — while the mission's key keeps working whoever made it (A3).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MISSION_STATUSES } from '../../../src/server/store/repositories/enums';
import { authorityRig, READ, type AuthorityRig } from '../../integration/authority/support';

const AUTHORITY = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/server/authority');
const SOURCES = readdirSync(AUTHORITY)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => ({ name, text: readFileSync(join(AUTHORITY, name), 'utf8') }));

describe('authority is recomputed, never snapshotted', () => {
  describe('the authority module keeps no state', () => {
    it('finds the module', () => {
      expect(SOURCES.map((s) => s.name)).toEqual(
        expect.arrayContaining(['authority-service.ts', 'mission-grounds.ts']),
      );
    });

    it.each(SOURCES)(
      '$name: its classes hold their dependencies and nothing else',
      ({ name, text }) => {
        const source = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true);
        const state: string[] = [];
        const visit = (node: ts.Node): void => {
          if (ts.isClassDeclaration(node)) {
            for (const member of node.members) {
              // A field is state. The only one allowed is the `deps` constructor parameter.
              if (ts.isPropertyDeclaration(member)) {
                state.push(`${node.name?.text}.${member.name.getText(source)}`);
              }
              if (ts.isConstructorDeclaration(member)) {
                for (const parameter of member.parameters) {
                  const isField = (ts.getModifiers(parameter) ?? []).length > 0;
                  if (isField && parameter.name.getText(source) !== 'deps') {
                    state.push(`${node.name?.text}.${parameter.name.getText(source)}`);
                  }
                }
              }
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
        expect(state).toEqual([]);
      },
    );

    it.each(SOURCES)('$name: reaches no cache and no web session', ({ text }) => {
      const imports = [...text.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '');
      for (const specifier of imports) {
        expect(specifier).not.toMatch(/cache|session|compose\/ports|\/auth\b/i);
      }
      // No module-level memo either.
      expect(text).not.toMatch(/^(?:const|let) \w+ = new (?:Map|Set|WeakMap)\b/m);
      expect(text).not.toMatch(/CacheClient|login\.groups/);
    });
  });

  describe('one long-lived instance, the account users changed in the store between two questions', () => {
    let rig: AuthorityRig;

    beforeEach(async () => {
      rig = await authorityRig();
    });
    afterEach(async () => {
      await rig.close();
    });

    const join_ = () => rig.root.store.accountUsers.add(rig.account.id, rig.bob.id);
    const leave = () => rig.root.store.accountUsers.remove(rig.account.id, rig.bob.id);
    // The accounts the issuance offers Bob: held, its labels all his to pick.
    const held = async () =>
      (await rig.root.missions.service.issuanceContext(rig.bob)).map((c) => c.id);

    it('issuance follows the account users on the very next question', async () => {
      expect(await held()).toEqual([]);
      await join_();
      expect(await held()).toEqual([rig.account.id]);
      await leave();
      expect(await held()).toEqual([]);
      expect((await rig.tryIssue(rig.bob, [READ])).ok).toBe(false);
      await join_();
      expect((await rig.tryIssue(rig.bob, [READ])).ok).toBe(true);
    });

    it('the web session of the last sign-in does not keep an authority alive', async () => {
      await join_();
      const session = await rig.root.auth.sessions.create({
        kind: 'user',
        userId: rig.bob.id,
        login: { email: rig.bob.email, groups: [] },
      });
      const headers = new Headers({ cookie: session.setCookie.split(';')[0] ?? '' });
      const signedIn = async () =>
        (await rig.root.auth.authenticator.authenticate(headers))?.kind === 'user';
      expect(await signedIn()).toBe(true);
      expect(await held()).toEqual([rig.account.id]);
      await leave();
      // The session still stands; the account is no longer his.
      expect(await signedIn()).toBe(true);
      expect(await held()).toEqual([]);
    });

    it('managing the account follows its users too', async () => {
      const canManage = async () =>
        rig.root.accounts.service
          .requireUser(await rig.actor(rig.bob), rig.account.id)
          .then(() => true)
          .catch(() => false);
      expect(await canManage()).toBe(false);
      await join_();
      expect(await canManage()).toBe(true);
      await leave();
      expect(await canManage()).toBe(false);
    });

    it('who reaches a mission follows the account users on the very next read, both ways, and is written nowhere', async () => {
      await join_();
      const mission = await rig.issueFor(rig.bob, [READ]);
      const { service } = rig.root.missions;
      const row = () =>
        rig.root.store.db
          .prepare<[string], { status: string; updated_at: string; closed_at: string | null }>(
            'SELECT status, updated_at, closed_at FROM missions WHERE id = ?',
          )
          .get(mission.mission.id);
      const asIssued = row();
      expect(asIssued).toMatchObject({ status: 'active', closed_at: null });

      for (let round = 0; round < 3; round += 1) {
        await leave();
        expect(await service.get(rig.bob, mission.mission.id)).toBeNull();
        expect(await service.list(rig.bob)).toEqual([]);
        // The key keeps working whoever made it (A3): reach is no condition of the door.
        expect((await rig.read(mission)).result).toBeDefined();
        expect(row()).toEqual(asIssued);

        await join_();
        expect((await service.get(rig.bob, mission.mission.id))?.mission.id).toBe(
          mission.mission.id,
        );
        expect((await service.list(rig.bob)).map((m) => m.mission.id)).toEqual([
          mission.mission.id,
        ]);
        expect(row()).toEqual(asIssued);
      }
      // Three calls, all allowed, all counted.
      const missionLog = await rig.root.store.missionLogs.getByMission(mission.mission.id);
      const counters = await rig.root.store.missionLogs.counters(missionLog?.id ?? '');
      expect(counters.map((c) => c.consumed)).toEqual([3]);
    });
  });

  describe('no table stores who reaches a mission', () => {
    it('the schema has no list of a mission’s people: only its accounts, and its creator as information', async () => {
      const rig = await authorityRig();
      try {
        const { db } = rig.root.store;
        const tables = db
          .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((t) => t.name);
        expect(tables).not.toContain('mission_members');
        // Every column of a mission table that names a user: who made it or a version of it,
        // never who reaches it.
        const userColumns = tables
          .filter((name) => name.startsWith('mission'))
          .flatMap((table) =>
            db
              .prepare<[], { name: string }>(`SELECT name FROM pragma_table_info('${table}')`)
              .all()
              .filter((c) => /user|member|holder_user|reach/.test(c.name))
              .map((c) => `${table}.${c.name}`),
          );
        expect(userColumns.sort()).toEqual([
          'mission_versions.author_user_id',
          'missions.creator_user_id',
        ]);
      } finally {
        await rig.close();
      }
    });

    it('the rule of reach is pure: no state, no store, read from the rows it is handed', () => {
      const text = readFileSync(resolve(AUTHORITY, '../store/reach.ts'), 'utf8');
      expect(text).not.toMatch(/\bclass\b|new (?:Map|Set|WeakMap)\b|^(?:let|var) /m);
      const imports = [...text.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '');
      expect(imports).toEqual(['./types.ts']);
    });

    it('outside the store, the rule is restated only by the operator’s report of migration 0071', () => {
      const SERVER_DIR = resolve(AUTHORITY, '..');
      const restating = (function walk(dir: string): string[] {
        return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) return entry.name === 'store' ? [] : walk(path);
          if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
          const text = readFileSync(path, 'utf8');
          return /mission_accounts/.test(text) && /account_users/.test(text)
            ? [relative(SERVER_DIR, path)]
            : [];
        });
      })(SERVER_DIR);
      expect(restating).toEqual(['migration-dry-run/report-0071.ts']);
    });
  });

  describe('`orphaned` is never stored: a former state, gone (ADR a-lost-account-is-lost-for-its-part-of-a-mission)', () => {
    const SERVER = resolve(AUTHORITY, '..');
    const MIGRATIONS = resolve(SERVER, '../../migrations');
    const SKIPPED = /\.test\.tsx?$|\/testing\.ts$/;

    function productionSources(dir: string): { path: string; text: string }[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return productionSources(path);
        if (!/\.tsx?$/.test(entry.name) || SKIPPED.test(path)) return [];
        return [{ path: relative(SERVER, path), text: readFileSync(path, 'utf8') }];
      });
    }
    const PRODUCTION = productionSources(SERVER);

    it('no production source writes the status', () => {
      expect(PRODUCTION.length).toBeGreaterThan(100);
      const writers = PRODUCTION.filter(
        ({ text }) =>
          /markOrphaned/.test(text) ||
          /status\s*=\s*'orphaned'[^;]*\bWHERE\b/i.test(text) ||
          /SET\s+status\s*=\s*'orphaned'/i.test(text) ||
          /setStatus\([^)]*'orphaned'/.test(text),
      ).map((s) => s.path);
      expect(writers).toEqual([]);
    });

    it('the repository cannot store it: neither its type, nor its parser, nor the table', async () => {
      expect(MISSION_STATUSES).not.toContain('orphaned');
      const rig = await authorityRig();
      try {
        const { db } = rig.root.store;
        const triggers = db
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'missions' ORDER BY name",
          )
          .all()
          .map((t) => t.name);
        expect(triggers).toEqual([
          'missions_orphaned_not_stored_insert',
          'missions_orphaned_not_stored_update',
        ]);
        const mission = await rig.issueFor(rig.ada, [READ]);
        expect(() =>
          db
            .prepare("UPDATE missions SET status = 'orphaned' WHERE id = ?")
            .run(mission.mission.id),
        ).toThrow(/never stored/);
      } finally {
        await rig.close();
      }
    });

    it('the last migration that mentions the value is the one that removes it', () => {
      const mentioning = readdirSync(MIGRATIONS)
        .filter((name) => name.endsWith('.sql'))
        .sort()
        .filter((name) => /'orphaned'/.test(readFileSync(join(MIGRATIONS, name), 'utf8')));
      expect(mentioning).toEqual(['0001_schema.sql', '0007_orphaned_not_stored.sql']);
    });
  });
});

/**
 * Test helper: the store an alpha.50 gateway leaves (migrations up to 0066, its last), written
 * in SQL as such a gateway holds it once the labels move ran: the labels model with its two
 * built-in labels, `*account` and `*open`, and the real plugins' risk ids of that release.
 *
 *   GitHub `acme/app` (branches main, feature/login, feature/signup):
 *     *account  github.read-code (alpha.50 routed list_branches there),
 *               github.branch-protection-write
 *     *open     nothing (alpha.50 put no GitHub tool there)
 *     prod      (name main)       github.read-code, github.merge-protected, github.create-pr
 *     features  (name feature/*)  github.read-code, github.feature-branch-write, github.create-pr
 *   Vercel "Vercel web" (project web):
 *     *account  vercel.read-account (asks first)
 *     *open     vercel.read-account, free: alpha.50 routed the docs search there
 *               (`noAccountDataTools`), whose risk was then `read-account`
 *     web       (name web)        vercel.read-deployment
 *
 *   Missions, each with one live key:
 *     "Lead the app"   picks *account, prod and features of GitHub
 *     "Feature work"   picks features alone: create-pr and read-code moved to root
 *     "Docs on Vercel" picks web, holds "open" (no untick)
 *     "Deploy web"     picks web, left "open" out (`mission_open_left_out`)
 *
 * For the upgrade test of the resource tree (`resource-tree-upgrade.test.ts`).
 */
import { serializeSecret } from '../../../src/server/accounts';
import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import { mintMissionToken } from '../../../src/server/missions/token';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import { sealText } from '../../../src/server/store/encryptor';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';
import { validEnv } from '../config/testing';
import { TEST_PUBLIC_URL } from '../execution/testing';

/** The last migration of v2.0.0-alpha.50. */
export const ALPHA_50_LAST_MIGRATION = 66;
export const AT = '2026-12-10T08:00:00.000Z';
export const REPOSITORY = 'acme/app';
export const GITHUB_TOKEN = 'github_pat_11AAAAAAA0ALPHA50STORE_0123456789abcdefghijklmn';
export const VERCEL_TEAM = 'team_alpha50store';
export const VERCEL_TOKEN = 'vcp_alpha50store_token';

/** The missions, by the id the store gives them. */
export const MISSIONS = {
  lead: { id: 'm-lead', name: 'Lead the app' },
  feature: { id: 'm-feature', name: 'Feature work' },
  docs: { id: 'm-docs', name: 'Docs on Vercel' },
  deploy: { id: 'm-deploy', name: 'Deploy web' },
} as const;

export type MissionKey = keyof typeof MISSIONS;

/** The label ids the store gives. */
export const LABELS = {
  ghRoot: 'lbl-gh-account',
  ghOpen: 'lbl-gh-open',
  ghProd: 'lbl-gh-prod',
  ghFeatures: 'lbl-gh-features',
  vcRoot: 'lbl-vc-account',
  vcOpen: 'lbl-vc-open',
  vcWeb: 'lbl-vc-web',
} as const;

type Value = string | number | Buffer | null;

export const env = (path: string) =>
  validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, VAUBAAN_STORE_PATH: path });

/** Writes the store; returns each mission's Bearer. */
export async function writeAlpha50Store(path: string): Promise<Record<MissionKey, string>> {
  const encryptor = await createEncryptor(loadInstanceConfig({ env: env(path) }).config.encryption);
  const db = openDb({ path });
  try {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version <= ALPHA_50_LAST_MIGRATION),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, issuer, subject, email, display_name, status, created_at)
       VALUES ('ada', 'k-ada', 'http://idp.test', 'idp|ada', 'ada@example.com', 'ada', 'active', ?)`,
      AT,
    );

    const account = async (
      id: string,
      service: string,
      name: string,
      fields: Record<string, string>,
      metadata: string | null,
    ) => {
      const sealed = await sealText(
        encryptor,
        id,
        serializeSecret({ kind: 'api-key', fields, metadata: {} }),
      );
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           credential_blob, key_version, metadata_json, created_at, updated_at)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?, ?, ?)`,
        id,
        service,
        name,
        sealed.blob,
        sealed.keyVersion,
        metadata,
        AT,
        AT,
      );
    };
    const item = (id: string, accountId: string, ref: string, name: string, meta: unknown) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
           metadata_json, first_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        name,
        AT,
        JSON.stringify(meta),
        AT,
      );
    const label = (id: string, accountId: string, name: string, builtin: string | null) =>
      run(
        'INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES (?, ?, ?, ?, ?)',
        id,
        accountId,
        name,
        builtin,
        AT,
      );
    let rulePosition = 0;
    const rule = (accountId: string, labelId: string, glob: string) => {
      const id = `rule:${accountId}:${(rulePosition += 1)}`;
      run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
         VALUES (?, ?, ?, ?, 'and', 'auto', ?)`,
        id,
        accountId,
        rulePosition,
        labelId,
        AT,
      );
      run(
        `INSERT INTO label_rule_conditions (rule_id, position, field, glob) VALUES (?, 1, 'name', ?)`,
        id,
        glob,
      );
    };
    const right = (
      labelId: string,
      riskId: string,
      gate: 'auto' | 'approval',
      quota: number,
      rate = 60,
    ) =>
      run(
        `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
           rate_window_seconds) VALUES (?, ?, ?, ?, 86400, ?, 60)`,
        labelId,
        riskId,
        gate,
        quota,
        rate,
      );

    // GitHub: one repository, three branches.
    await account(
      'gh',
      'github',
      REPOSITORY,
      { token: GITHUB_TOKEN, repository: REPOSITORY },
      JSON.stringify({ fields: { repository: REPOSITORY } }),
    );
    const branch = (id: string, name: string, isDefault: boolean) =>
      item(id, 'gh', `${REPOSITORY}:${name}`, name, {
        repository: REPOSITORY,
        default: isDefault,
        protected: false,
      });
    branch('b-main', 'main', true);
    branch('b-login', 'feature/login', false);
    branch('b-signup', 'feature/signup', false);
    label(LABELS.ghRoot, 'gh', '*account', 'account');
    label(LABELS.ghOpen, 'gh', '*open', 'open');
    label(LABELS.ghProd, 'gh', 'prod', null);
    label(LABELS.ghFeatures, 'gh', 'features', null);
    rule('gh', LABELS.ghProd, 'main');
    rule('gh', LABELS.ghFeatures, 'feature/*');
    right(LABELS.ghRoot, 'github.read-code', 'auto', 200);
    right(LABELS.ghRoot, 'github.branch-protection-write', 'auto', 5, 10);
    right(LABELS.ghProd, 'github.read-code', 'auto', 100);
    right(LABELS.ghProd, 'github.merge-protected', 'approval', 10);
    right(LABELS.ghProd, 'github.create-pr', 'auto', 20);
    right(LABELS.ghFeatures, 'github.read-code', 'auto', 300, 120);
    right(LABELS.ghFeatures, 'github.feature-branch-write', 'auto', 100);
    right(LABELS.ghFeatures, 'github.create-pr', 'auto', 50);

    // Vercel: one team, one project.
    await account(
      'vc',
      'vercel',
      'Vercel web',
      { token: VERCEL_TOKEN, team_id: VERCEL_TEAM },
      JSON.stringify({ fields: { team_id: VERCEL_TEAM } }),
    );
    item('p-web', 'vc', 'prj_web', 'web', { team_id: VERCEL_TEAM });
    label(LABELS.vcRoot, 'vc', '*account', 'account');
    label(LABELS.vcOpen, 'vc', '*open', 'open');
    label(LABELS.vcWeb, 'vc', 'web', null);
    rulePosition = 0;
    rule('vc', LABELS.vcWeb, 'web');
    right(LABELS.vcRoot, 'vercel.read-account', 'approval', 10);
    right(LABELS.vcOpen, 'vercel.read-account', 'auto', 100);
    right(LABELS.vcWeb, 'vercel.read-deployment', 'auto', 50);

    // The labels move ran on this gateway (alpha.48 to alpha.50): a later start never runs it.
    run(
      "INSERT INTO label_migration_runs (id, ran_at, summary_json) VALUES ('run-alpha-48', ?, '{}')",
      AT,
    );

    const mission = (key: MissionKey, picks: Record<string, readonly string[]>) => {
      const { id, name } = MISSIONS[key];
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at)
         VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
        id,
        name,
        AT,
        AT,
        AT,
      );
      for (const [accountId, labels] of Object.entries(picks)) {
        run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, accountId);
        for (const labelId of labels) {
          run(
            'INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)',
            id,
            accountId,
            labelId,
          );
        }
      }
    };
    mission('lead', { gh: [LABELS.ghRoot, LABELS.ghProd, LABELS.ghFeatures] });
    mission('feature', { gh: [LABELS.ghFeatures] });
    mission('docs', { vc: [LABELS.vcWeb] });
    mission('deploy', { vc: [LABELS.vcWeb] });
    run(
      "INSERT INTO mission_open_left_out (mission_id, account_id) VALUES (?, 'vc')",
      MISSIONS.deploy.id,
    );

    const bearers = {} as Record<MissionKey, string>;
    for (const key of Object.keys(MISSIONS) as MissionKey[]) {
      const minted = await mintMissionToken();
      run(
        `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
           holder_user_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', 'member', 'ada', 'ada', ?)`,
        `t-${key}`,
        MISSIONS[key].id,
        minted.prefix,
        minted.hash,
        minted.hashAlg,
        AT,
      );
      bearers[key] = minted.secret;
    }
    db.pragma('wal_checkpoint(TRUNCATE)');
    return bearers;
  } finally {
    db.close();
  }
}

/**
 * One-time upload links (spec §4.1 quinquies; migration 0086; ADR
 * an-upload-link-is-a-door-of-the-host). The link tool's call adds a row; the upload door finds
 * it by the SHA-256 of the secret in the URL and claims it once, before any byte goes on. The
 * secret itself is never stored.
 */

import type { Iso } from '../types.ts';
import { nowIso, type RepoContext } from './context.ts';

export interface UploadLinkRecord {
  /** SHA-256 hex of the secret. */
  readonly secretHash: string;
  /** The plugin id the path names. */
  readonly service: string;
  readonly missionId: string;
  readonly accountId: string;
  /** The resource the object goes in (a bucket). */
  readonly resourceRef: string;
  /** The object, as the plugin named it. */
  readonly target: Readonly<Record<string, string>>;
  /** The bytes the body must have. */
  readonly size: number;
  readonly tokenId: string | null;
  readonly tokenHolder: string | null;
  readonly agentLabel: string | null;
  readonly expiresAt: Iso;
  readonly createdAt: Iso;
  readonly usedAt: Iso | null;
}

export type NewUploadLink = Omit<UploadLinkRecord, 'createdAt' | 'usedAt'>;

export interface UploadLinksRepo {
  /** Adds a link, and deletes the rows whose expiry is more than a day old. */
  add(link: NewUploadLink): Promise<void>;
  /** The link of this secret hash on this service, used or not; `null`: none. */
  find(service: string, secretHash: string): Promise<UploadLinkRecord | null>;
  /**
   * Claims the link for its one upload: `true` when this call set `used_at`, `false` when it
   * was already used, expired at `now`, or is not there. One write: two PUTs never both win.
   */
  claim(service: string, secretHash: string, now: Iso): Promise<boolean>;
}

interface UploadLinkRow {
  secret_hash: string;
  service: string;
  mission_id: string;
  account_id: string;
  resource_ref: string;
  target_json: string;
  size: number;
  token_id: string | null;
  token_holder: string | null;
  agent_label: string | null;
  expires_at: string;
  created_at: string;
  used_at: string | null;
}

const COLUMNS =
  'secret_hash, service, mission_id, account_id, resource_ref, target_json, size, token_id, ' +
  'token_holder, agent_label, expires_at, created_at, used_at';

/** A used or expired row is kept a day past its expiry, then deleted. */
const KEEP_AFTER_EXPIRY_MS = 24 * 60 * 60 * 1000;

function targetOf(json: string): Readonly<Record<string, string>> {
  const parsed: unknown = JSON.parse(json);
  const target: Record<string, string> = {};
  if (typeof parsed === 'object' && parsed !== null) {
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') target[key] = value;
    }
  }
  return target;
}

function toRecord(row: UploadLinkRow): UploadLinkRecord {
  return {
    secretHash: row.secret_hash,
    service: row.service,
    missionId: row.mission_id,
    accountId: row.account_id,
    resourceRef: row.resource_ref,
    target: targetOf(row.target_json),
    size: row.size,
    tokenId: row.token_id,
    tokenHolder: row.token_holder,
    agentLabel: row.agent_label,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    usedAt: row.used_at,
  };
}

export function createUploadLinksRepo(ctx: RepoContext): UploadLinksRepo {
  const { db } = ctx;
  const insert = db.prepare<
    [
      string,
      string,
      string,
      string,
      string,
      string,
      number,
      string | null,
      string | null,
      string | null,
      string,
      string,
    ]
  >(`INSERT INTO upload_links (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`);
  const purge = db.prepare<[string]>('DELETE FROM upload_links WHERE expires_at < ?');
  const select = db.prepare<[string, string], UploadLinkRow>(
    `SELECT ${COLUMNS} FROM upload_links WHERE service = ? AND secret_hash = ?`,
  );
  const take = db.prepare<[string, string, string, string]>(
    `UPDATE upload_links SET used_at = ?
     WHERE service = ? AND secret_hash = ? AND used_at IS NULL AND expires_at > ?`,
  );
  const addOne = db.transaction((link: NewUploadLink, createdAt: string) => {
    purge.run(new Date(Date.parse(createdAt) - KEEP_AFTER_EXPIRY_MS).toISOString());
    insert.run(
      link.secretHash,
      link.service,
      link.missionId,
      link.accountId,
      link.resourceRef,
      JSON.stringify(link.target),
      link.size,
      link.tokenId,
      link.tokenHolder,
      link.agentLabel,
      link.expiresAt,
      createdAt,
    );
  });

  return {
    async add(link) {
      addOne(link, nowIso(ctx));
    },
    async find(service, secretHash) {
      const row = select.get(service, secretHash);
      return row ? toRecord(row) : null;
    },
    async claim(service, secretHash, now) {
      return take.run(now, service, secretHash, now).changes === 1;
    },
  };
}

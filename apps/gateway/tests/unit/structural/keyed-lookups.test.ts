/**
 * Structural: a mission token, an account's user and a request's held arguments
 * are read and changed only with their parent (security audit 2026-10-31, L8).
 *
 * Every service checks ownership before it touches one of them, and a check
 * forgotten once would be an IDOR. The repositories therefore take a key that
 * carries the parent — `(missionId, tokenId)`, `(accountId, userId)`,
 * `(missionId, requestId)` — and offer no bare-id variant: a lookup by id
 * alone does not compile (the type assertions below run in `tsc`), and the
 * source of the three repositories holds no statement that selects or updates
 * one of these rows by `id = ?` alone outside their own internal reads.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  MissionsRepo,
  MissionTokenKey,
} from '../../../src/server/store/repositories/missions';
import type { RequestKey, RequestsRepo } from '../../../src/server/store/repositories/requests';
import type { AccountUsersRepo } from '../../../src/server/store/repositories/account-users';

const REPOSITORIES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../src/server/store/repositories',
);

describe('lookups keyed by their parent', () => {
  it('a token, an account user and held arguments take a key with their parent, never an id alone', () => {
    expectTypeOf<Parameters<MissionsRepo['getToken']>[0]>().toEqualTypeOf<MissionTokenKey>();
    expectTypeOf<Parameters<MissionsRepo['revokeToken']>[0]>().toEqualTypeOf<MissionTokenKey>();
    expectTypeOf<Parameters<MissionsRepo['markTokenUsed']>[0]>().toEqualTypeOf<MissionTokenKey>();
    // An account's user is named by the account and the person, together.
    expectTypeOf<Parameters<AccountUsersRepo['isUser']>>().toEqualTypeOf<[string, string]>();
    expectTypeOf<Parameters<AccountUsersRepo['remove']>>().toEqualTypeOf<[string, string]>();
    expectTypeOf<Parameters<RequestsRepo['getArguments']>[0]>().toEqualTypeOf<RequestKey>();
    expectTypeOf<AccountUsersRepo>().not.toHaveProperty('getById');
    // `string` is not a key: a bare id does not compile.
    expectTypeOf<string>().not.toExtend<MissionTokenKey>();
    expectTypeOf<string>().not.toExtend<RequestKey>();
  });

  it('the repositories name the parent in every statement that reads or changes one by its id', () => {
    const source = (file: string) => readFileSync(resolve(REPOSITORIES, file), 'utf8');
    const statements: Record<string, readonly RegExp[]> = {
      'missions/holders.ts': [
        /SELECT \$\{TOKEN_COLUMNS\} FROM mission_tokens WHERE mission_id = \? AND id = \?/,
        /UPDATE mission_tokens SET status = 'revoked', retired_at = \?\s+WHERE mission_id = \? AND id = \? AND status = 'active'/,
        /UPDATE mission_tokens SET last_used_at = \?\s+WHERE mission_id = \? AND id = \?/,
      ],
      'account-users.ts': [
        /FROM account_users au\s+WHERE au\.account_id = \? AND au\.user_id = \?/,
        /DELETE FROM account_users WHERE account_id = \? AND user_id = \?/,
        /FROM account_users WHERE account_id = \? AND user_id = \?/,
      ],
      'requests.ts': [/FROM requests WHERE mission_id = \? AND id = \?/],
    };
    for (const [file, expected] of Object.entries(statements)) {
      const text = source(file);
      for (const statement of expected) expect(text, file).toMatch(statement);
    }
  });
});

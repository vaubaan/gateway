-- Migration 0072 — a bell per account and user (ADR a-bell-per-account-and-user-rings-any-user-answers;
-- intent "Choose which accounts ring my bell"; spec §2.3, invariants 5 and 7; P761).
--
--   account_users.bell   1: the account's requests ring this user. Lit at the move for everyone
--                        notified before it: the validators the account's users named who are
--                        still active users of it, or every user when none of them is.
--   account_validators   dropped: any user of the account answers its requests.

ALTER TABLE account_users ADD COLUMN bell INTEGER NOT NULL DEFAULT 1 CHECK (bell IN (0, 1));

-- An account whose users named validators still among its active users rings only them.
UPDATE account_users SET bell = 0
WHERE account_id IN (
    SELECT v.account_id FROM account_validators v
    JOIN account_users au ON au.account_id = v.account_id AND au.user_id = v.user_id
    JOIN users u ON u.id = v.user_id AND u.status = 'active'
    WHERE v.principal_kind = 'user'
  )
  AND user_id NOT IN (
    SELECT v.user_id FROM account_validators v
    WHERE v.account_id = account_users.account_id AND v.principal_kind = 'user'
  );

DROP TABLE account_validators;

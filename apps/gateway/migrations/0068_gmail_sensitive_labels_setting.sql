-- Migration 0068 — the Gmail labels an owner treats as sensitive are an account setting
-- (intent "Declare which Gmail labels are sensitive"; ADR account-settings-live-outside-the-key).
--
--   accounts.settings_json   `sensitive_labels`: the labels a Gmail mailbox still held in its
--                            metadata (the owner's edit over the discovered list, as the store
--                            read them; v4 wrote them, migration 0051 kept them), each once,
--                            joined with ", ". Only when the account has no such setting yet:
--                            a value the owner already saved is kept.
--   account_resources        `sensitive_labels` leaves both metadata columns of a Gmail
--                            mailbox: the classifier reads the setting only.
--
-- A label name holding a comma cannot be a setting entry and is left out. Portable SQL but
-- the JSON functions and TEMP tables.

CREATE TEMP TABLE gm_sensitive_names AS
  SELECT DISTINCT r.account_id, trim(e.value) AS name
  FROM account_resources r
    JOIN accounts a ON a.id = r.account_id AND a.service = 'gmail',
    json_each(
      json_patch(COALESCE(r.metadata_json, '{}'), COALESCE(r.owner_metadata_json, '{}')),
      '$.sensitive_labels'
    ) e
  WHERE e.type = 'text' AND trim(e.value) <> '' AND instr(e.value, ',') = 0;

CREATE TEMP TABLE gm_sensitive AS
  SELECT account_id, group_concat(name, ', ') AS labels
  FROM (SELECT account_id, name FROM gm_sensitive_names ORDER BY account_id, name)
  GROUP BY account_id;

UPDATE accounts
SET settings_json = json_set(
      COALESCE(settings_json, '{}'),
      '$.sensitive_labels',
      (SELECT labels FROM gm_sensitive g WHERE g.account_id = accounts.id)
    )
WHERE id IN (SELECT account_id FROM gm_sensitive)
  AND COALESCE(json_extract(settings_json, '$.sensitive_labels'), '') = '';

UPDATE account_resources
SET metadata_json = CASE WHEN metadata_json IS NULL THEN NULL
      ELSE json_remove(metadata_json, '$.sensitive_labels') END,
    owner_metadata_json = CASE WHEN owner_metadata_json IS NULL THEN NULL
      ELSE json_remove(owner_metadata_json, '$.sensitive_labels') END
WHERE account_id IN (SELECT id FROM accounts WHERE service = 'gmail');

DROP TABLE gm_sensitive;
DROP TABLE gm_sensitive_names;

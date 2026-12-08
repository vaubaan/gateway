-- Migration 0050 — a GitHub account is one repository and a mission holds its branches
-- (intent scope-a-mission-with-my-own-labels, "Label and grant each service at its own
-- level"; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
-- 2026-12-08 "GitHub granted by branch"; risk model §7.4).
--
-- From github 6.0.0 an account's items are the branches of its one repository
-- (`acme/web:main`), found by the next discovery; the repository is no longer an item.
--
-- The defaults (the CHANGELOG of the release lists them):
--
--   repository      the repository rows of a GitHub account that names its repository
--                   go; the next refresh of the account lists its branches.
--   labels          every label of the owner on a GitHub repository moves to the branch
--                   level: one the repository carried (by hand or by its pattern) is given
--                   to every branch, now and later (pattern `*` on the name); any other is
--                   kept, given to nothing, by hand.
--   holdings        a holding that named the repository holds every branch, now and later:
--                   it holds a new label of the account, named after the repository
--                   (`web` for acme/web; `web-all` when the name is taken, then `all-` and
--                   eight random hex digits), pattern `*`. A holding of a label keeps it.
--   not served      a GitHub account that names no repository (connected before
--                   2026-11-16) keeps its rows and its missions; it is no longer served
--                   (github 6.0.0 refuses its calls and its discovery) until its owner
--                   reconnects it naming the repository, then edits its missions.
--
-- Mission versions keep what they recorded; the audit keeps the refs called then.
-- Portable SQL but the JSON functions, `GLOB`, `randomblob` and TEMP tables.

CREATE TEMP TABLE gh_accounts AS
  SELECT id AS account_id,
         json_extract(metadata_json, '$.fields.repository') AS repository,
         created_at
  FROM accounts
  WHERE service = 'github'
    AND json_type(metadata_json, '$.fields.repository') = 'text'
    AND trim(json_extract(metadata_json, '$.fields.repository')) <> '';

CREATE TEMP TABLE gh_repos AS
  SELECT r.id AS resource_id, r.account_id, r.ref, r.display_name
  FROM account_resources r JOIN gh_accounts g ON g.account_id = r.account_id;

-- ── Labels: the branch level ─────────────────────────────────────────────────────────

-- The owner's labels a repository of the account carries now: by hand, or by its pattern
-- (a glob, `*` for any run, case aside: LIKE with `%`, `_` and `\` escaped).
CREATE TEMP TABLE gh_carried AS
  SELECT DISTINCT l.id AS label_id
  FROM account_labels l JOIN gh_repos r ON r.account_id = l.account_id
  WHERE l.kind = 'user' AND l.level = 'repo'
    AND (
      EXISTS (
        SELECT 1 FROM account_label_items i WHERE i.label_id = l.id AND i.resource_id = r.resource_id
      )
      OR (
        l.pattern IS NOT NULL
        AND (CASE l.pattern_on WHEN 'identifier' THEN r.ref ELSE r.display_name END)
          LIKE replace(replace(replace(replace(l.pattern, '\', '\\'), '%', '\%'), '_', '\_'), '*', '%')
          ESCAPE '\'
      )
    );

DELETE FROM account_label_items
WHERE label_id IN (
  SELECT l.id FROM account_labels l JOIN accounts a ON a.id = l.account_id
  WHERE a.service = 'github' AND l.kind = 'user' AND l.level = 'repo'
);

UPDATE account_labels
SET level = 'branch',
    pattern = CASE WHEN id IN (SELECT label_id FROM gh_carried) THEN '*' END,
    pattern_on = CASE WHEN id IN (SELECT label_id FROM gh_carried) THEN 'name' END
WHERE kind = 'user' AND level = 'repo'
  AND account_id IN (SELECT id FROM accounts WHERE service = 'github');

-- ── Holdings that named the repository: every branch, now and later ──────────────────

CREATE TEMP TABLE gh_named AS
  SELECT DISTINCT h.id AS holding_id, h.account_id
  FROM mission_holdings h
    JOIN mission_resources m ON m.holding_id = h.id
    JOIN gh_repos r ON r.resource_id = m.resource_id
  WHERE h.label_id IS NULL;

-- The label's name: the repository's name, lowercased, `.` read as `-`, at most 36
-- characters, led by a letter or a digit.
CREATE TEMP TABLE gh_every AS
  SELECT g.account_id, g.created_at,
         CASE WHEN substr(n.base, 1, 1) GLOB '[a-z0-9]' THEN n.base ELSE 'repo' || n.base END AS base
  FROM gh_accounts g
    JOIN (
      SELECT account_id,
             substr(lower(replace(substr(repository, instr(repository, '/') + 1), '.', '-')), 1, 32) AS base
      FROM gh_accounts
    ) n ON n.account_id = g.account_id
  WHERE g.account_id IN (SELECT account_id FROM gh_named);

INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on, created_at)
  SELECT 'label:' || e.account_id || ':every-branch', e.account_id, 'branch',
         CASE
           WHEN NOT EXISTS (
             SELECT 1 FROM account_labels l WHERE l.account_id = e.account_id AND l.name = e.base
           ) THEN e.base
           WHEN NOT EXISTS (
             SELECT 1 FROM account_labels l
             WHERE l.account_id = e.account_id AND l.name = e.base || '-all'
           ) THEN e.base || '-all'
           ELSE 'all-' || lower(hex(randomblob(4)))
         END,
         'user', '*', 'name', e.created_at
  FROM gh_every e;

UPDATE mission_holdings
SET label_id = 'label:' || account_id || ':every-branch'
WHERE id IN (SELECT holding_id FROM gh_named);

-- ── The repository rows go (their named holdings and label items with them) ─────────

DELETE FROM mission_resources WHERE resource_id IN (SELECT resource_id FROM gh_repos);
DELETE FROM account_label_items WHERE resource_id IN (SELECT resource_id FROM gh_repos);
DELETE FROM account_resources WHERE id IN (SELECT resource_id FROM gh_repos);

DROP TABLE gh_every;
DROP TABLE gh_named;
DROP TABLE gh_carried;
DROP TABLE gh_repos;
DROP TABLE gh_accounts;

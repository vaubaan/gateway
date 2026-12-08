-- Migration 0053 — the permission refusals stored before 0048 name the unqualified risks
-- 0048 wrote (intent scope-a-mission-with-my-own-labels, "Keep my missions working
-- through the change"; risk model §4.4).
--
-- 0048 wrote a qualified risk whose word is no service label qualifying it
-- (`supabase[prod].auth.user-write-one`, `fly[staging].deploy`) as the unqualified risk on
-- the same holding, in missions, counters and request lines, but left the refusals
-- recorded before it: one handed to `request_permission` opened a request on a risk the
-- catalog no longer has, and granting it failed. 0052 did it for Gmail's zones only.
--
-- The defaults (the CHANGELOG of the release lists them):
--
--   which         a refusal, or a permission request, recorded before 0048 ran (its
--                 `schema_migrations.applied_at`): one recorded since names the risks of
--                 its day, a label of today's included.
--   a line        becomes the unqualified risk on the same holding, by 0048's rule: only
--                 Vercel's prod, preview and development and Stripe's test and live keep
--                 qualifying. Gmail's ids stay: 0052 wrote them on the correspondents'
--                 labels, which qualify its permissions since 0051. Two lines that fall
--                 together are one.
--   the refusal   its list of risks follows, sorted, without duplicates.
--   open requests the key that makes two asks the same (`permission_requests.risk_set`)
--                 is read again off the request's lines, which 0048 rewrote, so a
--                 migrated refusal joins the request already open.
--
-- Portable SQL but the JSON functions and TEMP tables.

CREATE TEMP TABLE qr_since AS
  SELECT applied_at AS at FROM schema_migrations WHERE version = 48;

CREATE TEMP TABLE qr_refusals AS
  SELECT id AS refusal_id FROM permission_refusals
  WHERE created_at < (SELECT at FROM qr_since);

CREATE TEMP TABLE qr_requests AS
  SELECT p.request_id FROM permission_requests p JOIN requests r ON r.id = p.request_id
  WHERE r.created_at < (SELECT at FROM qr_since);

-- 0048's words that keep qualifying (`service_words` where `qualifies = 1`).
CREATE TEMP TABLE qr_words (service TEXT NOT NULL, name TEXT NOT NULL);
INSERT INTO qr_words (service, name) VALUES
  ('vercel', 'prod'), ('vercel', 'preview'), ('vercel', 'development'),
  ('stripe', 'test'), ('stripe', 'live');

-- 0048's `risk_rewrites`, over the ids these rows name.
CREATE TEMP TABLE qr_rewrites AS
  WITH ids (risk_id) AS (
    SELECT l.risk_id FROM permission_refusal_lines l
      WHERE l.refusal_id IN (SELECT refusal_id FROM qr_refusals)
    UNION SELECT j.value FROM permission_refusals f, json_each(f.risk_ids_json) j
      WHERE f.id IN (SELECT refusal_id FROM qr_refusals)
    UNION SELECT CASE WHEN json_type(s.value) = 'array' THEN json_extract(s.value, '$[1]')
                      ELSE s.value END
      FROM permission_requests p, json_each(p.risk_set) s
      WHERE p.request_id IN (SELECT request_id FROM qr_requests)
  ),
  parts AS (
    SELECT risk_id, instr(risk_id, '[') AS b, instr(risk_id, ']') AS k
    FROM ids WHERE instr(risk_id, '[') > 0 AND instr(risk_id, ']') > instr(risk_id, '[')
  )
  SELECT risk_id AS old_id, substr(risk_id, 1, b - 1) || substr(risk_id, k + 1) AS new_id
  FROM parts p
  WHERE substr(p.risk_id, 1, p.b - 1) <> 'gmail'
    AND NOT EXISTS (
      SELECT 1 FROM qr_words w
      WHERE w.service = substr(p.risk_id, 1, p.b - 1)
        AND w.name = substr(p.risk_id, p.b + 1, p.k - p.b - 1)
    );

-- ── The lines and the risks of a refusal ─────────────────────────────────────────────

CREATE TEMP TABLE qr_lines AS
  SELECT l.refusal_id, l.holding_id, l.risk_id AS old_id, w.new_id
  FROM permission_refusal_lines l JOIN qr_rewrites w ON w.old_id = l.risk_id
  WHERE l.refusal_id IN (SELECT refusal_id FROM qr_refusals);

DELETE FROM permission_refusal_lines
WHERE EXISTS (
  SELECT 1 FROM qr_lines g
  WHERE g.refusal_id = permission_refusal_lines.refusal_id
    AND g.holding_id = permission_refusal_lines.holding_id
    AND g.old_id = permission_refusal_lines.risk_id
);

INSERT OR IGNORE INTO permission_refusal_lines (refusal_id, holding_id, risk_id)
  SELECT refusal_id, holding_id, new_id FROM qr_lines;

UPDATE permission_refusals
SET risk_ids_json = (
  SELECT json_group_array(risk_id) FROM (
    SELECT DISTINCT COALESCE(w.new_id, j.value) AS risk_id
    FROM json_each(permission_refusals.risk_ids_json) j
      LEFT JOIN qr_rewrites w ON w.old_id = j.value
    ORDER BY 1
  )
)
WHERE id IN (SELECT refusal_id FROM qr_refusals)
  AND EXISTS (
    SELECT 1 FROM json_each(permission_refusals.risk_ids_json) j
    WHERE j.value IN (SELECT old_id FROM qr_rewrites)
  );

-- ── The key of an open permission request, off its lines ────────────────────────────

UPDATE permission_requests
SET risk_set = (
  SELECT json_group_array(json_array(holding_id, risk_id)) FROM (
    SELECT holding_id, risk_id FROM request_lines
    WHERE request_id = permission_requests.request_id
    ORDER BY holding_id, risk_id
  )
)
WHERE request_id IN (SELECT request_id FROM qr_requests)
  AND EXISTS (SELECT 1 FROM request_lines l WHERE l.request_id = permission_requests.request_id)
  AND EXISTS (
    SELECT 1 FROM qr_rewrites w
    WHERE instr(permission_requests.risk_set, '"' || w.old_id || '"') > 0
  );

DROP TABLE qr_lines;
DROP TABLE qr_rewrites;
DROP TABLE qr_words;
DROP TABLE qr_requests;
DROP TABLE qr_refusals;
DROP TABLE qr_since;

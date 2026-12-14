-- Migration 0061 — one more label (spec §3.3 bis): a call refused `resource-not-in-mission`
-- because its resource is in a label of the account the mission did not pick carries a
-- reference; the agent asks with it, and a validator of the account adds that label to the
-- mission, or not.
--
--   permission_refusals.label_id   the label the cited resource is in, when the refusal is
--                                  about a label: no risk and no line then.
--   requests.label_id              the label a request asks for. The row keeps the kind
--                                  `permission` (its CHECK is not rebuilt): the store reads a
--                                  row with a label as a request of kind `label`.
--
-- No foreign key: a label deleted while a request waits leaves the request answerable by a
-- refusal only (the yes checks the label is still there).

ALTER TABLE permission_refusals ADD COLUMN label_id TEXT;

ALTER TABLE requests ADD COLUMN label_id TEXT;

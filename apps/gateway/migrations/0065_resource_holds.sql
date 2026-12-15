-- Migration 0065 — what becomes of a resource a rule matches later (risk model §4.7 "Future
-- resources"; intent "Choose what becomes of a resource a rule will match later"): a rule's
-- `never` or `approval` holds a resource out of the label it would land in, decided once, when
-- the resource is first recorded (discovery or a mission's creating call), never when a page
-- loads. A held resource is in "no label", its calls refused naming the rule.
--
--   resource_holds   one row per held resource:
--     label_id        the label the catching rule would put it in; deleting that label
--                     deletes the hold, and the rules as they are place the resource again.
--     rule_sentence   the catching rule as it read when the hold was written: rules are
--                     rewritten on every save, so a hold never points at a rule id.
--     state           `never`: the rule keeps later resources out; `asked`: a validator of
--                     the account is asked to put it in the label (the hold is the request);
--                     `refused`: a validator said no, kept so that no discovery asks again.
--                     A yes deletes the row.
--
-- Nothing is backfilled: every rule written before (by hand, a preset or the labels
-- migration) is `auto`, so no existing resource is held.

CREATE TABLE resource_holds (
  resource_id         TEXT NOT NULL PRIMARY KEY REFERENCES account_resources (id) ON DELETE CASCADE,
  account_id          TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  label_id            TEXT NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  rule_sentence       TEXT NOT NULL,
  state               TEXT NOT NULL CHECK (state IN ('never', 'asked', 'refused')),
  created_at          TEXT NOT NULL,
  decided_at          TEXT,
  decided_by_user_id  TEXT REFERENCES users (id),
  CHECK ((state = 'refused') = (decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL))
) STRICT; -- sqlite: STRICT

CREATE INDEX resource_holds_account ON resource_holds (account_id, state);

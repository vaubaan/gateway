-- Migration 0066 — the old "Never in the same mission" rules go (Lot 8 step 7, operator
-- decision (b) of 2026-12-14). `account_rules` and `account_rule_labels` (0048) have had no
-- reader since the label model's ordered rules (0057) and no writer since the old editor left:
-- nothing enforced them at issuance nor at a call, and the labels migration command
-- (`migrate-labels`) never reads them.
--
-- The old holdings (`mission_holdings`, `mission_policy`, `mission_resources`,
-- `mission_trust_marks`) stay in this release: `migrate-labels` reads them on each gateway
-- after the upgrade. A later migration drops them once every gateway has run it.

DROP TABLE account_rule_labels;
DROP TABLE account_rules;

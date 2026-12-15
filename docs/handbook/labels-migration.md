---
title: Labels migration — moving a gateway's store to the labels model, by hand
tracks:
  - apps/gateway/src/server/migrate-labels/
  - apps/gateway/migrations/0057_labels_carry_rights.sql
  - apps/gateway/migrations/0066_drop_account_rules.sql
  - apps/gateway/src/lib/labels/sorting.ts
  - apps/gateway/src/lib/labels/catch-all-name.ts
last_reviewed: 2026-12-14
---

# Labels migration — handbook

The move from holdings and per-mission policy to ordered rules, labels carrying their rights and
missions picking labels (ADR
[each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md);
intent
[decide-once-what-an-agent-may-risk-on-my-account](../intents/decide-once-what-an-agent-may-risk-on-my-account.md),
"Read what the move to labels left open"). The command ships in the release that ships the model and is
run by hand on each gateway after the upgrade; it goes, with the old tables, in the release after
(see the last invariant).

## Start here

- [`cli.ts`](../../apps/gateway/src/server/migrate-labels/cli.ts) — the command, shipped as
  `/app/apps/gateway/migrate-labels.mjs` (`scripts/build-commands.mjs`).
- [`plan.ts`](../../apps/gateway/src/server/migrate-labels/plan.ts) — the optimistic choices and
  the check, pure.
- [`store-io.ts`](../../apps/gateway/src/server/migrate-labels/store-io.ts) — what it reads and
  replaces.
- [`pull-requests.ts`](../../apps/gateway/src/server/migrate-labels/pull-requests.ts) — the pull
  requests a mission opens today, and the bases kept for them.
- [`fields.ts`](../../apps/gateway/src/server/migrate-labels/fields.ts) — the field each
  plugin's discovery label becomes a rule on, and what the gateway can read of a resource.
- [`sorting.ts`](../../apps/gateway/src/lib/labels/sorting.ts) — the first rule that matches
  places a resource; the engine will read the same function.

## Procedure, per gateway

1. **Before deploying**, on a copy of the gateway's store: start the release image on the copy
   (a scratch instance; its start runs the migrations up to 0066), then dry-run against it:
   `node apps/gateway/migrate-labels.mjs --dry-run --db <copy>`. Read the report: the check
   line, then **LEFT OPEN** (the hand-tightening list), then the rules, labels and rights of each
   account and the labels each mission picks. Exit 1 with **STOPPED** lists the lines that would
   work less well than today: nothing can be written until the planner is fixed.
2. Deploy the release. From its start the engine reads the labels model, empty until the run:
   **every mission's call on an account is refused** (nothing runs, nothing is written) until
   step 3. Keep the two steps back to back.
3. Right after the start, inside the instance's container:
   `vaubaan-entrypoint node /app/apps/gateway/migrate-labels.mjs` copies the store beside itself
   (`pre-labels-<UTC time>.sqlite`), then replaces the rows of the labels model in one
   transaction and records the run in `label_migration_runs`. Safe while the gateway runs. Its
   report should match step 1's; one call per mission key then answers (the release-day runbook).

## Invariants

- **Optimistic, proven line by line.** For every active mission, every resource each holding
  reaches today (`reachedResourcesByHolding`, the door's own rule) and every line of that
  holding: the resource lands in a label the mission picks whose rights allow the action at least
  as freely (gate, quota, period, rate, window); every line, for a call naming no resource, in
  `*account`. One failure and nothing is written.
- **The check reads fields as the gateway will** (`gatewayFields`): name, identifier, `level`
  (`account_resources.level`, from migration 0063) and the one field the table below declares
  for the service; any other field reads nothing, a rule on it matches nothing. Never the values
  the plan believes it gave: until 2026-12-14 the check read those, so a Depot-like discovery
  label became a rule on its level's name (`space staging`), passed the check, and put the
  resource in no label at the gateway (`resource-not-in-mission`). Test
  `tests/integration/store/migrate-labels-discovery-fields.test.ts`, through the real door.
- **Fields of discovery labels** (`DISCOVERY_FIELDS`, audit 2026-12-14 of every plugin of this
  repository and its history since SDK 3.0, and of the catalog, whose entries all build from
  this repository):

  | Service  | Discovery labels (level) | Rule field | Default (no label) |
  | -------- | ------------------------ | ---------- | ------------------ |
  | supabase | `preview` (`project`)    | `type`     | `main`             |
  | stripe   | `test`, `live` (`mode`)  | `mode`     | none               |

  A discovery label of any other service, or at another level, becomes one OR rule listing by
  `identifier` the resources it held at migration time (none: no rule), and a LEFT OPEN line of
  the account: "lists its resources by identifier …: new ones will not follow the label".
  Vercel's environments are read on the path: qualifiers, never rules.

- **Order of the rules**: items given by hand first (one rule per label), then each owner's
  label's pattern in the order the labels were made (`a, b` one OR; `!c` joins each kept glob
  by AND NOT), then the labels a plugin's discovery gives on the plugin's field (Supabase
  `type`, Stripe `mode`; any other plugin: by identifier, see above), then a last rule to
  `unlabelled`: `name *` when a mission held the
  unlabelled items or a label read on the path, else the identifiers missions named that no rule
  places. On an account of one resource (Gmail, vaubaan: a fixed list, as plugins declare
  `paths.singleResource` only from SDK 3.6.0), that label is named after the resource
  (`ada@acme.com` → `ada-acme-com`) when the name is free. Every rule takes `auto` for resources found later.
  Elsewhere `unlabelled` stays: the rules page offers, for a label of the names in
  `CATCH_ALL_LABEL_NAMES` (`lib/labels/catch-all-name.ts`, kept in step with the command's
  `CATCH_ALL_NAMES`) that holds rights, a name made from what it holds (its single resource,
  else the account, else `all-<resources>`); only an owner's save renames it, as any rename
  (`suggested_name` of the sorting view; opening the page writes nothing).
- **What the next discovery turns resources into** (Lot 7, `withLaterForms`, supervisor
  2026-12-14): Railway lists environments, not projects, so each condition naming a project
  also names its environments, joined by OR (`identifier P` → also `P:*`, name `p` → also
  `p/*`; an AND rule gets a sibling of the same label right after it). On Outlook, the label the
  mailbox lands in also catches `level calendar`. The later forms match no resource the store
  holds today, so the line-by-line check is unchanged; test
  `tests/integration/store/migrate-labels-later-forms.test.ts`, discovery before and after.
- **Not sorted**: labels read on the call's path (Vercel's environments) and Gmail's
  correspondents stay qualifiers inside the rights (`vercel[prod].deploy`,
  `gmail[partners].send-to`); their rows in `account_labels` stay.
- **Rights**: per label and action, per mission the sum of its holdings' quotas and rates landing
  there, then the largest across missions, the shortest period and window, auto when one was. A
  one-off mission's quota restarts daily. Counters start at zero.
- **Raised rights are said**: every right a mission had on a label it picks that the label now
  grants more freely, whatever raised it (another mission's lines, a pull request's widening),
  is a LEFT OPEN line of that mission:
  `on "prod": github.create-pr now automatic (was ask first), now 50 per day (was 5)`; a right
  it did not have is the "may now" line.
- **Pull requests** (Lot 8, supervisor 2026-12-14): since SDK 4.0 opening one is decided on the
  base's label as well as the head's (`alsoNamedBy`, ADR
  [a-plugin-declares-levels-labels-and-rule-names-on-its-paths](../decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md),
  amendment 2026-12-14). A mission with a `github.create-pr` line on a holding (either gate)
  keeps opening pull requests from every branch that holding reaches into the repository's
  default branch (discovery's `default` metadata, read from `account_resources.metadata_json`)
  and every branch the mission reaches, not into any branch: that would hand it every label of
  the repository. Per base label, only the missing lever is pulled: the pick (the mission gains
  what the label grants, on all it holds) when it does not pick it, the right (`create-pr` as
  its lines had it, for every mission picking the label) when the label does not allow it as
  freely. A base no rule places joins the last rule's strays. Each is a LEFT OPEN line of the
  mission ("picks "prod" too, the label of main, so it keeps opening pull requests into main…",
  or ""docs" now allows github.create-pr…"); under MISSIONS, "now needs a label" names the bases
  kept, a pull request into any other branch needing its label. The check replays every such
  pull request on both branches. GitHub-specific, fixed in the command (no plugin is loaded);
  test `tests/integration/store/migrate-labels-pull-requests.test.ts`.
- **Picks**: the labels where what a mission reaches lands, the label it held now and later,
  every label placed before it whose rule may catch a resource it would get later
  (`globsMayMeet`, yes when unsure), `*account` when it had a line on the account.
- **Ids** derive from the account and the label's name (`lbl:<account>:<name>`,
  `rule:<account>:<position>`): a second run gives the same rows, and counters keyed by label
  survive it. Validators an owner set and counters are never touched.

## Traps

- The command opens the store read-only for the plan, then for writing; it refuses root (the
  copy would belong to root), a store before migration 0057, a store in memory.
- Reversibility in the report comes from the `risk-catalog.yaml` of the plugins installed beside
  the store; a plugin of the image alone (`vaubaan`, `ssh`) has none read, and its actions are
  listed without it.
- Expired and revoked missions are not moved: they are named in the report.
- The old tables go in two releases (operator decision (b), 2026-12-14). Migration 0066 drops
  only `account_rules` and `account_rule_labels`, which the command never reads.
  `mission_holdings`, `mission_policy`, `mission_resources` and `mission_trust_marks` stay in the
  schema, read and written by nothing but this command (and the holding helpers of
  `store/mission-reach.ts` it calls), until every gateway has run it; a later migration drops
  them, with the command. Never drop them in the release that ships it: the start's migrations
  run before the command, and a `DROP` there would leave it nothing to read.

---
title: Labels migration — moving a gateway's store to the labels model, by hand
tracks:
  - apps/gateway/src/server/migrate-labels/
  - apps/gateway/src/server/compose/labels-at-start.ts
  - apps/gateway/src/server/compose/unsorted-at-start.ts
  - apps/gateway/migrations/0057_labels_carry_rights.sql
  - apps/gateway/migrations/0066_drop_account_rules.sql
  - apps/gateway/migrations/0067_resource_tree_root.sql
  - apps/gateway/migrations/0073_unsorted_and_typed_labels.sql
  - apps/gateway/migrations/0074_rules_into_unsorted.sql
  - apps/gateway/src/server/resource-tree/
  - apps/gateway/src/server/store/repositories/resource-tree.ts
  - apps/gateway/src/server/accounts/input.ts
  - apps/gateway/src/lib/labels/sorting.ts
  - apps/gateway/src/lib/labels/catch-all-name.ts
  - apps/gateway/src/server/accounts/label-placement.ts
last_reviewed: 2026-12-21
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
  `/app/apps/gateway/migrate-labels.mjs` (`scripts/build-commands.mjs`); `runLabelsMigration`
  is its run, shared with the start.
- [`labels-at-start.ts`](../../apps/gateway/src/server/compose/labels-at-start.ts) — the same
  run inside the server's start, with `VAUBAAN_MIGRATE_LABELS=run`, once.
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

**The window.** From the first request the release serves until the run commits, the engine
reads an empty labels model: every mission's call on an account is refused (nothing runs,
nothing is written). The procedure makes it zero: the run happens inside the release's own
start, after the schema migrations and before the server serves.

1. **Before deploying, offline**, on a backup of the gateway's store (`backup.mjs`): run the
   release image's command against it, `node /app/apps/gateway/migrate-labels.mjs --dry-run
--db <copy>`, in a one-off container that mounts the copy (never as root: exit 77). An
   alpha.47 store is at 0057, the command's minimum: no migration needed, and the report is the
   one the release would print (the later migrations add nothing it reads differently; checked
   on the upgrade fixture, the same but for the timestamp). Read it: the check line, then
   **LEFT OPEN** (the hand-tightening list), then the rules, labels and rights of each account
   and the labels each mission picks. Exit 1 with **STOPPED** lists the lines that would work
   less well than today: no deploy until the planner is fixed. The operator gives the go on
   this report.
2. **On the go**: a fresh backup, then deploy the release with `VAUBAAN_MIGRATE_LABELS=run`
   (`store.migrate_labels`). Its start copies the store (`pre-migration/…`), runs the schema
   migrations, then the command's own run ([`labels-at-start.ts`](../../apps/gateway/src/server/compose/labels-at-start.ts)):
   the same check on the live store, the same copy beside it (`pre-labels-<UTC time>.sqlite`),
   the rows of the labels model replaced in one transaction, the run recorded in
   `label_migration_runs`; only then does the server serve. The report goes to the start log
   (`labels migration run at start`) and to `labels-migration-<UTC time>.txt` beside the store;
   it should match step 1's. If the check STOPS (the store changed since step 1), nothing is
   written, the start fails (the log names why, the report file lists it) and the server never
   serves: roll back (restore the backup, previous image).
3. **Read the start log, then remove the variable.** Left set, it does nothing: a start finding a
   run recorded logs `labels migration already recorded` and serves. One call per mission key
   then answers (the release-day runbook).

Only the server's start reads the variable (`startInstance` sets the hook `buildRoot` runs once
the store is open): `backup.mjs`, `reseal.mjs`, `restore.mjs` and `migrate-labels.mjs`, which
inherit it in the container, never run the migration. Without the variable, the command run by
hand inside the container right after the start does the same, with the window above for the
time it takes (the exec plus one transaction).

## After the move: the resource tree's start steps

A store from before alpha.48 goes through alpha.50 first, with the move above run by hand, then
to the release that brings the resource tree, the path dalae and fiabilis took. The release
would also take a store straight from alpha.47 (the move, then the steps, at one start: tested),
but no gateway is upgraded that way.

Since the release that brings the resource tree (ADR [a-plugin-declares-its-resource-tree-from-root](../decisions/a-plugin-declares-its-resource-tree-from-root.md)), every start
runs, in this order, after the schema migrations and the move above when it runs:

1. **Schema** (migration 0067): the built-in label `account` is renamed `root` (`*root`), same ids,
   same rights and picks; `labels.level` is added. Trap: its stored `builtin` stays `'account'`,
   which the store reads as root. Changing the CHECK means rebuilding `labels`, which every label
   table references with `ON DELETE CASCADE`, inside the migration transaction where foreign keys
   cannot be turned off. The rebuild waits for 6.0, which drops "open" from the CHECK.
2. **The move**, only when `store.migrate_labels` is set and no run is recorded (above).
3. **Fold "open" into root**: per account, each right of "open" lands on root, the wider of the
   two where both exist (gate `auto` if either is, the higher quota over the shorter period, the
   higher rate over the shorter window: never narrower in any window). A mission holding "open"
   with rights and not root picks root, as an edit with its version; requests and refusals naming
   "open" name root; its counters are dropped (a quota restarted widens, never narrows); "open" and
   the unticks are deleted.
4. **Carry rights to the level of their permission**, once per service and permission (table
   `resource_tree_carries`, so a later start never undoes what an owner changed since):
   - a permission declaring `carries_rights_of: <old id>` gets, on every label at its level holding
     the old id and not it, the same right;
   - a permission at root now that an owner's label held: root gets the widest of those rights,
     and every mission picking such a label picks root. Never on an account of one resource
     (`singleResource`), whose calls naming nothing reach that resource's labels;
   - GitHub's branch protection, now on the branch label: root's right is copied to every branch
     label holding a right to write on branches.
     An account whose plugin is not loaded at this start waits for a start that loads it.
     Trap: a service with an account holding no label yet (the move not run: the command is run
     by hand after the start) records none of its rules, so they run at the first start after
     the move; restart the gateway once the command has run, or its old rights miss their new
     level (a clone refused for `github.read-repository`) until the next start.

Steps 3 and 4 match nothing once done: a second start changes nothing. Each writes one audit
entry per account (`account-sorting-changed`, by the start) and a report, in the start log and in
`resource-tree-<UTC time>.txt` beside the store: every right copied or widened with the missions
already picking its label (WIDENED THROUGH A LABEL THEY PICK), every mission that now picks root
with what root adds (WIDENED MISSIONS). Read it after the deploy; a widening there is the owners' to
tighten on the account page.

### One resource type per label

On an account whose plugin grants two levels (Brevo, Resend, GitHub organisation, Outlook), a
label holds one resource type and a rule catches only resources of its label's type (intent
"Keep each label to one resource type"); on a plugin granting one, every resource is of that type
and the rules do not read it (`labelLevelsOf`). Since migration 0073 every label stores its type
(`labels.level NOT NULL`): root holds `root`, an owner's label one level of the grant, and a save
without one is refused. The type of the labels saved before it was written by the start of
v2.0.0-alpha.52 (R1): it typed each label from what its rules could catch, split in two, with a
twin `<name> (<word of the other type>)` holding a copy of its rules, rights, pickers and what
each mission had used through it, a label whose rules caught both, and wrote root's type
and the one level of a one-level plugin. That step left with that release; 0073 stops while a
label has no type or an "open" row remains, naming the release to start once first — see
[gateway-release-and-migration](gateway-release-and-migration.md). `migrate-labels` refuses a
store past 0073 (exit 65) for the same reason: the move runs on R1.
Resources the same: on a plugin granting one level, a resource stores that level when the plugin
lists it with none (`usableResourcesOf`, for discovery and a creating call's answer), the level its
rules read it at (`levelOfResource`); R1's start wrote it on every resource stored without one, so
0073 knows each account's types from the store alone.
Trap: a resource discovery has not given a type yet (listed before migration 0063 and not
listed since) is caught by no typed rule, so it sits in "no label" until the account's next
discovery; refresh such an account after the deploy.

### Unsorted, the label of what no rule places

Every resource type of an account has a built-in label, Unsorted (risk model §4.7): a resource no
rule places is in the Unsorted label of its type
(`resourcesByLabel`), which carries no rights. A stale resource keeps its label; one of the
instance's own hosting is in no label at all, not even Unsorted. `sortingOf` reads the Unsorted rows apart
(`AccountSorting.unsorted`, one per type) and keeps them out of `labels`: every reader that offers
or picks labels for a mission reads `labels` only, so Unsorted is never offered and a call on a
resource in it is refused `label-not-in-mission` like any resource the mission does not reach, with a "reach this resource" request (`resource-unsorted` until P852). The rows are stored with `labels.builtin = 'unsorted'` and their type in `labels.level`, written
by migration 0073: it rebuilds `labels`, lifts the trap of migration 0067 (root stored as
`'account'`), and stops while a label has no type or an "open" row remains. 0073 makes one per type
the store knows; every start then makes the missing ones for each type the account's plugin grants
(`unsorted-at-start.ts`: a type no label or resource held yet, a type a new plugin version adds),
and connecting an account does it for the new one (`connect.ts`). An account whose plugin no start has
loaded keeps what 0073 made.

A rule may send what it matches to Unsorted, keeping it out of the later rules (risk model §4.7).
Since migration 0074 such a rule is stored pointing at the Unsorted row of its type
(`label_rules.label_id` is required); `label_rules` has no type column, the type is its label's.
`sortingOf` hands it back as `labelId: null` with `level`, the Unsorted's type, so placement and
the screens read it as before. A write names that type on an account with two (the editor offers
one "Unsorted (lists)" choice per type; without it the draft is refused), and the store makes the
Unsorted row of a type it does not have yet. 0074 points a rule "into no label" at the first type's
Unsorted and puts a copy, conditions included, right below it for each other type. Trap: it cannot
tell the type of an account that has no label and no resource with a type, so it stops by its
guard `rule_in_no_label_on_an_account_with_no_resource_and_no_label` rather than drop the rule (a
dropped exclusion widens a mission once resources come): model-check on R1 counts them, 0 before
the deploy (handbook gateway-release-and-migration).

### Dry run before the deploy

Nothing in prod may break, so steps 3 and 4 are read on a copy before the release is deployed:

```sh
cp /data/store.sqlite /data/store-copy.sqlite          # or a volume snapshot
vaubaan-entrypoint node apps/gateway/resource-tree.mjs --db /data/store-copy.sqlite
```

Run it from the **new** image (a one-off machine on a copy of the volume): it carries the plugin
trees of the release that moved to SDK 6 (`release-trees.json`, frozen from SDK 5.x: nothing
regenerates it),
the versions a start installs in place of the outgrown ones. It copies the given file into a
private temporary folder and never opens it for writing; on that copy it runs the schema
migrations, the labels move if the store never ran it, then plans steps 3 and 4. The report
(standard output and `resource-tree-dry-run-<UTC time>.txt` beside the given file) opens with
WIDENED MISSIONS and WIDENED THROUGH A LABEL THEY PICK, then lists, per account, the fold, each right COPIED or WIDENED with where it
came from (one reason per source), and each mission that now picks root with what root adds
that decides at root. A permission reads as its catalog label, the id in brackets (the names
come from `release-trees.json`). A service whose plugin is
private or pinned is listed as waiting: its step 4 runs at the start that loads it.

Why a command and not a variable in the alpha.48 style (`VAUBAAN_MIGRATE_LABELS`): the release
stops reading "open" as soon as it serves, so a deploy that left the fold for later would narrow
every mission holding "open" until then. The real apply therefore runs at every start, and the
reading happens before, on a copy.

What the releases after this one will move (old tables, accounts without a user, labels without a
type, approval holders, expiring missions) is counted by another read-only command on the same
copy: [model-check](model-check.md).

## Invariants

- **Optimistic, proven line by line.** For every active mission, every resource each holding
  reaches today (`reachedResourcesByHolding`, the door's own rule) and every line of that
  holding: the resource lands in a label the mission picks whose rights allow the action at least
  as freely (gate, quota, period, rate, window); every line, for a call naming no resource, in
  `*root`. One failure and nothing is written.
- **The check reads fields as the gateway will** (`gatewayFields`): name, identifier, `level`
  (`account_resources.level`, from migration 0063) and the one field the table below declares
  for the service; any other field reads nothing, a rule on it matches nothing. Never the values
  the plan believes it gave: until 2026-12-14 the check read those, so a Depot-like discovery
  label became a rule on its level's name (`space staging`), passed the check, and put the
  resource in no label at the gateway (refused then; now a fail-closed rejection). Test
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
  Elsewhere `unlabelled` stays: the account page offers, for a label of the names in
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
  (`globsMayMeet`, yes when unsure), `*root` when it had a line on the account. It writes no "open" label: what
  "open" would have held lands on root, so its check runs on the model the release reads.
- **Ids** derive from the account and the label's name (`lbl:<account>:<name>`,
  `rule:<account>:<position>`): a second run gives the same rows, and counters keyed by label
  survive it. Bells and counters are never touched.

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

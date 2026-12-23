---
title: Code quality
tracks:
  - eslint.config.js
  - tsconfig.base.json
  - apps/gateway/tests/unit/structural/
  - vitest.config.ts
last_reviewed: 2026-12-03
---

# Code quality

What a change must hold before it reaches `main`. The tools enforce most of it; the project rules
cover what they cannot see yet, each one checkable by reading the diff. Nobody reviews the pull
request: the agent that writes the change checks these rules itself, then merges; CI runs for
releases only ([coding workflow](../workflow/coding-workflow.md)).

## Mechanical checks

Before a commit, the checks of what the commit changes: `npm run check:changed` (the working tree
and the index against `HEAD`, on the touched workspaces and files) and `npx @vaubaan/harness lint`.
A full check runs once, before a release (`npm run check:changed -- --base <ref>` or `npm run ci`),
then the release's CI (`.github/workflows/ci.yml`) runs them all.

- **TypeScript** — `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch`, `useUnknownInCatchVariables`.
- **ESLint** — `eslint.config.js`, `recommendedTypeChecked` plus `no-floating-promises`,
  `no-misused-promises`, `consistent-type-imports`, `no-unused-vars` (`_` prefix to ignore) and
  `no-console` (only `warn` and `error`). `npm run lint` runs with `--max-warnings=0`: a warning
  fails like an error. Repo-specific rules, each also a structural invariant proven by
  `structural/lint-rules.test.ts` (the configured rule fires on a planted offence):
  - a file under `plugins/` imports `@vaubaan/plugin-sdk` and nothing else of the gateway, by
    package or by path (ADR [plugin-contract-and-credential-spec](../decisions/plugin-contract-and-credential-spec.md));
  - the host never tests an SDK error with `instanceof`, only with its guard (`isUpstreamAuthError`…):
    a pinned plugin carries its own copy of the SDK (ADR
    [plugins-bundled-or-pinned-by-the-operator](../decisions/plugins-bundled-or-pinned-by-the-operator.md));
  - the barrels of `shared`, `gateway-core`, `policy-engine` and `telemetry` name their exports,
    no `export *` (`no-restricted-syntax`, invariant `named-package-barrels`);
  - `vi.mock` / `vi.doMock` only in the isolated project of `vitest.config.ts`,
    `apps/*/tests/unit/app/**` (`no-restricted-properties`, invariant `module-mocks-isolated`);
  - the pure rules of `src/lib/{authority,missions,services}` import no value from
    `src/server` (`@typescript-eslint/no-restricted-imports` with `allowTypeImports`, invariant
    `client-imports-no-server-value`).
- **Prettier** — `.prettierrc` (100 columns, single quotes, trailing commas); `npm run format:check`.
- **Semgrep** — `.semgrep/vaubaan.yml` through `scripts/sast.sh`: no `process.env` in plugins, no
  dynamic code, `child_process` only in allowed modules, encryption only in the crypto module, no
  weak hash, no secret-bearing value logged, no TLS verification off, no plugin `fetch` without a
  redirect policy. The encryption rule covers the gateway's own encryption of stored data; a
  plugin sealing a value with its service's public key (the GitHub plugin's `secrets-seal.ts`
  and the GitHub Organization plugin's `seal.ts`, libsodium's sealed box for an Actions secret)
  is the service's protocol, not that.
- **Supply chain** — `scripts/audit-gate.mjs` (npm audit against the reviewed allowlist),
  `scripts/lockfile-gate.mjs` (every entry from the npm registry with a sha512 integrity),
  actionlint on the workflows, shellcheck on every `*.sh` and git hook.
- **Secrets** — gitleaks over the whole history (`scripts/secret-scan.sh`, exceptions in
  `.gitleaks.toml`), on every branch push (`.github/workflows/ci.yml`).
- **Docs** — `npx vaubaan-harness lint`: schema, links, `tracks`, generated files fresh.
- **Structural tests** — `apps/gateway/tests/unit/structural/`, indexed by `manifest.ts` and
  `index.test.ts` (every invariant keeps a live proof). The ones that guard code shape:
  - `client-imports` — a `'use client'` file never pulls a server module (ESLint selects by path,
    not by directive, so this half stays a test);
  - `keyed-lookups` — tokens, shares and held arguments are read only with their parent (no IDOR);
  - `no-arguments-in-logs` — no logger call carries call arguments in clear (wider than the
    Semgrep rule: `.child`, a `logger.warn.bind(…)` alias, carriers handed whole, a refusal reason);
  - `no-hardcoded-config` — no literal URL, secret or project reference in server code;
  - `persisted-enumerations` — persisted mission policies are closed lists, never wildcards;
  - `one-word-per-thing`, `no-french-vocabulary` — the words of
    ADR [one-word-per-thing-account-service-plugin](../decisions/one-word-per-thing-account-service-plugin.md);
  - `plugin-transport`, `plugin-names-declared-once`, `plugin-identifier-tests`,
    `plugin-versions` — a plugin reads answers through the SDK transport, names its tools once,
    tests hostile identifiers, and declares one version;
  - `layout-classes` — the class strings of the console follow rules 8 to 10.
- **Layout with long data** — `apps/gateway/tests/e2e/layout-long-data.spec.ts` opens the console's
  pages at 1440, 1024 and 390 px with names as long as real ones and fails on any element whose
  content runs over its box ([e2e plan](../tests/e2e-tests.md)). It runs in the CI `e2e` job.

## Project rules

1. **A source file stays at or under 800 lines; a file already over it only shrinks.**
   30 files were over 800 on 2026-11-28 (`lib/vocabulary.ts` 2158, `missions/mission-service.ts`
   1771); the live list is the baseline of
   `apps/gateway/tests/unit/structural/file-size-budget.test.ts`, which enforces the rule and may
   only lose entries or lines. Check: `wc -l` on every touched file.
2. **A service class exposes at most 30 public methods; past that, it splits by use case.**
   `missions/mission-service.ts` was split on 2026-11-20, regrew to ≈59 methods, and was split
   again on 2026-11-28: 29 public methods that delegate to use-case modules over a shared
   `mission-lookups.ts`; `accounts/service.ts` held ≈70 methods until its use cases left for
   modules of their own the same day. Check: a diff that adds a public method to a class over the
   budget moves at least as many out to a use-case module.
3. **A `catch` without binding rethrows, logs, or carries a `// expected: <why>` comment.**
   On 2026-11-28, 95 catches ignored their error in `apps/gateway/src` outside four folders:
   81 now say why (`// expected: …`, 16 of them an older comment reworded), 3 lost a real failure
   and now log it (telemetry ×2, the pinned catalog of a plugin activation), 11 already rethrew,
   logged or said why. The same day the four folders (`server/accounts`, `auth`, `execution`,
   `git`) came under the rule: of their 29 such catches, 21 now say why (2 an older comment
   reworded), 3 gave way to `URL.parse` (no catch left), 2 lost a real failure and now log it (a
   password refused on the recovery page, an unreadable last-recovery record), 3 already rethrew,
   logged or said why. Four sites say no logger is in reach (stored sign-in settings, issuer and
   state, the stored admin rule): a corrupt row there stays unseen. Check: `apps/gateway/tests/unit/structural/no-silent-catch.test.ts`,
   which enforces it on all of `apps/gateway/src`, without exception.
4. **No backward-compatible code: no redirect, alias, tolerated old key or "legacy" branch.**
   Only the team runs the gateway (owner decision 2026-11-26); a throwaway script migrates existing
   data instead, and is not kept. Check: grep the diff for `legacy`, `old`, `before migration`,
   `fallback to`. Protocol paths stay (see Accepted deviations).
5. **A schema change is a new numbered migration; an applied migration is never edited.**
   Migrations are forward-only and checksummed (`apps/gateway/migrations/0001…0044`), tables are
   `STRICT`, and a closed-set column is read through `parseEnum` ([store handbook](../handbook/store.md),
   ADR [embedded-store-sqlite-and-migrations](../decisions/embedded-store-sqlite-and-migrations.md)).
   Check: the diff adds a file under `migrations/`, never modifies one; a new enum column has its
   `parseEnum` in the mapper.
6. **New source code adds no non-null `!` and no `as unknown as`; it narrows instead.**
   Source holds 140 `!` and 15 `as unknown as` today, each a type the compiler stopped checking.
   Tests are exempt (1051 `!` there). Check: the counts in `apps/*/src`, `packages/*/src` and
   `plugins/*/src` never grow in a diff.
7. **Server modules depend in one direction: no two modules of `apps/gateway/src/server/`
   import a value from each other.**
   `compose/` (`root.ts` and its `wire-*.ts`) is the one place that imports nearly every module.
   Shared code moves down, not sideways: to the lower module, to a leaf (`notices/` holds the
   one-time notices that `accounts`, `auth`, `shares`, `groups` and `users` redirect with), or the
   caller passes it in (the composition root hands `execution` the git remote URL builder). Check:
   `tests/unit/structural/no-mutual-module-imports.test.ts` fails on any pair, naming the files
   of each direction.

8. **A style never sizes or lays out a child by its rank.**
   A size, a flex or grid placement, a scroll goes on the element itself: a class on it, a
   `className` its component takes (`StepMark`, `Field`), or its `data-slot`. A rank
   (`:first-child`, `:nth-*`, `*-of-type`…) reached from a parent only resets an edge: a margin, a
   padding, a border, a radius. On 2026-12-03 three rank selectors sized a child: the setup kit's
   titles took the 20 px of an optional step mark, a word per line; two line forms grew a hidden
   input instead of their field (ADR [styles-name-the-element-they-style](../decisions/styles-name-the-element-they-style.md)).
   Check: `apps/gateway/tests/unit/structural/layout-classes.test.ts`, on all of `apps/gateway/src`.
9. **Free-length text is never held on one line without a cut.**
   A name, an identifier, an address, a label an agent sends, a description: it wraps (an
   identifier between its words, inside one only when a word alone is wider than its column), or
   it is cut with an ellipsis (`truncate`). `whitespace-nowrap` alone is for the interface's own
   short words and figures (a button, a tab, a badge, a time). On 2026-12-03 a `nowrap` on a
   request's resource pushed the inbox list over the request beside it, and one on the agent's
   label ran out of the feed and the activity tables. Check: `layout-classes.test.ts`, whose list
   of fixed labels per file may only shrink.
10. **A grid names its columns; a stack of one is `grid-cols-[minmax(0,1fr)]`.**
    An implicit column is `auto`: it grows to the widest word it holds, over the page, and a
    `min-w-0` on the grid does not stop it (the inbox items, the gallery's dialogs on a phone).
    The same habit in a flex row: a text in `flex-1` beside an end in `flex-none` never lets the
    row wrap; the text keeps a basis (`Row`). Check: `layout-classes.test.ts` for the grid; the
    layout spec for what a class string cannot show.

## Accepted deviations

- **The files over 800 lines on 2026-11-28** — listed in the baseline of the file-size budget, each one may
  only shrink (rule 1).
- **`whitespace-nowrap` on fixed labels** — 37 class strings in 25 files on 2026-12-03 hold the
  interface's own words or figures on one line without a cut, each file listed with its count and
  why in `layout-classes.test.ts`; the counts may only go down (rule 9).
- **Protocol paths and public website redirects** — `/connections/callback`, `/r`, `/mcp`, `/api`
  and the site's redirects keep their old forms: clients outside the team call them (rule 4).
- **`no-control-regex` disabled line by line** — in input validators that refuse control
  characters (`server/http/return-to.ts`, `server/groups/service.ts`, `plugins/onedrive/src/identifiers.ts`…):
  matching them is the point; each disable says so.
- **`preserve-caught-error` disabled in `server/mail/index.ts`** — an SMTP error can quote the
  address; the cause is withheld on purpose.
- **`no-unsafe-*` and `no-console` off for `scripts/**` and `apps/desktop/scripts/*.mjs`** — ops
  scripts in plain `.mjs` get Node types as `any` and print to stdout by design (`eslint.config.js`).
- **`require-await`, `no-base-to-string`, `unbound-method` off** — reasons in `eslint.config.js`:
  promise-returning contracts, the policy engine's deliberate string coercion, test mocks.
- **`exactOptionalPropertyTypes: false`** in `tsconfig.base.json` — `undefined` and an absent key
  are treated alike across the codebase.
- **`docs/research/` is in French** — archived working sessions saved byte for byte; each file is
  a named exception, with its reason, in `no-french-vocabulary.test.ts`.

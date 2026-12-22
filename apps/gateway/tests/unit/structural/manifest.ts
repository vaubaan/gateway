/**
 * The structural suite — its index.
 *
 * A structural test holds a property of the whole product that no single
 * feature owns: "nothing persists a wildcard", "every mutation is audited",
 * "the three credentials never cross". Such a property is lost quietly — by a
 * new table, a new handler, a new plugin — so each one is proven by a test
 * that enumerates what exists (handlers from the source, plugins from the
 * import list, columns from the schema) instead of listing it by hand.
 *
 * The tests live where their harness lives: here for the ones that read the
 * source or the schema, under `tests/integration/**` for the ones that need a
 * running instance, beside the code for a few. This file is what makes them
 * one suite: every invariant the spec names (§10 "Structural", §6) and every
 * one added since, each with the test that proves it. `index.test.ts` fails
 * when
 *
 *   - an invariant has no proof, or a proof names a file that is gone;
 *   - a proof names a test title its file no longer contains (renamed away or
 *     deleted: the invariant would silently lose its proof);
 *   - a test file of this folder is in no invariant (a structural test nobody
 *     can find from the index);
 *   - a bullet of the spec's "Structural" list has no invariant here.
 *
 * To add an invariant: write the test, add the entry, run `index.test.ts`.
 * Handbook: docs/handbook/threat-model.md lists, per threat, the control and
 * the proof; the ids below are the ones it cites.
 */

export interface Proof {
  /** Path from the repository root. */
  readonly file: string;
  /**
   * Titles (or distinctive fragments of a title) of the tests in `file` that
   * prove the invariant. Each must still be the title of a test (or of a
   * `describe`) that RUNS in that file: not a comment, not a skipped or
   * to-do test (`index.test.ts` parses the file).
   */
  readonly tests: readonly string[];
  /**
   * Set when a named test sits under a condition (`describe.skipIf(…)`,
   * `it.runIf(…)`): what it needs, and who runs it with that. The index
   * refuses a conditional proof that does not say so, and the reverse.
   */
  readonly conditional?: string;
}

export interface Invariant {
  readonly id: string;
  /** The property, in one sentence a reader can check a change against. */
  readonly statement: string;
  /** Where it comes from: a spec section, an ADR, or both. */
  readonly source: string;
  /**
   * For an invariant of the spec's §10 "Structural" list: a fragment of that
   * bullet, as written in `docs/spec/vaubaan-gateway-10-tests.md`.
   */
  readonly specBullet?: string;
  readonly proofs: readonly Proof[];
}

const STRUCTURAL = 'apps/gateway/tests/unit/structural';
const INTEGRATION = 'apps/gateway/tests/integration';
const UNIT = 'apps/gateway/tests/unit';
const SERVER = 'apps/gateway/src/server';

export const INVARIANTS: readonly Invariant[] = [
  // ── Spec §10 "Structural" ──────────────────────────────────────────────────
  {
    id: 'telemetry-shape',
    statement:
      'A telemetry report carries the fields of its kind and nothing else: no argument, no resource ref, no token, no token holder (member id, member email, token name), no label, no stable instance identifier — whatever a plugin returns or throws.',
    source: 'spec §9, §10; ADR telemetry-two-levels-behind-a-vercel-collector',
    specBullet: 'no telemetry report, of either level, contains a forbidden field',
    proofs: [
      {
        file: `${STRUCTURAL}/telemetry-report-shape.test.ts`,
        tests: ['structural: a telemetry report contains none of the forbidden fields (spec §9)'],
      },
      {
        file: `${STRUCTURAL}/telemetry-collector-schema.test.ts`,
        tests: [
          'never reads a request header, never stores an address',
          'publishes aggregates only: anon reads the views, which run with their owner rights',
        ],
      },
    ],
  },
  {
    id: 'git-remote-shares-the-admission',
    statement:
      'The git remote admits a request with the very admission object of the execution door — one key check, one mission, one set of budgets and one audit for both doors, never a second implementation.',
    source: 'spec §4.1 ter, §10; ADR gateway-as-git-remote',
    specBullet: 'the git remote admits with the execution door',
    proofs: [
      {
        file: `${INTEGRATION}/git/git-remote-limits.test.ts`,
        tests: ['the git door admits with the MCP door’s own admission'],
      },
    ],
  },
  {
    id: 'counters-agree-with-audit',
    statement:
      'For every risk of every mission, the mission log counters equal the number of allowed touches in the audit, under random concurrent load.',
    source: 'spec §3.3, §6 "authoritative, atomic counting", §10; ADR atomic-budget-accounting',
    specBullet: 'mission log counters agree with the audit',
    proofs: [
      {
        file: `${INTEGRATION}/execution/counters-vs-audit.test.ts`,
        tests: ['structural: mission log counters agree with the audit'],
      },
      {
        file: `${INTEGRATION}/budget/pipeline-consistency.test.ts`,
        tests: ['after a mixed run, SUM(mission_log_counters) == COUNT(audit allowed) per risk'],
      },
      {
        file: `${INTEGRATION}/store/mission-logs.test.ts`,
        tests: ['counters and audit agree after a mixed run (structural check)'],
      },
    ],
  },
  {
    id: 'no-hardcoded-config',
    statement:
      'No URL, secret, token or project reference is written in the application, the deployment files, the scripts or the workflows; the one default URL lives in one file.',
    source: 'spec §4.3, §10',
    specBullet: 'no configuration value is hard-coded',
    proofs: [
      {
        file: `${STRUCTURAL}/no-hardcoded-config.test.ts`,
        tests: [
          'scans a meaningful set of files',
          'allows the telemetry default URL only in telemetry-default.ts',
        ],
      },
    ],
  },
  {
    id: 'enumerations-persisted',
    statement:
      'Every accepted-risk list is one row per explicit RiskId of the loaded catalog: never a wildcard, never a preset reference. An account’s users carry no risk: each holds the whole account.',
    source:
      'spec §3.1 "Enumeration", §10; pivot ADR D3; ADR an-account-has-users-all-equals-and-without-user-is-derived',
    specBullet: 'every persisted `accepted_risks` is an enumerated',
    proofs: [
      {
        file: `${STRUCTURAL}/persisted-enumerations.test.ts`,
        tests: [
          'mission_policy: one row per risk, and the column refuses "" and any wildcard',
          'mission_policy refuses the risk id %j at the database, behind every repository',
          'an account user persists no risk at all: each holds the whole account',
          'no table has a column that could hold a preset',
        ],
      },
      {
        file: `${INTEGRATION}/missions/mission-lifecycle.test.ts`,
        tests: [
          'persists the labels picked and the rights they carry now: no right of its own, no preset',
        ],
      },
    ],
  },
  {
    id: 'resource-creating-tools-declared',
    statement:
      'The tools after whose success the gateway runs a discovery are declared by their plugin, are MCP tools of it, and are exactly the reviewed table: nothing is inferred from a tool name. Every plugin that declares one reads what it created from the answer, so the mission that made the call reaches it.',
    source: 'ADR created-resources-join-the-mission; spec §0 "Resource", §3.1',
    proofs: [
      {
        file: `${STRUCTURAL}/resource-creating-tools.test.ts`,
        tests: [
          'declares exactly its creating tools, each one of its MCP tools',
          'reads what its creating tools created (createdResources)',
          'every plugin named in the table is shipped',
        ],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/define-plugin.test.ts',
        tests: [
          'resourceCreatingTools is optional; it names MCP tools of the plugin, once each',
          'a plugin that declares resourceCreatingTools reads the created resource (createdResources)',
        ],
      },
    ],
  },
  {
    id: 'plugins-read-through-the-transport',
    statement:
      "A plugin reads its service's answers through the SDK transport (bounded, typed, guarded), never with .json() or .text() of its own, and never casts an answer to a DTO type.",
    source: 'ADR plugin-contract-and-credential-spec (amendment of 2026-10-31)',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-transport.test.ts`,
        tests: [
          'the checks read a body read and a DTO cast, and nothing else',
          'reads no response body itself',
          "casts no service's answer to a DTO",
        ],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/transport-http.test.ts',
        tests: [
          'cuts and cancels a body without content-length as soon as it passes the bound',
          '401 and 403 are a rejected credential, quoting the answer ; the query string is never named',
        ],
      },
    ],
  },
  {
    id: 'plugin-contract-held-once',
    statement:
      'Every plugin of the repository holds the generic plugin contract, checked once over all plugins: its package exports it as its only plugin, it is well formed with no wildcard, its data model is consistent, its catalog is the file next to its module, its tool names carry its service id, and every slice its examples emit parses back.',
    source: 'ADR plugin-contract-and-credential-spec',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-contract.test.ts`,
        tests: [
          'every package imports, and its plugin is the default export',
          'well-formed, no wildcard',
          'every entity.parent references an existing entity in the same plane',
          'the catalog is read from a filesystem path next to the plugin module',
          'tool names are derived from the service id, once, and each has a title',
          'emitted slices parse back (round-trip), on every example of every tool',
        ],
      },
    ],
  },
  {
    id: 'plugin-names-declared-once',
    statement:
      'A plugin writes its service id and its tool names once, in src/identity.ts (and declares its tools in src/tools.ts); no other source file writes a tool name or the service id as a literal.',
    source: 'plugins/README.md step 1 and step 4',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-names-declared-once.test.ts`,
        tests: [
          'writes no tool name and no service id outside identity.ts and tools.ts',
          'every literal of another meaning is still in its file',
        ],
      },
    ],
  },
  {
    id: 'plugin-identifiers-never-repaired',
    statement:
      'A plugin writes "every instance" with the SDK\'s ANY_IDENT / identSegment, never a copy of its own, and never repairs an identifier by replacing the characters it may not hold.',
    source: 'ADR plugin-identifiers-one-grammar-for-classify-and-execute; plugins/README.md step 4',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-identifier-helpers.test.ts`,
        tests: [
          'the check reads an identifier repair, and not a printable-text filter',
          'declares no ANY_IDENT of its own',
          'replaces no character an identifier may not hold',
        ],
      },
    ],
  },
  {
    id: 'catalogs-on-their-data-model',
    statement:
      "Every live pattern of a shipped catalog, and every slice a plugin test samples, is a path of the plugin's own data model: rooted at a declared entity, each name a child of the one before, a virtual leaf last only.",
    source:
      'risk-model spec §2, §3; ADR plugin-contract-and-credential-spec (amendment of 2026-10-31)',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-data-model-paths.test.ts`,
        tests: ['every live pattern walks its data model'],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/data-model-paths.test.ts',
        tests: [
          'a typo in a pattern is reported with its risk ; a deprecated entry is not read',
          'lists every slice off the model, naming the sample',
        ],
      },
    ],
  },
  {
    id: 'catalogs-qualify-by-service-labels-only',
    statement:
      "No shipped catalog qualifies a risk by a word that is not a service label its plugin declares: the owner's labels are held by missions, never named by a catalog.",
    source: 'risk-model spec §4.4; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-data-model-paths.test.ts`,
        tests: [
          'no shipped catalog qualifies a risk by a word that is not one of its service labels',
        ],
      },
    ],
  },
  {
    id: 'macro-actions-group-the-catalog',
    statement:
      'Every shipped catalog groups each of its live risks but the fallback in exactly one macro-action of its own explicit risks, never a wildcard; no catalog ships presets or declares a macro-action named "anything-else" or "everything-i-hold".',
    source: 'spec §10, §3.2; ADR macro-actions-and-trust-levels-prefill-the-policy',
    specBullet:
      'every risk catalog groups each of its risks but the fallback in exactly one macro-action, and no risk catalog ships presets',
    proofs: [
      {
        file: `${STRUCTURAL}/shipped-macro-actions.test.ts`,
        tests: [
          'no catalog source declares presets',
          'ships no presets key',
          'ships at least one macro-action, each with at least one entry',
          'puts each live risk but the fallback in exactly one macro-action',
          'names only explicit risks of its own catalog, never a wildcard',
          'leaves "anything-else" and "everything-i-hold" to the gateway, and names each macro-action once',
        ],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/testing-kit.test.ts',
        tests: ['explicit lists pass, wildcards and sentinels fail'],
      },
    ],
  },
  {
    id: 'mission-access-derived',
    statement:
      'Who reaches a mission — an active user of every account it holds — is derived from the account users at every read, never stored, and so is a user’s authority on an account (issuance, the user check, the admin rule); no mission is ever stored or read `orphaned`.',
    source:
      'spec §2.2, §2.3, §10; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name, a-lost-account-is-lost-for-its-part-of-a-mission',
    specBullet: 'access to a mission is derived from the users of its accounts',
    proofs: [
      {
        file: `${STRUCTURAL}/authority-not-snapshotted.test.ts`,
        tests: [
          'issuance follows the account users on the very next question',
          'the web session of the last sign-in does not keep an authority alive',
          'who reaches a mission follows the account users on the very next read',
          'the schema has no list of a mission’s people',
          'the rule of reach is pure',
          'outside the store, the rule is restated only by the operator’s report of migration 0071',
          'no production source writes the status',
        ],
      },
      {
        file: `${INTEGRATION}/missions/missions-i-cannot-reach.test.ts`,
        tests: [
          'lists, for a user of some of its accounts, the mission with the accounts they miss',
          'follows the users of the accounts at every read',
        ],
      },
      {
        file: `${INTEGRATION}/authority/users-and-reach.test.ts`,
        tests: ['is read from the users at every check'],
      },
      {
        file: `${STRUCTURAL}/persisted-enumerations.test.ts`,
        tests: ['`missions.status` cannot hold `orphaned`, a former state'],
      },
      {
        file: `${INTEGRATION}/store/account-users-and-orphans.test.ts`,
        tests: ['missions: `orphaned` is never stored (migration 0007)'],
      },
      {
        file: `${INTEGRATION}/auth/oidc-login.test.ts`,
        tests: ['structural: authority is recomputed from current membership'],
      },
    ],
  },

  // ── Spec §6 and §8, and what was added since ───────────────────────────────
  {
    id: 'every-mutation-audited',
    statement:
      'Every public method of every service that changes something leaves the administrative entry of its act, naming the human behind it (and the calling mission when the act came through the `vaubaan` plugin).',
    source: 'spec §8',
    proofs: [
      {
        file: `${INTEGRATION}/audit/admin-mutations.test.ts`,
        tests: [
          'every public service method is classified: read, mutation or exempt with a reason',
          '$name writes $rule.writes.act',
        ],
      },
    ],
  },
  {
    id: 'every-mutation-guarded',
    statement:
      'Every mutating route goes through one guard — origin, then session, then role — or is an MCP door or an OAuth protocol endpoint that reads no session; every Administration page and route authorizes by itself.',
    source: 'spec §6 "Every mutation requires a valid session and an origin check"',
    proofs: [
      {
        file: `${UNIT}/server/auth/mutation-guard/classification.test.ts`,
        tests: [
          'classifies every handler of the human surfaces',
          'finds the mutating routes of the app',
          'delegates to a guarded mutation only',
        ],
      },
      {
        file: `${UNIT}/server/auth/mutation-guard/origin.test.ts`,
        tests: ['refuses another origin, and writes nothing'],
      },
      {
        file: `${UNIT}/server/auth/mutation-guard/session.test.ts`,
        tests: [
          'refuses a caller with no session, and writes nothing',
          'refuses a session of the wrong role, and writes nothing',
        ],
      },
      {
        file: `${UNIT}/app/admin-guard.test.ts`,
        tests: [
          'finds the pages and the routes of the surface',
          'calls requireOperator() and never reads the bare decision',
        ],
      },
      {
        file: `${UNIT}/app/app-guard.test.ts`,
        tests: ['the human surface authenticates in every page and route'],
      },
    ],
  },
  {
    id: 'two-credentials-never-cross',
    statement:
      'A mission token opens the execution surface only, a human session the interface only; a request is granted in a human session and nowhere else; the retired management door opens to neither.',
    source:
      'spec §2.4, §6 "Separation of the two credentials", §10; ADR platform-management-is-a-plugin-on-the-execution-door',
    proofs: [
      {
        file: `${INTEGRATION}/execution/credential-separation.test.ts`,
        tests: [
          'the two credentials never cross over',
          'refuses a web session at the execution door',
          'refuses every kind of mission token alike on the request surface',
          'the retired management door opens to no credential',
        ],
      },
    ],
  },
  {
    id: 'calls-attributed-to-token-holder',
    statement:
      'Every call through the execution door is attributed to the name of the token it presented, in the audit entry and in the mission log event, from the authenticated token and never from what the caller declares; every token of a mission draws from one budget; a token is a name, not a person, so it keeps working when the user who made it loses the mission or is deactivated; and a token rotated or revoked on its own is refused at the next call, cache hit or miss.',
    source:
      'spec §0 "Mission token", §3.2, §7.9 bis, §8; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name',
    proofs: [
      {
        file: `${INTEGRATION}/execution/team-door.test.ts`,
        tests: [
          'three keys share one counter and are attributed separately, by name',
          'the holder is the token’s name: nothing a caller sends changes who called',
          'a key made by a user who no longer reaches the mission keeps working',
          'a key made by a user who is deactivated keeps working; nothing is revoked',
          'tells a rotated token from a revoked one, each on its own',
        ],
      },
      {
        file: `${SERVER}/execution/execution.test.ts`,
        tests: ['remembers nothing: every call asks what the token is worth now'],
      },
      {
        file: 'packages/gateway-core/tests/unit/pipeline.test.ts',
        tests: ['happy path: allowed, result returned, one audit entry with the §8 fields'],
      },
    ],
  },
  {
    id: 'member-token-secret-stays-with-member',
    statement:
      'The secret of a token is returned once, in the answer to the act that made it, and to nobody else afterwards: no API answer, no audit entry and no row of the store carries it (the store keeps a hash); a user who does not reach the mission is told it does not exist.',
    source:
      'spec §0 "Mission token"; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name',
    proofs: [
      {
        file: `${INTEGRATION}/missions/tokens.test.ts`,
        tests: [
          'no answer of any API read afterwards, and no row of the store, carries it',
          'replacing over HTTP answers 200 with the new secret, uncached',
          'a mission is born with one key, named after its creator; a user who reaches it reads its keys, nobody else',
        ],
      },
      {
        file: `${INTEGRATION}/store/missions.test.ts`,
        tests: ['stores a hash, never a secret: no column of a token row can give the bearer back'],
      },
    ],
  },
  {
    id: 'vaubaan-plugin-hard-deny',
    statement:
      'The `vaubaan` plugin cannot answer a request, open a gate, touch an account or a share, or execute another tool: nothing of the instance but ten mission methods (the creator’s own edit among them; no path that moves a gate or a limit alone) and static catalogs is reachable from its ports. A mission never renames, edits, rotates nor revokes itself, a mission it issues or edits never holds a Vaubaan account, and rotation reaches only the missions the calling mission issued.',
    source: 'spec §4.1 bis, §6; ADR platform-management-is-a-plugin-on-the-execution-door',
    proofs: [
      {
        file: `${INTEGRATION}/vaubaan/hard-deny.test.ts`,
        tests: [
          'nothing of the instance is reachable from the ports or the bound execute',
          'the mission port is a frozen object of exactly the ten methods, bound to the service',
        ],
      },
      {
        file: `${INTEGRATION}/vaubaan/vaubaan-plugin.test.ts`,
        tests: [
          'rotates only what this mission issued',
          'never rotates nor revokes itself, whatever its labels allow',
          'a mission issued here never carries a Vaubaan account (the self rule)',
          'an edit never adds a Vaubaan account, and the calling mission never renames nor edits itself',
        ],
      },
    ],
  },
  {
    id: 'no-test-file-in-the-build',
    statement:
      'The standalone output, and therefore the image, carries no test, fixture, simulated identity provider or demo launcher of this repository.',
    source: 'docs/handbook/plugin-sdk.md; deploy/docker/smoke.sh step 7',
    proofs: [
      {
        file: `${INTEGRATION}/standalone-plugin-catalogs.test.ts`,
        tests: ['ships no test file: no trace names one and the standalone tree holds none'],
        conditional:
          'needs the standalone build (`npm run build`): `npm run ci` and the CI job `check` build before they test',
      },
      {
        file: 'deploy/docker/smoke.sh',
        tests: ['no test, spec, fixture or demo file inside the image'],
      },
    ],
  },
  {
    id: 'catalog-declares-only-enforced-limits',
    statement:
      'A shipped catalog declares no limit the door does not enforce: an operator never reads a control they do not have.',
    source: 'ADR scope-caps-amplification-axis',
    proofs: [
      {
        file: `${STRUCTURAL}/catalog-caps-enforced.test.ts`,
        tests: [
          'every shipped catalog declares no unenforced cap',
          'the enforced list is exactly what the code enforces today',
        ],
      },
    ],
  },
  {
    id: 'config-examples-match-the-loader',
    statement:
      'The documented configuration is the accepted one: the handbook’s key table names exactly the keys the loader takes, and the two deployment examples set none of the retired per-service OAuth-client keys.',
    source: 'spec §4.3; ADR docker-image-and-config-format',
    proofs: [
      {
        file: `${SERVER}/config/keys-doc.test.ts`,
        tests: [
          'has a row for every key the loader accepts',
          'has no row the loader does not accept',
        ],
      },
      {
        file: `${STRUCTURAL}/example-config-retired-keys.test.ts`,
        tests: ['%s', 'the check reads commented and active lines alike'],
      },
    ],
  },
  {
    id: 'one-version-source',
    statement:
      'The gateway version has one source, the root package.json: the build stamp, /healthz, the footer and telemetry all read it.',
    source: 'docs/workflow/coding-workflow.md "One version"',
    proofs: [
      {
        file: `${STRUCTURAL}/version-single-source.test.ts`,
        tests: [
          'is stamped into the build from the root package.json',
          'has the same value in the lockfile',
        ],
      },
    ],
  },
  {
    id: 'versions-feed-data-readable',
    statement:
      'The data of the published versions feed (releases.json, advisories.json) make a feed the gateway reads: semver versions, advisories with a range, a fix and an https link.',
    source: 'docs/decisions/plugins-bundled-or-pinned-by-the-operator.md',
    proofs: [
      {
        file: `${STRUCTURAL}/release-data.test.ts`,
        tests: [
          'lists advisories of the feed shape, each id once',
          'makes, with the released versions, a feed the gateway reads',
        ],
      },
    ],
  },
  {
    id: 'plugin-version-two-places',
    statement:
      "A shipped plugin's version is written in definePlugin and in its package.json, equal; its README states neither the plugin's version nor its catalog's.",
    source: 'plugins/README.md step 9 and step 11',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-versions.test.ts`,
        tests: [
          'has the version of its package.json',
          'states no version in its README, of the plugin or of its catalog',
        ],
      },
    ],
  },
  {
    id: 'plugin-metadata-keys-settable',
    statement:
      'Every key of Resource.metadata a plugin reads is one of its account settings or written by its own discovery: no key the classifier reads is left with no way to be set.',
    source:
      'ADR account-settings-live-outside-the-key; intent "Declare which Gmail labels are sensitive"',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-metadata-settable.test.ts`,
        tests: [
          'every metadata key a plugin reads is an account setting or written by the plugin',
          'finds the keys a plugin reads, through an alias and a keys list',
        ],
      },
    ],
  },
  {
    id: 'catalog-versions-known-and-pinned',
    statement:
      'The catalog versions a release knows (catalog-versions.json) are pinned by their sha256, written from the catalog index at a gateway release and never newer than the repository’s version of an official plugin, never vaubaan nor ssh; an instance installs one at a start for the accounts that need it, refuses an archive whose sha256 differs, and stops naming the plugin when it cannot.',
    source:
      'ADR plugins-installed-when-first-needed; ADR plugin-catalog-rebuilt-from-source (amendment 2026-11-19); handbook plugin-loading',
    proofs: [
      {
        file: 'apps/gateway/tests/unit/structural/catalog-versions.test.ts',
        tests: [
          'pins each archive by its sha256',
          'never names a version newer than the repository holds for an official plugin',
          'covers every plugin of the repository the catalog declares, never vaubaan nor ssh',
        ],
      },
      {
        file: 'apps/gateway/tests/integration/plugins/restore-at-start.test.ts',
        tests: [
          'installs it from the catalog before the accounts are read, audited as the start',
          'stops the start, naming the plugin, when the catalog cannot give it',
          'refuses an archive whose sha256 is not the one this release pins',
        ],
      },
    ],
  },
  {
    id: 'deployed-commit-is-known',
    statement:
      'The commit /healthz reports is the one git archive stamped, else the checkout HEAD, else unknown: no build argument or environment variable feeds it.',
    source: 'docs/workflow/coding-workflow.md; deploy/railway.md §5',
    proofs: [
      {
        file: `${STRUCTURAL}/deployed-commit.test.ts`,
        tests: [
          'no build argument or variable names a commit',
          'an archive of a commit carries that commit',
        ],
      },
    ],
  },
  {
    id: 'module-mocks-isolated',
    statement:
      'A test file that replaces a module runs isolated; every other file shares its worker’s module graph, so a mock outside the isolated project would apply or not by the order the files ran in.',
    source:
      'vitest.config.ts (ISOLATED_TESTS); docs/tests/integration-tests.md; eslint.config.js (no-restricted-properties)',
    proofs: [
      {
        file: `${STRUCTURAL}/lint-rules.test.ts`,
        tests: ['replaces a module only in a file of the isolated project'],
      },
    ],
  },
  {
    id: 'no-secret-no-argument-in-logs',
    statement:
      'No log line is handed call arguments or a secret: tokens by prefix, arguments by hash, and the redactor removes every configured secret.',
    source: 'spec §6 "No secret in logs"',
    proofs: [
      {
        file: `${STRUCTURAL}/no-arguments-in-logs.test.ts`,
        tests: [
          'no logger call names call arguments, a request body or a secret',
          'the scan sees what it is meant to see (a planted offence is reported)',
        ],
      },
      {
        file: `${INTEGRATION}/execution/door-http.test.ts`,
        tests: ['writes no secret and no argument to the logs: token by prefix, arguments by hash'],
      },
      {
        file: 'packages/gateway-core/tests/unit/pipeline.test.ts',
        tests: ['the agent reads it whole, the audit entry holds no argument value'],
      },
      {
        file: `${SERVER}/logging/logging.test.ts`,
        tests: ['replaces every configured secret, longest first, also when JSON-escaped'],
      },
    ],
  },
  {
    id: 'audit-immutable',
    statement:
      'The application cannot update or delete an audit entry; only the retention purge removes entries, and only those older than the cutoff.',
    source: 'spec §6 "Immutable audit", §8',
    proofs: [
      {
        file: `${INTEGRATION}/store/audit.test.ts`,
        tests: [
          'rejects an UPDATE on audit rows',
          'rejects a DELETE outside the retention purge',
          'cannot delete rows newer than the cutoff even inside a purge window',
        ],
      },
    ],
  },
  {
    id: 'surface-rate-limits',
    statement:
      'Every surface an unauthenticated or automated caller reaches is rate-limited on the key the spec names: the execution door per mission, connect flows per user, the request page per client address.',
    source: 'spec §6 "Surface rate limits"',
    proofs: [
      {
        file: `${INTEGRATION}/execution/door-http.test.ts`,
        tests: [
          'applies the surface rate limit per mission, not per agent',
          'answers 401 to every wrong secret on a real prefix, never 429, and the agent is never held',
        ],
      },
      {
        file: `${SERVER}/accounts/service.test.ts`,
        tests: ['rate-limits connect attempts per user'],
      },
      {
        file: `${INTEGRATION}/requests/request-handlers.test.ts`,
        tests: [
          'answers 429 with Retry-After once the window is spent, before looking at anything',
          'keys a signed-in creator on their session: an anonymous flood never holds them out',
        ],
      },
    ],
  },
  {
    id: 'approval-binds-what-was-read',
    statement:
      'What an approver reads is what runs: arguments JSON cannot carry are rejected before the fingerprint is taken, and an approval is bound to mission, risk, tool and fingerprint, once.',
    source: 'spec §3.5; packages/gateway-core/src/fingerprint.ts',
    proofs: [
      {
        file: 'packages/gateway-core/tests/unit/pipeline.test.ts',
        tests: ['an argument JSON cannot carry (Infinity) is rejected before any stage'],
      },
      {
        file: 'packages/gateway-core/tests/unit/fingerprint.test.ts',
        tests: [
          'is why the fingerprint cannot be trusted on such a value: Infinity and null collide',
        ],
      },
      {
        file: `${INTEGRATION}/execution/door-http.test.ts`,
        tests: ['rejects a call whose arguments JSON cannot carry (`1e999`)'],
      },
    ],
  },
  {
    id: 'every-slice-covered',
    statement:
      'A call is allowed only when every slice it executes matches a catalog entry and every risk touched is accepted: no slice, no risk, an uncovered slice and a missing catalog all refuse (a classifier that throws: see every-refused-call-audited).',
    source: 'spec §3.1, §6',
    proofs: [
      {
        file: 'packages/policy-engine/tests/unit/risk-runtime.test.ts',
        tests: [
          'a slice no catalog entry matches denies the call, although another slice is covered and accepted',
          'a slice of another service is not dropped: it denies',
          'no slice → deny (classification gap)',
        ],
      },
    ],
  },
  {
    id: 'every-refused-call-audited',
    statement:
      'Every call the execution door refuses leaves its audit entry, including the one refused because a decision stage threw (a store failure): the entry names the stage and the class of the error, never its text. A plugin split that throws is the verdict call-declined: its entry keeps the exception with the argument values removed, the agent reads only the fixed reason (handbook execution-door).',
    source: 'spec §8 ("one immutable entry per MCP call, allowed or refused"); spec §6',
    proofs: [
      {
        file: 'packages/gateway-core/tests/unit/pipeline.test.ts',
        tests: [
          'a classifier that throws: one audit entry, no budget, no upstream, no message kept',
          'the resource stage throws: audited with no target',
          'the budget stage throws: audited with the risks the call touched, nothing forwarded',
          'the audit write of that refusal failing still propagates',
        ],
      },
      {
        file: `${INTEGRATION}/execution/pipeline.test.ts`,
        tests: [
          'a split that throws: the call is refused call-declined, AUDITED, counted nowhere, and its text reaches neither the agent nor the log, which gets the operator’s line',
        ],
      },
    ],
  },
  {
    id: 'plugin-identifiers-shared-grammar',
    statement:
      'In every plugin, an identifier that reaches a path, a query, a header, a GraphQL variable, an SQL text or a command is validated by one grammar shared by the split (parts()) and execute, which refuses instead of escaping: what is executed is what was split.',
    source: 'ADR plugin-identifiers-one-grammar-for-classify-and-execute',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-identifier-tests.test.ts`,
        tests: [
          'every plugin has a test feeding hostile identifiers to its split and to execute',
          'every plugin runs the identifier proof of the SDK kit',
        ],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/identifiers-kit.test.ts',
        tests: [
          'passes a plugin whose split and execute share one grammar, and says what it ran',
          'finds a grammar applied in the split only : declined, yet sent',
          'a plugin with no parts() has no proof : it is a finding, not a pass',
          'finds a dot segment that escaping left in place, and accepts what escaping names exactly',
          'refuses to pass on nothing : no identifier seen in a path must be stated, with its reason',
        ],
      },
      {
        file: 'plugins/github/tests/unit/injection.test.ts',
        tests: ['identifier positions — the split and execute agree on every hostile value'],
      },
      {
        file: 'plugins/gmail/tests/unit/injection.test.ts',
        tests: ['identifier positions — hostile values'],
      },
      {
        file: 'plugins/ssh/tests/unit/injection.test.ts',
        tests: ['cmd — what is sent is what was split'],
      },
      {
        file: 'plugins/vercel/tests/unit/identifier-injection.test.ts',
        tests: ['vercel identifiers — the dot-segment reproductions'],
      },
      {
        file: 'plugins/railway/tests/unit/identifier-injection.test.ts',
        tests: ['railway identifiers — execute runs on the target the split resolved'],
      },
      {
        file: 'plugins/supabase/tests/unit/identifier-injection.test.ts',
        tests: ['supabase identifiers — the dot-segment reproductions'],
      },
      {
        file: 'plugins/stripe/tests/unit/identifiers.test.ts',
        tests: ['`id` — a segment of the request path'],
      },
      {
        file: 'plugins/resend/tests/unit/identifiers.test.ts',
        tests: ['a contact selector — an id or an email address in the request path'],
      },
      {
        file: 'plugins/resend/tests/unit/addresses.test.ts',
        tests: ['a string that could carry a second recipient is not an address'],
      },
      {
        file: 'plugins/cloudflare-dns/tests/unit/identifiers.test.ts',
        tests: ['`record_id` — the record segment of the request path'],
      },
      {
        file: 'plugins/context7/tests/unit/execute.test.ts',
        tests: ['hostile identifiers : what the split refuses, execute does not send'],
      },
      {
        file: 'plugins/context7/tests/unit/plugin.test.ts',
        tests: [
          'hostile identifiers are refused by the split and by execute, or never reach a URL',
        ],
      },
      {
        file: 'plugins/miro/tests/unit/identifiers.test.ts',
        tests: [
          '`board` and `item_id` — what the split declines, execute does not send, and the URL sent is the gateway’s',
        ],
      },
      {
        file: 'plugins/upstash-redis/tests/unit/identifiers.test.ts',
        tests: ['the database — a segment of the Management API path'],
      },
      {
        file: 'plugins/notion/tests/unit/identifiers.test.ts',
        tests: [
          'a hostile page id or space is refused on both sides, with no request',
          'every spelling of a page id is placed and sent in the canonical form, and splits like it',
        ],
      },
      {
        file: 'plugins/asana/tests/unit/identifiers.test.ts',
        tests: [
          'an accepted gid is named exactly in the path, and read by the split',
          'a resource ref outside the grammar is refused on both sides, even when it is in the mission',
        ],
      },
      {
        file: 'plugins/_template/tests/unit/plugin.test.ts',
        tests: [
          'an identifier that is not one path segment is refused, never escaped',
          "execute applies the split's identifier check : nothing is sent for an unsafe id",
        ],
      },
    ],
  },
  {
    id: 'no-secret-in-a-build-upload',
    statement:
      'The image build context and the upload of `railway up` both exclude env files, keys, the mounted YAML configuration and the agent and operator directories.',
    source: 'security review 2026-10-15 (secrets-and-infra M5); deploy/railway.md §5',
    proofs: [
      {
        file: `${STRUCTURAL}/upload-ignore-files.test.ts`,
        tests: [
          'build uploads exclude every secret-bearing path',
          '.railwayignore excludes the root env files explicitly too',
        ],
      },
    ],
  },
  {
    id: 'base-images-pinned',
    statement:
      'Every base image is pinned by full version and digest, the documentation quotes the pinned versions, and the refresh procedure is written down.',
    source: 'ADR docker-image-and-config-format; docs/workflow/coding-workflow.md',
    proofs: [
      {
        file: `${STRUCTURAL}/base-images-pinned.test.ts`,
        tests: [
          'the Dockerfile builds every stage from the one pinned base image',
          'the Compose file pins every image it pulls',
          'the refresh procedure is written down where the pins point to',
        ],
      },
    ],
  },
  {
    id: 'dependency-audit-reviewed',
    statement:
      'A production advisory fails CI unless a dated, reasoned allowlist entry names it; an entry is never a wildcard and lapses after about a quarter; a registry outage is never read as an advisory.',
    source: 'docs/workflow/coding-workflow.md "Dependency audit"',
    proofs: [
      {
        file: 'scripts/audit-gate.test.mjs',
        tests: [
          'fails on a gated advisory the allowlist does not name; a low one is a notice',
          'fails once the review date has passed: an allowlist entry is a dated decision, not a mute',
          'registry-error, to retry',
          'is valid: every entry has a reason and a review date',
        ],
      },
    ],
  },
  {
    id: 'shipped-token-guides',
    statement:
      'Every plugin the image ships with a token way links the token page, lists steps to act on ending at the paste, says how wide to grant and that the mission narrows it, says who knows the expiry, points to the service documentation, and checks the token at paste: no token plugin ships with a bare form.',
    source: 'ADR one-place-to-authorize-services-token-first (amended 2026-10-31)',
    proofs: [
      {
        file: `${STRUCTURAL}/token-guides.test.ts`,
        tests: [
          'links the token page and names what the person creates',
          'lists steps to act on, the last one at the paste',
          'says how wide to grant and that the mission narrows it',
          'says who knows the expiry',
          'checks the token at paste and never shows it back',
        ],
      },
    ],
  },
  {
    id: 'connect-screenshots-declared',
    statement:
      "Every screenshot a shipped plugin's connect guide declares is a file of its docs/connect folder, a PNG or a WebP by its magic bytes, at most 300 KB and 1600 px wide, and no undeclared file sits in that folder; its source, licence (an allowlist without NonCommercial or NoDerivatives), month and alt text are checked by definePlugin.",
    source: 'ADR plugin-contract-and-credential-spec (amendment 2026-11-13)',
    proofs: [
      {
        file: `${STRUCTURAL}/connect-screenshots.test.ts`,
        tests: [
          'reads the headers it relies on',
          'finds the declared screenshots',
          'every declared screenshot is a light PNG or WebP of at most 1600 px',
          'every plugins/<id>/docs/connect holds only declared files',
        ],
      },
    ],
  },
  {
    id: 'shipped-plugin-icons',
    statement:
      'Every plugin the image ships declares the icon the interface shows it by (the path data of one SVG path on a 24-unit grid) and the brand colour it is drawn in: no service of the repository falls back to two letters or to the plain ink, and the interface keeps no service → icon or colour list of its own.',
    source: 'ADR service-icons-declared-by-the-plugin; style-guide §5 "Service mark"',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-icons.test.ts`,
        tests: [
          'declares an icon: the path data of one SVG path',
          'declares the brand colour it is drawn in: one #RRGGBB',
          'draws it on the 24-unit grid: no coordinate far outside it',
        ],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/define-plugin.test.ts',
        tests: [
          'icon is optional, and the path data of one SVG path when present',
          'iconColor is optional, and one #RRGGBB colour when present',
        ],
      },
    ],
  },
  {
    id: 'shipped-plugin-page-declarations',
    statement:
      'Every plugin the image ships declares what its public page shows: a narrative per macro-action of its catalog (two to four sentences, at most 600 characters), its tool samples as `examples` (one per tool, each with its resources), and the tools the risk model leaves out as `excludedTools`, which its classifier refuses by name.',
    source:
      'ADR plugin-contract-and-credential-spec, amendment 2026-11-05; spec gateway-risk-model §4.6, §7.2, §15',
    proofs: [
      {
        file: `${STRUCTURAL}/plugin-narratives.test.ts`,
        tests: ['every macro-action of a shipped catalog has a narrative'],
      },
      {
        file: `${STRUCTURAL}/plugin-examples.test.ts`,
        tests: [
          'has a sample for each of its tools',
          'names the resources of every sample, so the site classifies it as the tests do',
        ],
      },
      {
        file: `${STRUCTURAL}/plugin-excluded-tools.test.ts`,
        tests: ['declares the tools spec §7.2 leaves out', 'refuses every excluded tool by name'],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/catalog-loader.test.ts',
        tests: ['a narrative that is not a string of at most 600 characters refuses the catalog'],
      },
      {
        file: 'packages/plugin-sdk/tests/unit/define-plugin.test.ts',
        tests: [
          'excludedTools is optional; it names tools the plugin does not declare, one sentence each',
          'examples is optional; it maps tools of the plugin to well-formed sample calls',
        ],
      },
    ],
  },
  {
    id: 'cookies-host-prefixed',
    statement:
      'The session and pending sign-in cookies carry the __Host- prefix with what it requires (Secure, Path=/, no Domain), HttpOnly and SameSite=Lax.',
    source:
      'spec §6 "Web sessions are short and bound to the instance’s origin"; docs/handbook/authentication.md',
    proofs: [
      {
        file: `${SERVER}/auth/session-service.test.ts`,
        tests: [
          'names both cookies with the __Host- prefix and keeps what the prefix requires',
          'refuses to write a __Host- cookie on another path',
          'matches the cookie name exactly: a look-alike name a sibling subdomain can set is not the session',
          'reads no session when the name appears twice',
        ],
      },
    ],
  },
  {
    id: 'broker-key-pinned-before-write',
    statement:
      'The attested OAuth broker channel, the one place certificate verification is off, compares the key a socket presents with the pinned attested key before the broker key is written; nothing else writes to the socket.',
    source:
      'ADR google-calendar-through-an-oauth-broker; security audit 2026-10-31 (H2); .semgrep/vaubaan.yml vaubaan-tls-verification-off',
    proofs: [
      {
        file: `${STRUCTURAL}/broker-key-pinned-before-write.test.ts`,
        tests: [
          'turns certificate verification off in one place of the server',
          'writes the key from exchange only when asked, and only send asks',
          'compares every socket send opens with the pin, right after it opens',
          'writes to no socket but through exchange',
        ],
      },
      {
        file: `${SERVER}/accounts/oauth-broker.test.ts`,
        tests: ['a key the broker presents and no attestation carries gets nothing'],
      },
    ],
  },
  {
    id: 'ops-stats-counts-only',
    statement:
      'GET /ops/stats does not exist without ops.token, refuses a missing or wrong bearer without saying more, and answers counts only: never a name, an e-mail, an identifier of an item, a resource or a configuration value.',
    source: 'spec §4.3 bis "Counters"; docs/handbook/limits-and-counters.md',
    proofs: [
      {
        file: `${SERVER}/http/ops-stats.test.ts`,
        tests: [
          'does not exist without ops.token: 404, whatever is presented',
          'refuses %s with 401 and says nothing more',
          'in setup mode: 404 without a token, 401 with a wrong one, else 503 setup',
        ],
      },
      {
        file: `${INTEGRATION}/limits/ops-stats.test.ts`,
        tests: [
          'answers the counts of the instance to the bearer of ops.token, and only to them',
          'the endpoint does not exist',
        ],
      },
    ],
  },
  {
    id: 'lookups-keyed-by-parent',
    statement:
      'A mission token, an account user and the arguments a request holds are read and changed only with their parent (mission, account, mission): no repository method takes their id alone.',
    source: 'Security audit 2026-10-31, L8; handbook store',
    proofs: [
      {
        file: `${STRUCTURAL}/keyed-lookups.test.ts`,
        tests: [
          'a token, an account user and held arguments take a key with their parent, never an id alone',
          'the repositories name the parent in every statement that reads or changes one by its id',
        ],
      },
    ],
  },
  {
    id: 'named-package-barrels',
    statement:
      'The barrels of @vaubaan/shared, @vaubaan/gateway-core, @vaubaan/policy-engine and @vaubaan/telemetry name every export: no `export *`, so a change of a package contract is a visible line.',
    source:
      'Packages audit 2026-10-31, F5; handbook gateway-core; eslint.config.js (no-restricted-syntax)',
    proofs: [
      {
        file: `${STRUCTURAL}/lint-rules.test.ts`,
        tests: ['names every export, none with export *'],
      },
    ],
  },
  {
    id: 'file-size-budget',
    statement:
      'A source file stays at or under 800 lines; a file over it on 2026-11-28 is listed with its count, which may only go down until the entry is removed.',
    source: 'docs/quality/code-quality.md, rule 1; quality audit 2026-11-27',
    proofs: [
      {
        file: `${STRUCTURAL}/file-size-budget.test.ts`,
        tests: [
          'no source file outside the baseline goes over',
          'a file of the baseline never grows, and its entry follows it down',
        ],
      },
    ],
  },
  {
    id: 'no-silent-catch',
    statement:
      'A catch in the gateway source that ignores its error (unbound, or bound to a _-prefixed name) starts its block with a `// expected: <why>` comment, rethrows, or logs.',
    source: 'docs/quality/code-quality.md, rule 3',
    proofs: [
      {
        file: `${STRUCTURAL}/no-silent-catch.test.ts`,
        tests: [
          'tells a silent catch from one that says why, rethrows or logs',
          'scans the gateway source and finds catches that ignore their error',
          'every catch that ignores its error carries an expected comment, rethrows, or logs',
        ],
      },
    ],
  },
  {
    id: 'no-mutual-module-imports',
    statement:
      'No two modules of src/server (a module is a first-level folder) import a value from each other: shared code moves down to the lower module or a leaf, or the caller passes it in.',
    source: 'docs/quality/code-quality.md, rule 7',
    proofs: [
      {
        file: `${STRUCTURAL}/no-mutual-module-imports.test.ts`,
        tests: ['no two server modules import a value from each other'],
      },
    ],
  },
  {
    id: 'client-imports-no-server-value',
    statement:
      'A client component imports no value from src/server (types only), and the pure rules the forms run (src/lib/authority, missions, services) import no value from src/server.',
    source:
      'Packages audit 2026-10-31, F6; handbook web-app; eslint.config.js (@typescript-eslint/no-restricted-imports)',
    proofs: [
      {
        file: `${STRUCTURAL}/client-imports.test.ts`,
        tests: ['a client component imports no value from src/server'],
      },
      {
        file: `${STRUCTURAL}/lint-rules.test.ts`,
        tests: ['the pure rules of src/lib import no value from src/server'],
      },
    ],
  },
  {
    id: 'agent-texts-name-no-dead-code',
    statement:
      "No text an agent reads (the kit, the instructions, the refusals and their hints, the catalog, the plugins' tool descriptions) names a refusal code the gateway no longer answers.",
    source: 'P852 option B; lot 7 W1c (Refacto, 2026-12-22)',
    proofs: [
      {
        file: `${STRUCTURAL}/agent-texts-name-no-dead-code.test.ts`,
        tests: [
          'scans the kit, the refusals and their hints, the catalog and every plugin source',
          'no such text names a code of RECORDED_ONLY_REFUSAL_CODES',
        ],
      },
    ],
  },
  {
    id: 'no-french-vocabulary',
    statement:
      'The repository speaks English: no file names the trust level, its tier or the three levels by their first, French names, except the changelog, the applied migrations that stored them and the History of their ADR.',
    source:
      'ADR macro-actions-and-trust-levels-prefill-the-policy, History (owner decision of 2026-10-31)',
    proofs: [
      {
        file: `${STRUCTURAL}/no-french-vocabulary.test.ts`,
        tests: [
          'scans a meaningful set of files',
          'no scanned file names a trust level, a tier or a level in French',
        ],
      },
    ],
  },
  {
    id: 'one-word-per-thing',
    statement:
      'What a person or an agent reads says account for an account at a service, service for GitHub, Vercel or Gmail, and plugin only for the code package: the interface words, the bootstrap text, the site (documentation, landing, trust page), the handbooks and every plugin README, catalog, tool schema, data model, credential guide, summary and tool titles; connection and provider are kept only for their other senses (a TLS connection, a sign-in provider, the OAuth provider of a broker, another product’s term) and for the names that cannot move.',
    source: 'ADR one-word-per-thing-account-service-plugin',
    proofs: [
      {
        file: `${STRUCTURAL}/one-word-per-thing.test.ts`,
        tests: [
          'scans the human-facing text',
          'no human-facing text says connection for an account',
          'no human-facing text says provider for a service',
          'the site says what a service lets an agent do, not what its plugin does',
        ],
      },
    ],
  },
  {
    id: 'brokered-scopes-in-provider-table',
    statement:
      'Every shipped plugin whose oauth2 credential takes its client from a broker names a provider of the OAuth provider table the broker compiles in, and asks it only for scopes that provider allows; the gateway refuses to boot otherwise, and the broker runs a byte-identical copy of the table.',
    source: 'Spec oauth-broker §4; ADR oauth-brokers-managed-in-settings-with-two-client-sources',
    proofs: [
      {
        file: `${STRUCTURAL}/brokered-scopes-in-provider-table.test.ts`,
        tests: [
          'names a provider of the table',
          'asks only for scopes the table allows that provider',
        ],
      },
      {
        file: 'apps/gateway/src/server/compose/brokered-plugins-check.test.ts',
        tests: ['stops the boot, naming the plugin'],
      },
      {
        file: 'apps/oauth-broker/tests/unit/provider-table-copy.test.ts',
        tests: ['is a byte-identical copy of packages/oauth-providers/src/providers.ts'],
      },
    ],
  },
  {
    id: 'no-rank-sized-child',
    statement:
      'No arbitrary variant of the console sizes, places or scrolls an element it reaches by its rank; a rank only resets an edge (margin, padding, border, radius).',
    source:
      'docs/quality/code-quality.md, rule 8; ADR styles-name-the-element-they-style; layout audit 2026-12-03',
    proofs: [
      {
        file: `${STRUCTURAL}/layout-classes.test.ts`,
        tests: [
          'tells a rank that sizes a reached element from one that only sets its edge',
          'no arbitrary variant sizes or lays out an element it reaches by its rank',
        ],
      },
    ],
  },
  {
    id: 'no-nowrap-without-cut',
    statement:
      'A class string of the console that holds its text on one line also cuts it, or is a fixed label listed per file with a count that may only go down.',
    source: 'docs/quality/code-quality.md, rule 9; layout audit 2026-12-03',
    proofs: [
      {
        file: `${STRUCTURAL}/layout-classes.test.ts`,
        tests: [
          'tells a nowrap that cuts from one that does not',
          'free-length text is never held on one line without a cut',
        ],
      },
    ],
  },
  {
    id: 'grids-name-their-columns',
    statement:
      'Every grid of the console names its tracks; a one-column stack is minmax(0,1fr), never an implicit auto track.',
    source: 'docs/quality/code-quality.md, rule 10; layout audit 2026-12-03',
    proofs: [
      {
        file: `${STRUCTURAL}/layout-classes.test.ts`,
        tests: [
          'tells a grid that names its tracks from one that does not',
          'a grid names its columns',
        ],
      },
    ],
  },
];

---
title: Execution door — /mcp, admission, the call's stages, streaming, the catalog
tracks:
  - apps/gateway/src/server/execution/
  - apps/gateway/src/server/http/client-ip.ts
  - apps/gateway/src/app/mcp/
  - apps/gateway/src/app/.well-known/oauth-protected-resource/route.ts
  - packages/gateway-core/src/pipeline.ts
  - packages/gateway-core/src/fingerprint.ts
  - packages/plugin-sdk/src/streaming.ts
  - apps/gateway/tests/manual/seed-demo.ts
  - apps/gateway/tests/manual/streaming-check.ts
  - deploy/caddy/Caddyfile
last_reviewed: 2026-12-19
---

# Execution door — handbook

How an agent holding a mission token lists and calls tools on `/mcp` and reads `/mcp/catalog`. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2.4, §3.1, §4.1, §6, §7.5, §7.9; stage order and refusal shapes: [gateway-core](gateway-core.md); counting: [budget and sessions](budget-and-mission-logs.md). ADRs: [docker-image-and-config-format](../decisions/docker-image-and-config-format.md), [mission-token-sha256-digest](../decisions/mission-token-sha256-digest.md), [upstream-credential-cache-and-rejected-credentials](../decisions/upstream-credential-cache-and-rejected-credentials.md), [plugin-contract-and-credential-spec](../decisions/plugin-contract-and-credential-spec.md).

## Start here

- [`door.ts`](../../apps/gateway/src/server/execution/door.ts) — `handleMcp` / `handleCatalog`, the two protocol eras, JSON-RPC rendering, the after-call hook.
- [`admission.ts`](../../apps/gateway/src/server/execution/admission.ts) — origin, bearer, grounds, surface rate limit.
- [`mission-context.ts`](../../apps/gateway/src/server/execution/mission-context.ts) — what a request may reach, rebuilt per request.
- [`resource-stage.ts`](../../apps/gateway/src/server/execution/resource-stage.ts), [`upstream-stage.ts`](../../apps/gateway/src/server/execution/upstream-stage.ts) — the stages the door supplies to `CallPipeline`.

## Invariants

- **One admission for both doors.** The same `MissionAdmission` instance serves `/mcp` and the git remote, which passes its Basic password as `Bearer <key>` (structural test: `root.git.door.admission === root.execution.door.admission`).
- **Nothing is remembered.** Every request re-verifies the token (`MissionService.verifyToken`), re-derives the lost accounts (`grounds.check`, nothing written) and rebuilds `loadMissionContext` from the store: a rotation, a revocation or a disconnected account is seen by the next call. Who reaches the mission is no condition of the door: a key keeps working whoever made it (A3).
- **Host-agnostic.** `server/execution/` never imports `next`; routes under `app/mcp/` are one-line adapters.
- **Arguments are JSON values before any stage.** `unfaithfulArgument` rejects a non-finite number (`1e999` → `Infinity`) or a BigInt before the mission state is read, so what is fingerprinted, sealed and handed to the plugin is what JSON carries.
- **A decision stage that throws refuses the call, audited.** The reason is built from the stage and the error class, never the message, which can quote arguments (threat model, `every-refused-call-audited`).
- **Git tools only through git.** The resource stage decides a plugin's `gitRemote` fetch/push tools for `channel: 'git'` only, every other tool for `mcp` only, so a push's arguments are always the host's review, never an agent's claim.
- **The risk step runs per holding** (risk model §4.7; `risk-stage.ts`, `evaluateCallForHoldings`). The call is classified once on every item the mission reaches on the account, read at the call (`holdingsToJudge`: named items plus every item carrying the held label now); each slice goes to the holdings of every identifier or list value equal to a reached item's ref (the reading `resourceEnvResolver` uses; an org slug equal to an app's ref, or a list across holdings, brings each in), a holding of a label read on the path (`path_label`) when the path names it, and one slice naming none brings every holding of the account in (`candidateHoldings`, whose `bySlice` says where each slice went). Each holding is judged on the slices placed in it, and the verdict's `holding_risks` carries what each was judged on to the budget, which gates and charges each holding on its own risks only: a slice naming items of two holdings is judged in both, and a call that cannot be placed is judged whole in every holding. With several holdings the hint names one by position (`holding` of the error, "holding N"). A resource a creating call made is named in the first candidate.
- **The account of a call** (`resource-stage.ts`). With one account of the tool's service, it is that one, and a classifier may still default to its only resource. With several, the classifier is shown every account's resources together, so it cannot default, and the account is the one whose resources the slices cite; none, or two accounts, is `account-ambiguous`, a lost account aside. `vaubaan_account` names the account (id, or name case aside): the door takes it out of the arguments (`splitAccountArgument`) into `CallRequest.account`, so neither the classifier nor `execute` sees it; the stage then checks that no other account's resource is cited and reads the call against the named account alone. `tools/list` adds the property only with several serving accounts. `tools/list` lists a tool when one serving account can run it; the git door's `targetOf` finds the account by the repository of the path.
- **The five refusals raise their request** around their stage in `execution/index.ts`: `withLabelAsk` around the resource stage turns its `label-not-in-mission` into `resource-unsorted` + `sort-resource` (in Unsorted) or keeps it + `add-label` (a label the mission does not hold; also for an account of the tool's service outside the mission), and an instance's own resource into `call-declined`; `withGrantAsk` around the risk stage raises `grant-action` on `action-not-granted` and `add-label` for root when the mission lacks it; the budget raises `reset-counter` / `approve-call`. The rest is in [requests](requests.md).
- **The plugin's ceiling sits inside `withLabelAsk`** (`ceiling.ts`, `pluginCeiling`): judged on the bare resource stage's answer, keyed by service, account and grain (SDK 5.x: the catalog entry's `calls_per_minute_max`; lot 7: the action), recorded by the wrapped upstream stage only. Over it: `rate-limited`, no request, nothing counted. Moving it outside `withLabelAsk` would raise requests for calls it cuts.
- **A resource placed in no label fails closed.** `label-ask.ts` throws `PlacementIncoherentError` (the pipeline's audited rejection naming the stage) when the cited resource is in no label, or in a label the mission holds though the stage refused it (the rules changed between admission and the read). A test account must have its Unsorted labels (`ensureUnsortedLabels`), as connecting gives them.
- **Items not listed yet** (`pending-items.ts`, wrapped around the resource stage): while the start reads again the items of an account that lists none (`accounts/items-at-start.ts`; GitHub's branches after migration 0050), or after that read failed, a call refused for want of an item (`label-not-in-mission`, `resource-unsorted`, `account-ambiguous`), or one the stage passes but the classifier refuses on that account, is refused with the account's sentence (why the items are not listed, what to do) followed by `Until then:` and the refusal's own words. Never waits for the discovery; a call the mission allows anyway is served.
- **The plugin sees what the door allows.** `ctx.resources` is the very array the resource stage checks against; `classify` gets the account's public fields and its settings only (`classifyAccountOf`), never the credential; `execute` gets the same settings in `ctx.settings`. Both are read from the store at each call, never cached.
- **The agent label is attribution only.** No stage reads it, it reserves no budget; a bad value is dropped and logged (`agent label dropped`, never the value), never refused or repaired. Its shape constants live in `missions/bootstrap-kit.ts`, which prints them to agents.
- **One client-address rule** (`clientIpOf`: right-most `X-Forwarded-For` hop not in `trusted_proxies`, else `unknown`) for the audit's `client_ip` and the request page's rate limit.
- **Service text stays with the agent.** `UpstreamFailureError.detail` goes to the agent only; the audit's `upstream_error` is a summary from service id, status and class name. Before it leaves, every secret value of the credentials the call used is replaced by `[credential]` (`execution/scrub-secrets.ts`); a token the plugin derived itself (an installation token) is not known there.
- **Streaming decides first.** State, resource, risk and the budget transaction commit before `execute` runs; parts leave as `notifications/progress` to a caller that sent a `progressToken`; one audit entry when the stream ends; no refresh-and-retry once a part left (it would deliver the start twice).
- **No cap stage.** Catalog `caps` are applied nowhere; the one enforced catalog limit is `infra_limits.calls_per_minute_max`, at preview. `catalog-caps-enforced.test.ts` fails a shipped catalog declaring a limit the gateway does not apply ([scope-caps-amplification-axis](../decisions/scope-caps-amplification-axis.md)).

## Traps

- **The handshake hands over the short instructions** (spec §4.4). `handleMcp` builds them only when the request `mayBeHandshake` (a POST that is neither `tools/call` nor `tools/list`), through `instructionsOf` → `MissionService.kitOf` → `shortInstructions` (`missions/bootstrap-kit.ts`), and passes them as the SDK server's `instructions`; the catalog answers the whole block in `instructions`. The short form is built to stay under `SHORT_INSTRUCTIONS_MAX` (3,500): fixed sentences first, then as many account lines as fit, the rest counted. A sentence added to it eats the accounts' room: `bootstrap-kit.test.ts` holds the limit with a 200-account mission. Claude Code cuts a server's instructions at 4,096 characters; what Claude Desktop and Cursor do with them is not documented.

- **Clients show the model `error.message` only.** Claude Code drops a JSON-RPC error's `data`, so a refusal's message is `Vaubaan refused the call: <code>. <hint>` (`refusalToRpcError`): the hint already holds the request URL. The structured fields stay in `data` for clients that read it. Seen 2026-12-09: an agent got only the code of a refusal and could not tell what to do.

- **The surface rate limit is per mission on purpose**: a per-token window would multiply the ceiling by the token count. One holder can exhaust it for the others (threat model, A26); the audit names the holder.
- **A stopped key is a 401, not a refusal.** `token-rotated`, `token-revoked`, `holder-removed`, `holder-deactivated`, `token-expired` (`AUTH_FAILURE_REASONS`; the last one's message names when the key expired) are given only when the secret was proven, before the pipeline: no credit, no call entry. `mission-revoked` would be false, the mission may serve other holders.
- **`last_used_at`** is the door's only write outside the pipeline, at most once per token per 60 s; a failure is logged, never refuses.
- **`account-unavailable` after the allow** (rejected refresh) keeps the entry `allowed`, credit consumed. `isError: true` is the executor declining the call itself: `allowed`, no `upstream_error`, handed back untouched.
- **The upstream credential cache** keys on the account's `updated_at`, so a reconnect or refresh orphans old entries; `drop` deletes only what this process wrote. No shipped plugin uses it yet.
- **Two protocol eras.** 2026-07-28 requests go to `createMcpHandler` (JSON, upgraded to SSE at the first notification); 2025-era ones (what Claude Code sends today) to a stateless JSON transport, except a `tools/call` with a `progressToken`, routed to `legacyStatelessFallback` (SSE). On that leg even a refusal is SSE-framed.
- **The after-call hook is awaited** before an `allowed` answer leaves (record created resources, schedule discovery); it never throws and never changes the answer.
- **The stored rejection reason is not always what the agent read**: argument values of 3+ characters found verbatim in a plugin's sentence become `[argument]`; short or transformed values are not caught.
- **Buffering.** `compress: false` in `next.config.ts`; `flush_interval -1` in the Caddyfile is kept as an explicit guarantee; another proxy must not buffer (`X-Accel-Buffering: no` covers nginx). The full result is still held in memory; a process dying mid-stream leaves a counted action with no entry (`countersAgreeWithAudit` reports it).
- **Host tools get the call's signal and progress** (`HostToolCall`): `vaubaan__request` given a `timeout_seconds` holds its call up to `requests.wait_max_seconds` and beats through `progress`, which exists only when the caller sent a `progressToken` (the 2025 leg then answers in SSE; without it, the JSON leg sends nothing until the answer). A proxy idle timeout under the ceiling cuts a wait that sends no heartbeat.
- **A deadline on every plugin call.** `contextOf` takes a signal, never optional: a tool call's is the caller's joined with `execution.call_timeout_seconds` (default 120 s); discovery, refresh, revocation and the git sweeper carry their own bounds. The stage stops waiting at the deadline even when the plugin ignores `ctx.signal`, never retries past it, audits `upstream_error` ending in `(timeout)` (counted, telemetry reported) and answers the agent `Upstream error: timeout: …`.
- **Caller gone** aborts the plugin's signal too (its in-flight fetch stops); it writes `… the caller was gone` and no telemetry report.

## Procedures

- **Manual smoke** (`tests/manual/seed-demo.ts`): seeds a user, a GitHub account and a `read-only` mission, prints the kit; exercise `/healthz`, `initialize`, `tools/list`, a refused `tools/call`, `/mcp/catalog`, the 401 and the protected-resource document with `curl` and the official client in both eras; check the secret never appears in the log. Not done yet: Claude Code against a TLS-terminated instance with a real account.
- **Streaming check** (`tests/manual/streaming-check.ts serve`, then `probe <url> <token>`): exits non-zero when frames arrive buffered. Done directly and behind Caddy; not done with a real service or another proxy.

## Debug

- **401 with a fresh token** → `error.data.reason` is set only when the secret is right; no reason: truncated bearer or another instance. No `Authorization` reaching the instance: the TLS terminator strips it.
- **403 `wrong-credential-kind`** → a session cookie instead of a mission key. **403 on everything from a browser client** → it sends `Origin`; there is no CORS.
- **429 `-32002`** → the mission's surface limit (`mcp.rate_limit_per_minute`, per mission).
- **401 for a token issued before the SHA-256 digest and never used since** → migration 0028 revoked it (`hash_alg = 'argon2id'`): issue or rotate a token.
- **`-32602` `Vaubaan rejected the call`** → unknown tool, no account of that service, the classifier could not place the arguments, or `could not decide this call: the <stage> stage failed` (see the `error` log line).
- **A stale resource is still reached** → expected: it keeps its placement (risk model §8) and the service answers for it. **Listed then `action-not-granted`** → expected, the list is per service.
- **`resource-unsorted` with `request_url: null` on a branch the agent just made** → the account does not list it yet and no rule places it: refresh the account (gap until lot 7 writes the row at the call).
- **`account-unavailable` after working calls** → 401 then rejected refresh; log `credential refresh rejected`.
- **Only the result, no progress** → no `progressToken`, the plugin does not `emitPart`, or a buffering proxy (`streaming-check.ts probe`).

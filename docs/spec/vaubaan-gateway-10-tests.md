---
title: Vaubaan Gateway spec §10 — Tests
status: draft
---

# Vaubaan Gateway spec — §10 Tests

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §10").

## 10. Tests

- **Unit, mandatory**, on:
  - each plugin's split of a call into parts, against recorded or doc-built service responses (a
    wrong split is a security hole);
  - the decision (§3.1): the ten invariants, each by a test of its own; the partition of each type,
    one type per label, Unsorted closed, the four conditions in order and the refusal each names,
    labels matched at call time, rules checked at save and at call time, rule fields read at call
    time;
  - access (§2.2): a user reaches a mission exactly when they are a user of all its accounts,
    recomputed at each check; the last user and the last lit bell guarded, deactivation never
    blocked, an account left with no user marked without user;
  - the counters (§3.2, §3.3): one count per label and action, rollover on read, atomicity on the last
    count, concurrent agents on one token; the rate ceiling counting nothing;
  - the approval (§3.5): binding to the exact argument fingerprint, single use, expiry, whole
    refusal of a call with several asking parts, erasure of arguments after decision;
  - the five refusals and the other answers: every code, field and `hint`, at most one request each;
  - credential separation (§6): a web session at the execution surface, a token on a request,
    refused unambiguously; the self rule of a mission holding a Vaubaan account;
  - sign-in accounts (§6): the memory-hard hash verifies the password only; lockout counts wrong
    passwords per account across restarts; a one-time code accepted once within one step of drift, a
    recovery code once, a link once and before expiry; unknown address and wrong password answered
    alike; no secret in a log, audit entry or report;
  - the administrators (§0, §6): the rule applied once while the store names nobody (an upgraded
    instance keeps every administrator of its rule), a changed rule naming nobody by itself, a
    pending address consumed by the first sign-in of its sign-in provider, every act leaving no
    administrator a way in refused;
  - the second factor (§6): enrolled at the first sign-in through any sign-in provider and asked at
    every one after, before the session; waived for a sign-in provider outright or on its token's `mfa`, never for
    an administrator; an earlier sign-in account's factor moved to its person;
  - recovery by the master key (§6): the browser's proof equal to the instance's, a wrong key and a
    replayed challenge refused, the recovery session naming one administrator or setting one password only, the entry, the
    mail and the thirty-day banner;
  - the sign-in provider test (§4.2): no user, session or group written, the tester's session kept,
    another session's callback refused, the verdict computed as a sign-in would, the result usable
    by the tester's session only; a sign-in provider saved off and switched on only after a test passed
    since its last save, refused at sign-in while off;
  - a service's OAuth client (§4.3, §7.2): registered by the instance, secret sealed and never
    echoed; an `oauth2` plugin declaring no registration refused at startup;
  - the mailbox over IMAP (§5): the app password checked by an IMAP sign-in before storage, folders
    found by special use, ids and labels from the classifier's grammar, a draft appended and never
    sent.
- **Integration**, on an ephemeral instance with embedded store and simulated IdP: account, users
  added and removed, creation, each sort of request and its answer, the same call sent again,
  revocation, the git remote with the real `git` client against a local git server standing in for
  the service (multi-ref pushes, claimed ref values, malformed requests), an account left without
  user, creation by an MCP client holding a platform mission's token, within the person's accounts
  and refusal beyond them.
- **End to end, acceptance criterion for the cutover**: connect the services the team uses, issue
  one mission per code project, run the daily workflow with a coding agent with no unexpected
  refusal ([e2e-tests](../tests/e2e-tests.md)); by hand, outside the automated suite.
- **Structural**:
  - no telemetry report, of either level, contains a forbidden field (§9), and the instance
    identifier travels with the instance profile only;
  - mission log counters agree with the audit;
  - no configuration value is hard-coded;
  - every persisted `accepted_risks` is an enumerated list, never a wildcard, never
    a preset reference;
  - every risk catalog groups each of its risks but the fallback in exactly one macro-action, and no
    risk catalog ships presets;
  - a user's authority on an account is recomputed from their current group membership, never from
    a snapshot;
  - the git remote admits with the execution door's own admission.
- **Structural, in the target**: each joins the list above, with its invariant, in the change that
  makes it true, and takes the place of the as-built bullet it replaces; until then the list above
  states what the code holds today.
  - every persisted right names one declared action of its label's type, never a wildcard nor a
    template (replaces the `accepted_risks` and risk catalog bullets);
  - every plugin declares one root, one parent per other type, each action on exactly one type;
    its test kit replays its use cases on its demo data;
  - access to a mission is derived from the users of its accounts, never stored (replaces the
    group membership bullet).
- **Out of scope**: integration tests against real services.

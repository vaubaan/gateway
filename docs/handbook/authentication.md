---
title: Authentication
tracks:
  - apps/gateway/src/server/auth/
  - apps/gateway/src/server/users/
  - apps/gateway/src/server/config/sign-in.ts
  - apps/gateway/src/server/crypto/password.ts
  - apps/gateway/src/server/backup/copy.ts
  - apps/gateway/src/app/admin/
last_reviewed: 2026-12-07
---

# Authentication — handbook

Sign-in providers (OIDC, GitHub, sign-in accounts), admission, administrators,
web sessions, the bootstrap token and recovery. Spec:
[vaubaan-gateway](../spec/vaubaan-gateway.md) §0, §4.2, §4.3, §6; ADRs
[oidc-relying-party-and-web-session](../decisions/oidc-relying-party-and-web-session.md),
[administrators-live-in-the-instance](../decisions/administrators-live-in-the-instance.md).

## Start here

- [`auth/login.ts`](../../apps/gateway/src/server/auth/login.ts) — `completeLogin`, `currentAuthority`: all a sign-in writes.
- [`auth/admission.ts`](../../apps/gateway/src/server/auth/admission.ts) — who may sign in.
- [`auth/administrators.ts`](../../apps/gateway/src/server/auth/administrators.ts) — designations, seed, drift, `assertNoLockout`.
- [`auth/guard.ts`](../../apps/gateway/src/server/auth/guard.ts) — `guardMutation`, the one mutation guard.
- [`auth/sign-in-providers.ts`](../../apps/gateway/src/server/auth/sign-in-providers.ts) — sign-in providers from the file and from Settings.

## Invariants

- `admit()` runs before anything is written: a refusal creates no user and
  syncs no group. `upsertFromIdp` never changes a status, so an IdP vouching
  never reactivates anyone.
- Operator status is recomputed at every `authenticate()`, never read from the
  session. Only the designated group's own sign-in provider makes a member an
  operator; a local group never does.
- Every human mutation goes through `guardMutation` (origin from `public_url`,
  never forwarded headers); every page and route under `admin/(guarded)`
  authorizes itself, the layout is no boundary. `mutation-guard/classification.test.ts` and
  `admin-guard.test.ts` discover the handlers and fail an unclassified one.
- A mutation without a session answers JSON 401, except a page's form (`Sec-Fetch-Mode:
navigate`, a page left open past its session): 303 to `/login?return_to=<the referring page>`,
  the referer kept only when it is the instance's (`resolveReturnTo`).
- `web_sessions.id` holds the key's SHA-256. The port cannot list a user's
  sessions: ending them all is `users.sessions_ended_at`.
- A session's lifetime (`auth/session-lifetime.ts`: the file's `sessions.lifetime_hours`, else
  Setup's, else 24 h) is read twice: at `create`, for the row's expiry and the cookie's
  `Max-Age`, and at every `readById`, against `createdAt`. So a shorter lifetime ends older
  sessions at their next request, a longer one reaches only sessions opened after it. No idle
  end, no write on read. `FRESH_SIGN_IN_MS` (master key handover) counts from `createdAt`,
  independent of it.
- A stored client secret is never sent to another issuer: a blank secret on
  save keeps the stored one only for the same issuer.
- Passwords: argon2id through the native `argon2` binding (`crypto/password.ts`),
  computed on libuv's thread pool, never on the event loop; libsodium's limits
  (64 MiB, 2 passes, 1 lane). New hashes are written with libsodium's parameter
  order (`m,t,p`), so hashes from before and after verify on either image.
  `checkPassword`: an unknown address and a wrong password cost one hash each; a
  locked account is refused before any hash.
- "Forgot password" answers after the address lookup alone: the reset link
  and its mail are made on `setImmediate`, after the answer, for an existing
  account only; a mail failure is logged, never shown.
- The second factor's step (`PendingLocalStep`) lasts ten minutes from its
  `createdAt`; a wrong code re-issues it with the same `createdAt`
  (`reissueLocalStep`), and `takeLocalStep` refuses an outlived one whatever the
  store's expiry. Wrong codes count per person in `user_second_factors`
  (`SECOND_FACTOR_LOCKOUT`, 10 in 15 min, as `LOCAL_LOCKOUT` for passwords);
  while locked, no code is checked.
- Two kinds of enrolment step, never interchangeable. `enrol` is a sign-in's: the
  sign-in route that takes it (`enrolAtSignIn`) opens a session. `settings-enrol`
  is a signed-in person replacing their factor from Settings: only
  `confirmSecondFactor` takes it, and it keeps the session the person has. A
  shared step would let a stolen session open a fresh one, which the master-key
  download and the factor's removal accept as a recent sign-in. Replacing an
  existing factor, like removing it, needs a session opened in the last ten
  minutes (`FRESH_SIGN_IN_FOR_FACTOR_MS`).
- The codes of the second factor have windows of their own (`AUTH_LIMITS.code*`): a person
  past their password, or their sign-in provider, types the code even while anonymous
  password posts fill the password window. A recovery code is read, checked and spent one
  post at a time per person (`SecondFactors`), so two posts of one code never both pass.
- A password reset by link ends every open session of the person (`users.endSessions`): it
  is what someone does who lost control of the password. A change from Settings, made with
  the current password, keeps them; "Sign out everywhere" is beside it.

## Traps

- **A sign-in button's logo is chosen by the brand rule of `components/auth`, not by its name**: an installed
  client names its brand; a configured sign-in provider is matched by its issuer's host
  (`accounts.google.com`, Entra ID's hosts) or by kind `github`. Google behind a broker or a
  custom domain shows no logo. "Remember my email" (`SignInFields.tsx`) is the browser's
  `localStorage` only, written on submit; the server never sees it.

- **Local mode has its own setup** (`/welcome`, `localSetup` in `users/handlers.ts`): the key,
  then one form that creates the `local` sign-in provider if absent, the account, the
  administrator designation, ends the setup and opens the session. `/admin` sends the bootstrap
  session there; the server checklist never shows. Its sign-ins enrol no second factor by force
  (`local` in `LocalAuthHandlerDeps`); a factor someone enrolled is still asked.

- **A local instance carries Google, Microsoft and GitHub** (ADR
  [local-instance-carries-installed-oauth-clients](../decisions/local-instance-carries-installed-oauth-clients.md)):
  sign-in providers of source `installed` (`installed-sign-in.ts`), read-only and always on,
  built from `config.installedClients` (`config/installed-clients.ts`: the ids in the code, the
  Google and GitHub secrets frozen by `next build`). They never use `/auth/login/<id>` nor
  `/auth/callback/<id>`: the page posts `/auth/loopback/start`, the sign-in provider comes back on
  `http://127.0.0.1:<port>/oauth/loopback`, which has none of `localhost`'s cookies, so the
  record `loopback:<state>` (`loopback.ts`) carries the flow and its outcome, and only the
  window holding the `vbn_loopback` binder takes it (`/auth/loopback/done` in the same browser,
  `/auth/loopback/status` polled by the desktop app's window). Google and Microsoft are read
  from the ID token of the token endpoint, its signature unchecked (TLS, OpenID Connect Core
  §3.1.3.7): no discovery, since Microsoft's `common` tokens name the person's tenant as
  issuer. Purpose `setup` makes the first administrator (`localSetupWith`), only in the
  window whose setup session started the flow. In local mode these sign-ins, like sign-in
  accounts, enrol no second factor by force.

- **Microsoft never says an address is verified**: a personal account's (tenant
  `9188040d-…`) is taken as verified; a work address only with the optional claim `xms_edov`
  in the ID token, else `email-not-verified` at admission (the first administrator of a setup
  is not admitted, so not refused).

- **A forgotten password without mail is chosen again with the master key**: the forgot
  page (`/sign-in-account/forgot`) shows `RecoverWithKey` when the instance sends no mail (or
  on `?with=key`), the same proof as `/admin/recover`; once this browser holds a recovery
  session, the page turns into the new-password form posting to `/api/recover/password`
  (`recoverPassword` in `local-handlers.ts`). It lives with the sign-in accounts, not in
  `recovery-handlers.ts`, because it ends with `proceed`. `RecoveryService.passwordSet`
  closes the session and announces first (audit `password-recovered`, banner `act:
'password'`, mail, notification), then the password is set. The former sessions end at
  `now − 1 ms` (`users.endSessions(id, before)`): `sessions_ended_at` ends every session
  created at or before it, and the one `proceed` opens can fall within the same millisecond.

- **Cookie names depend on the mode**: `__Host-vbn_*` and `Secure` on an https
  instance, plain `vbn_*` without `Secure` in local mode (`cookieJar` in
  `auth/cookies.ts`; Safari and WKWebView drop a `Secure` cookie on
  `http://localhost`). Write and read them through the service's jar, never
  the `SESSION_COOKIE` constants, which name the `host` jar only.

- The callback URL is rebuilt from `public_url` plus the query string, never
  `request.url` (the internal host behind the TLS terminator).
- `groups` is requested only when `scopes_supported` lists it (Google refuses
  unknown scopes). Unreadable groups (userinfo failed, claim absent from the
  ID token) refuse the sign-in: syncing "no group" would strip groups, the
  accounts they own and administrator groups. An Entra overage pointer is
  refused, never followed; Entra sends group object ids, named from Graph at sign-in
  ([Entra ID group names](#entra-id-group-names)).
- `readCookie` matches the name exactly (no `trim()`: ` __Host-…` is another
  cookie a sibling may plant); a name present twice reads as none.
- 50 wrong bootstrap tokens revoke the token for good: anyone can close the
  bootstrap path of an instance with no sign-in provider, so deploy guides set
  the sign-in provider in the configuration first. In setup mode (no store yet) the count
  is the file `setup-misses` next to the key file, so a restart does not reset
  it; it is removed when the setup completes, and deleting it by hand is how an
  operator unlocks a setup that reached 50.
- Entra: designate an administrator group by object id (groups claim "Groups
  assigned to the application"), not an email: tenant User Administrators can
  set `mail`. An email rule needs the optional claim `xms_edov` mapped as
  `claims.email_verified` and `require_verified_email`.
- A sign-in provider saved from Settings stays off until a test passes since its last
  save; the test runs the real flow and writes nothing (no user, session,
  group sync). It starts from a form (`POST /auth/test/<id>`, `guardMutation`,
  in another window), never a link.
- `backup` writes every file/env sign-in provider into the copy (never the live
  store), secrets sealed; on the restoring host its own configuration wins on
  an id collision (the copy stays hidden). `registered_for` flags a
  sign-in provider set up for another host: register the new callback, then
  test.
- Sign-in buttons are never prefetched: a prefetch starts a sign-in.

## Entra ID group names

Untested against a real tenant: that the sign-in's Graph token can read the groups follows from
how Entra treats consented permissions; if Graph refuses, the sign-in goes on and the groups show
"name not readable". Remove this line once a real tenant has confirmed it.

Entra ID's `groups` claim carries object ids, so an Entra group's `name` (what the claims, the
shares and the admin rule match on) is a GUID. Its name is read by default, at each member's
sign-in through a sign-in provider whose issuer is an Entra tenant (`entraTenantOf`), with the
permissions the app registration already has. Nothing to configure on the gateway.

- **How.** `relying-party.ts` hands the access token of the code exchange to
  `readEntraGroupNames` (`auth/entra-group-names.ts`) and drops it: never logged, never kept. No
  scope is added: for `openid profile email` Entra returns a Microsoft Graph token carrying the
  delegated permissions consented for the app (User.Read is on every new registration). The read
  is `GET /v1.0/me/transitiveMemberOf/microsoft.graph.group?$select=id,displayName&$top=999&$count=true`
  with `ConsistencyLevel: eventual` (the cast needs both), `@odata.nextLink` followed on Graph
  only, 20 pages at most, 4 s a page.
- **What is written** (`GroupsRepo.recordDirectoryNames`, migration 0047): only for the groups of
  the claim, of this sign-in provider; a group is never created from Graph. A name →
  `display_name`, `name_state = read`. A group returned without a name → `not-readable`. A 401 or
  403 → the claimed groups whose name is still unknown become `not-readable`. No token, a timeout,
  a 5xx or a network error → a `sign-in warning` in the log and nothing written: the last name
  read stays. A sign-in never fails because of this read.
- **What a person sees** (`lib/groups/group-naming.ts`, `<GroupName>`, `root.groupNames`): the
  name, the id in the tooltip; else the id with "name not readable" (linked to the step below) or
  "name not read yet" (no member signed in since); non-Entra and local groups as before.
- **Not seen at sign-in.** `last_seen_at` is set by `syncIdpMemberships` whenever a member's
  claim carries the group. Past 30 days without, the group adds "not seen at sign-in since
  <date>": nobody who signs in belongs to it any more, or it left the claim (deleted at Entra,
  or no longer assigned to the application). The gateway never deletes a group.

### Let Graph give the names

With User.Read alone Graph may return the groups without names ("limited information"). In the
Entra admin center: App registrations › the app › API permissions › Add a permission › Microsoft
Graph › Delegated permissions › GroupMember.Read.All › Add, then Grant admin consent for
<tenant>. The names appear at each member's next sign-in. If User.Read was removed from the
registration, add it back the same way (Delegated › User.Read): without it Graph answers 401 or
403 and every group shows "name not readable".

## Outside the repo

- Each sign-in provider's callback, `<public_url>/auth/callback/<id>`, is
  registered at the IdP, per public URL. The sign-in provider `idp` of earlier
  builds (`idp.*`, then `/auth/callback`) is an ordinary one since 2026-10-31:
  its stored settings are moved at boot (`auth/single-sign-in-provider-upgrade.ts`), its callback is
  `/auth/callback/idp`.

- **Vaubaan's installed-app clients** (local mode): Google Cloud project `vaubaan-desktop`
  (brand vaubaan.com, client "Desktop app"), the Microsoft Entra application
  `0f3f084a-…` (public client, redirects `http://localhost/oauth/loopback` and
  `http://127.0.0.1/oauth/loopback`), the GitHub OAuth App of the vaubaan organisation (callback
  `http://127.0.0.1/oauth/loopback`). Their secrets are the Actions secrets
  `VAUBAAN_DESKTOP_GOOGLE_CLIENT_SECRET` and `VAUBAAN_DESKTOP_GITHUB_CLIENT_SECRET`, passed to
  `next build` by `desktop.yml` and, as build secrets, by the image build of `release.yml`; a
  build without them offers neither sign-in. For Microsoft work accounts, the Entra
  application must add the optional ID-token claim `xms_edov` (Token configuration).

## Procedures

- **Bootstrap lockout** ("no longer available"): set a sign-in provider in the
  configuration and redeploy; or set a new token (32+ characters), delete the
  `instance_config` keys `bootstrap.revoked_at` and `bootstrap.misses` from a
  shell in the container (`vaubaan-entrypoint node -e …` over
  `better-sqlite3` at `VAUBAAN_STORE_PATH`), restart.

## Debug

- **`too-many-attempts` for everyone** → no client address known, the
  instance window is full: it slides in ten minutes, or restart (in-memory). The code of the
  second factor has its own window: a person already past the password is not stopped.
- **Boot exit 78 on `bootstrap_token`** → no administrator, no token, no admin
  rule: no way in.
- **`second-factor-locked`** → ten wrong codes in fifteen minutes: wait
  fifteen minutes, or an administrator resets the person's second factor.
- **`groups-overage`** → limit the claim to groups assigned to the
  application, or map `claims.groups` to a complete claim.

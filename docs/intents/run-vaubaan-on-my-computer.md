---
title: Run Vaubaan on my computer
status: proposed
actors: [developer, consultant]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-13
---

# Run Vaubaan on my computer

As one person, I want Vaubaan to run on my own computer with no server, no domain name and no
sign-in provider, so that I give my agents missions today and bring my team later.

## Run a local instance with one docker command

status: implemented
anchors: apps/gateway/src/server/config/local-mode.ts, apps/gateway/src/server/compose/boot.ts, apps/gateway/tests/integration/compose/local-mode.test.ts
relieves: a-lost-evening-on-pre-release-software
delivers: my-first-governed-call-in-minutes
creates: instance
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
acceptance:

- `docker run -p 127.0.0.1:3000:3000 -v vaubaan:/data -e VAUBAAN_LOCAL=true` with the image starts an instance on `http://localhost:3000`, on amd64 and arm64
- No domain name, certificate or sign-in provider is asked; the command's output prints the setup link, which opens the same two screens (the key, then an email and a password)
- Safari, Chrome and Firefox keep the session on `http://localhost`
- The page says the instance answers on this computer only

## Install the desktop app

The app is a Tauri shell over the same standalone server as the image
([ADR](../decisions/desktop-app-tauri-shell-over-the-node-standalone-server.md)). It comes after the
docker command, which proves the instance without a domain name or a sign-in provider first.

### Install Vaubaan on my Mac

status: implemented
anchors: apps/desktop/src-tauri/src/main.rs, .github/workflows/desktop.yml, .github/workflows/release.yml
relieves: a-lost-evening-on-pre-release-software, no-way-to-try-without-a-terminal
delivers: installed-like-any-other-app, my-first-governed-call-in-minutes
creates: instance
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
acceptance:

- A signed, notarized `.dmg` opens without a Gatekeeper warning, on Apple silicon and on Intel
- The first launch opens the setup on `localhost` with no link to copy and two screens: I keep my encryption key, then I type an email and a password and land on Vaubaan's home; no token shown, no second factor asked, no domain name, no sign-in provider, no command
- The master key lives in the macOS Keychain, never in a file next to the store; the instance reads it on its standard input
- The setup still asks me to download a copy of the key: the only way to open a backup on another computer
- Quitting the app stops the instance; reopening it finds my accounts and missions unchanged

### Download the Mac app from vaubaan.com

status: implemented
anchors: apps/website/src/site/desktop-download.ts, apps/website/src/components/site/MacDownload.tsx, apps/website/next.config.ts, apps/website/tests/unit/site/desktop-download.test.ts
relieves: no-way-to-try-without-a-terminal
delivers: installed-like-any-other-app
spec: ../spec/website.md#21-landing--
acceptance:

- The home page shows **Download for Mac** above the fold, beside **Try it**; it downloads the `.dmg` of the released version for Apple silicon, the Intel one is one click away, and the version and its alpha stage are said next to it
- Windows is said not available yet, with no button; one `docker run` is offered for Linux and Windows
- `/try` and the install docs lead to the same download
- The links follow the released version (`releases.json`) with no page edited at a release, as `/desktop/latest.json` does
- No page of the site still says the Mac app is planned

### Download a Mac app that exists

status: proposed
relieves: no-way-to-try-without-a-terminal
delivers: installed-like-any-other-app
spec: ../spec/website.md#21-landing--
acceptance:

- **Download for Mac** and its Intel link always end on a `.dmg` that GitHub serves, never on a 404, also when the released gateway shipped without desktop apps
- The version said next to the button is the version of the app it downloads, which may be older than the released gateway
- `/desktop/latest.json` names the same app version, so an installed app is never offered an update that has no files
- `versions.json` still announces the released gateway (`gateway.latest`) for the hosted console's pin, whatever the app's version
- A release with no desktop apps needs no page edited and no step by hand for the buttons to keep working

The buttons and `/desktop/latest.json` follow `releases.json` `gateway` alone
(`apps/website/next.config.ts`), and the releases since 2.0.0-alpha.50 carry no `.dmg`: they end
on a 404, and 2.0.0-alpha.49 is the last release with both Mac apps. One way: an optional
`desktop` version in `releases.json`, the last release that carries the apps, which
`release:prepare` keeps when a release attaches none and the redirects read instead of `gateway`;
until a release carries apps again it names 2.0.0-alpha.49.

### Install Vaubaan on Windows

status: proposed
relieves: a-lost-evening-on-pre-release-software, no-way-to-try-without-a-terminal
delivers: installed-like-any-other-app, my-first-governed-call-in-minutes
creates: instance
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
acceptance:

- A signed installer runs without a SmartScreen warning, with no administrator rights
- The first launch opens the setup on `localhost` with no link to copy and two screens: I keep my encryption key, then I type an email and a password
- The master key lives in the Windows credential store, never in a file next to the store
- The setup still asks me to download a copy of the key: the only way to open a backup on another computer
- Quitting the app stops the instance; reopening it finds my accounts and missions unchanged

The installer is per-user NSIS, built unsigned for internal testing until a code-signing identity
exists ([ADR](../decisions/windows-app-is-a-per-user-nsis-installer-signed-later.md)): the
SmartScreen criterion waits for that signature, and the website offers no Windows download until
then.

### Update the desktop app

status: implemented
requires: instance
anchors: apps/desktop/src-tauri/src/update.rs, apps/desktop/scripts/update-manifest.mjs, apps/desktop/scripts/update-manifest.test.mjs
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance

## Get back into my instance when I forget my password

An instance on my computer sends no mail: the encryption key I kept at the setup is the way back.

### Choose a new password with my encryption key

status: implemented
requires: instance, sign-in-account
creates: web-session
anchors: apps/gateway/src/app/(public)/sign-in-account/forgot/page.tsx, apps/gateway/src/components/auth/RecoverWithKey.tsx, apps/gateway/src/server/auth/local-handlers.ts, apps/gateway/src/server/auth/recovery.ts, apps/gateway/tests/integration/auth/recovery-password.test.ts
spec: ../spec/vaubaan-gateway-06-security.md#6-security

### Choose a new password with Touch ID in the desktop app

status: proposed
requires: instance, sign-in-account
creates: web-session
spec: ../spec/vaubaan-gateway-06-security.md#6-security
acceptance:

- In the app, "Forgot your password?" asks Touch ID or my Mac's password, then the new password, with no key file to find
- The app reads the key from the Keychain only after that check, and the reset leaves the same audit entry, banner and notification as with the key file

## Use my Google, Microsoft and GitHub accounts with no client of my own

The instance carries Vaubaan's installed-app clients, one per provider, for signing in and for the
services, back on the loopback ([ADR](../decisions/local-instance-carries-installed-oauth-clients.md)).

### Sign in with Google, Microsoft or GitHub on my computer

status: implemented
requires: instance
creates: web-session
relieves: a-lost-evening-on-pre-release-software
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-06-security.md#6-security
anchors: apps/gateway/src/server/auth/installed-sign-in.ts, apps/gateway/src/server/auth/loopback-handlers.ts, apps/gateway/src/components/auth/InstalledSignIn.tsx, apps/gateway/tests/integration/auth/installed-sign-in.test.ts
acceptance:

- The setup and the sign-in page offer Google, Microsoft, GitHub and email with a password; the setup's second screen creates the first administrator with whichever I choose
- In the desktop app the provider's page opens in my default browser; once I consent, the browser says to go back to Vaubaan and the app's window is signed in
- Signing in asks only my identity (Google `openid email`, Microsoft `openid email profile`, GitHub `read:user user:email`), never a calendar or a mailbox
- Only the window that started a flow is signed in by it: the browser where I consented is not, and a replayed or expired flow signs nobody in
- A build without a provider's client shows no button for that provider

### Connect Google Calendar and Outlook with no client of my own

status: implemented
requires: instance
creates: account
relieves: my-own-google-client-to-create
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface
anchors: apps/gateway/src/server/accounts/installed-broker.ts, apps/gateway/src/server/accounts/handlers.ts, apps/gateway/src/components/accounts/InstalledConnect.tsx, apps/gateway/tests/integration/accounts/installed-connect.test.ts
acceptance:

- With no broker and nothing in Settings, Connect an account connects Google Calendar and Outlook, and my agent lists that account's events and mail
- The consent asks the plugin's scopes only, even when I signed in with the same Google or Microsoft account
- The refresh token stays on my computer, sealed under the master key; the account page says it signed in through Vaubaan's client on this computer
- Gmail still connects with an app password over IMAP

### Reach my Google Drive

status: implemented
requires: instance
creates: account
relieves: my-own-google-client-to-create
anchors: plugins/google-drive/src/tools.ts, plugins/google-drive/src/execute.ts, plugins/google-drive/src/index.ts, packages/oauth-providers/src/providers.ts, plugins/google-drive/tests/unit/plugin.test.ts, plugins/google-drive/tests/unit/execute.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Reach my OneDrive

status: implemented
requires: instance
creates: account
anchors: plugins/onedrive/src/tools.ts, plugins/onedrive/src/execute.ts, plugins/onedrive/src/index.ts, packages/oauth-providers/src/providers.ts, plugins/onedrive/tests/unit/plugin.test.ts, plugins/onedrive/tests/unit/execute.test.ts
spec: ../spec/vaubaan-gateway-04-surfaces.md#42-human-surface

### Open the app when port 3100 is taken

status: implemented
requires: instance
relieves: a-lost-evening-on-pre-release-software
anchors: apps/desktop/src-tauri/src/main.rs
acceptance:

- With port 3100 taken, the app starts on another free port instead of refusing, and keeps that port at the next launches while it stays free
- The page that gives my agent its configuration shows the port the app answers on
- Signing in and connecting accounts work on that port without changing anything at Google, Microsoft or GitHub

## Reach my agent's first call in one path

From the download to my agent's first governed call in one path, each step offering the next:
install, first access, connect an account, create the mission, add it to my agent, first call.

Withdrawn with P424: a count kept true only by stretching what an action is; 'Be led from my first account to my first mission' and its e2e walk are the criterion.

### Start from a mission filled in for the account I just connected

status: deprecated
requires: account
creates: mission, mission-token
relieves: a-lost-evening-on-pre-release-software
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#74-create-a-mission
anchors: apps/gateway/src/app/(app)/missions/new/form-state.ts, apps/gateway/src/app/(app)/missions/new/page.tsx

### Be led from my first account to my first mission

status: implemented
requires: instance, account
relieves: a-lost-evening-on-pre-release-software
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#72-connect-an-account
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-view.tsx, apps/gateway/src/app/(app)/accounts/[id]/account-missions.tsx, apps/gateway/src/app/(app)/_now/first-run.tsx, apps/gateway/src/app/(app)/missions/new/page.tsx, apps/gateway/src/app/(app)/missions/cards/account-picker.tsx, apps/gateway/src/app/(app)/missions/new/form-state.test.ts, apps/gateway/tests/e2e/first-call-path.spec.ts

### See my agent's first call arrive

status: implemented
requires: mission, mission-token
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#74-create-a-mission
anchors: apps/gateway/src/app/(app)/missions/first-call-wait.tsx, apps/gateway/src/server/missions/token-handlers.ts, apps/gateway/tests/integration/accounts/token-connect.test.ts

### Count four actions from a first account to the first call

status: deprecated
requires: instance
relieves: a-lost-evening-on-pre-release-software, four-copy-pastes-per-project
delivers: my-first-governed-call-in-minutes
anchors: apps/gateway/tests/e2e/first-call-path.spec.ts
spec: ../spec/vaubaan-gateway-07-workflows.md#7-workflows

## Sign in and set up my instance without a doubt

The sign-in page and the setup's screens say which way in is which, and what each choice leaves.

### Recognise each sign-in provider by its own logo

status: implemented
requires: instance
spec: ../spec/style-guide.md#1-the-attention-budget
anchors: apps/gateway/src/components/auth/ProviderLogo.tsx, apps/gateway/src/components/auth/provider-brand.ts, apps/gateway/src/components/auth/InstalledSignIn.tsx, apps/gateway/src/app/(public)/login/page.tsx, apps/gateway/src/components/auth/provider-brand.test.ts, apps/gateway/tests/unit/components/provider-logos.test.tsx

### Keep my email address on the sign-in page

status: implemented
requires: sign-in-account
spec: ../spec/vaubaan-gateway-06-security.md#6-security
anchors: apps/gateway/src/components/auth/SignInFields.tsx, apps/gateway/src/components/auth/PasswordForm.tsx, apps/gateway/tests/e2e/sign-in-accounts.spec.ts

### Create my account at setup knowing what each choice leaves

status: implemented
requires: instance
creates: sign-in-account
delivers: my-first-governed-call-in-minutes
spec: ../spec/vaubaan-gateway-07-workflows.md#71-install-an-instance
anchors: apps/gateway/src/app/welcome/page.tsx, apps/gateway/src/app/(public)/login/page.tsx, apps/gateway/src/app/(public)/sign-in-account/forgot/page.tsx, apps/gateway/tests/unit/app/welcome-page.test.tsx, apps/gateway/tests/e2e/sign-in-accounts.spec.ts

### Stay signed in for as long as the instance says

status: implemented
requires: instance
creates: web-session
spec: ../spec/vaubaan-gateway-06-security.md#6-security
anchors: apps/gateway/src/server/auth/session-lifetime.ts, apps/gateway/src/server/auth/session-service.ts, apps/gateway/src/server/instance/session-lifetime-handlers.ts, apps/gateway/src/app/admin/(guarded)/page.tsx, apps/gateway/src/server/auth/session-service.test.ts, apps/gateway/tests/integration/instance/session-lifetime.test.ts

## Let my agent reach the instance on my computer

status: proposed
requires: instance, mission
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-execution-surface
acceptance:

- An agent on the same computer calls the execution surface on `localhost` with its mission token
- A call from another machine on the network is refused, unless I turn sharing on and the page warns me

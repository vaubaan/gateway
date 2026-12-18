---
title: Desktop app
tracks:
  - apps/desktop/
  - .github/workflows/desktop.yml
  - apps/website/src/site/desktop-update.ts
  - apps/website/src/site/desktop-download.ts
last_reviewed: 2026-12-18
---

# Desktop app — handbook

Vaubaan as a macOS and Windows app: a Tauri shell that starts the official Node binary on the
gateway's standalone server in local mode and shows it in the system webview (ADR
[desktop-app-tauri-shell-over-the-node-standalone-server](../decisions/desktop-app-tauri-shell-over-the-node-standalone-server.md),
[local-mode-for-an-instance-on-this-computer](../decisions/local-mode-for-an-instance-on-this-computer.md)).
Updates: ADR [desktop-app-updated-by-the-tauri-updater-from-the-github-release](../decisions/desktop-app-updated-by-the-tauri-updater-from-the-github-release.md).
Windows: ADR [windows-app-is-a-per-user-nsis-installer-signed-later](../decisions/windows-app-is-a-per-user-nsis-installer-signed-later.md) — a per-user NSIS installer, **not Authenticode-signed yet**: for internal testing only, never offered by the website.
Intent: [run Vaubaan on my computer](../intents/run-vaubaan-on-my-computer.md).

## Start here

- [`src-tauri/src/main.rs`](../../apps/desktop/src-tauri/src/main.rs) — the whole shell: key, start, window, navigation, stop.
- [`src-tauri/src/update.rs`](../../apps/desktop/src-tauri/src/update.rs) — the update: check, dialog, download, stop, replace, relaunch.
- [`src-tauri/src/windows.rs`](../../apps/desktop/src-tauri/src/windows.rs) — what Windows does its own way: the key's pipe, Ctrl+C on the server's console, the left-over server found by its executable.
- [`scripts/update-manifest.mjs`](../../apps/desktop/scripts/update-manifest.mjs) — writes a release's `latest.json` (release job `desktop-assets`).
- [`scripts/assemble.mjs`](../../apps/desktop/scripts/assemble.mjs) — copies the standalone output and fetches Node for one target.
- [`desktop.yml`](../../.github/workflows/desktop.yml) — the only place the app is built, signed, notarized and opened; job `windows` builds, installs and opens the Windows installer.

## Invariants

- **No desktop code in the gateway**: the shell sets variables a docker run could set (`VAUBAAN_LOCAL`, `VAUBAAN_PUBLIC_URL`, `VAUBAAN_STORE_PATH`, `PORT`, `HOSTNAME=127.0.0.1`) and passes the key with `VAUBAAN_MASTER_KEY_FILE=/dev/stdin`, then closes standard input. On Windows, where there is no `/dev/stdin`, the file is a named pipe `\\.\pipe\com.vaubaan.desktop-key-<random>` the gateway reads like any key file: one client only, and the shell writes the key only when that client's process is the server it started.
- **One Node version**: `assemble.mjs` reads it from `deploy/docker/Dockerfile` and checks the archive against nodejs.org's `SHASUMS256.txt`.
- **The key never exists as a file**: Keychain item service `com.vaubaan.desktop`, account `master-key`; on Windows, the Credential Manager's generic credential `master-key.com.vaubaan.desktop`. The shell makes one only when there is neither a key nor a store with data; a store without its key is a refusal shown in the window.
- **The setup link never reaches the log**: the shell keeps it from the gateway's output and writes a placeholder line.
- **The webview saves no download by itself**: WKWebView drops a response with `Content-Disposition: attachment` (the key on `/welcome` and in Settings) unless the shell takes it. `on_download` saves it in `~/Downloads` under a free name and reveals it in the Finder.
- **Only the gateway stays in the window**: any other address (a service's sign-in page, the docs) opens in the default browser (`is_inside`).
- **Signing in with Google, Microsoft or GitHub happens in the default browser**: the window's page sends itself to the consent page, `is_inside` opens it in the browser instead, and the page polls `/auth/loopback/status` until Google, Microsoft or GitHub has sent the browser back to `127.0.0.1:<port>/oauth/loopback` (handbook [authentication](authentication.md)). The browser then shows "Go back to Vaubaan"; the shell has no code of its own for it. An account of Google Calendar or Outlook is added the same way: the page posts its form with `respond=json`, opens Google's or Microsoft's consent page, and polls the loopback status with the person's session (`loopbackConnectStatus`).
- **No page calls the shell**: the capability grants nothing, so neither the gateway's pages nor the start page can reach the dialog or updater plugins; only the Rust code uses them.
- **Nothing is downloaded before a yes**: the check reads the manifest only; a declined version is not offered again until the app restarts.
- **The bundle's version is the gateway's whole version** (`2.0.0-alpha.33`), `CFBundleVersion` its numeric core: the updater compares the full version with the manifest's (semver, pre-release included), and `tauri build` writes it in the archive's signature, which the plugin checks against the manifest (`requireSignedVersion`).
- **The update chain**: the app reads `https://vaubaan.com/desktop/latest.json` (`plugins.updater.endpoints`), a temporary redirect the site builds from `src/content/releases.json` to `https://github.com/vaubaan/gateway/releases/download/v<version>/latest.json`; that file names `Vaubaan-<version>-<arm64|x64>.app.tar.gz` and its signature. `security: true` (a `### Security` heading in the version's CHANGELOG section, or a gateway advisory of `advisories.json` fixed by it) turns the dialog into a security update.
- **The download links**: every page of the site that offers the app links to `/download/mac` and `/download/mac-intel` (`src/site/desktop-download.ts`), temporary redirects built from the same `releases.json` to `Vaubaan-<version>-<arm64|x64>.dmg` of that release. A file renamed in `desktop.yml` breaks them: rename it in `macDiskImageUrl` too. Between the site's deployment and the release job's end they answer 404.

## Traps

- **The port moves only when it must**: agents' configurations hold it, so the shell tries the port of the last start (`port` in the data folder), then 3100, then the next free one up to 3199, and passes it in `VAUBAAN_PUBLIC_URL`. A port is free when nothing answers on it _and_ it binds on loopback: on macOS a bind succeeds beside a docker run published on every interface. An agent configured on the former port must take the new one from the app.
- **A window closed while the gateway starts** must not leave a server behind: the shell spawns the server and keeps its handle under one lock, and the exit hook sets `quitting` before it stops; a start that comes after spawns nothing. The log says `(the app quits)` when the hook runs.
- **A killed shell leaves its server running** (SIGTERM or a crash skips the exit hook): the next start reads `gateway.pid` in the data folder and stops that process, only if its command line is this app's `server.js`, before choosing a port.
- **The crate does not compile on Linux without a macOS SDK** (`objc2-exception-helper` needs Apple's headers): the macOS and Windows jobs are the compilers. Run them by hand (Actions › desktop › Run workflow, on the branch) before pushing a change to `main.rs` or `windows.rs`. A type-check without them: `cargo check --target x86_64-pc-windows-msvc` (or `aarch64-apple-darwin`) with zig as the C compiler (`CC_<target>` = `zig cc -target x86_64-windows-gnu` or `aarch64-macos`), a stub `llvm-rc`, and the icons generated as in CI; it compiles, it proves nothing at run time.
- **argon2 ships no darwin-x64 prebuild**: on an Intel Mac npm compiles it into `build/Release/`, which `next.config.ts` traces; `assemble.mjs` fails when neither binary is in the tree.
- **The icon is generated in CI**: `tauri icon` turns `apps/desktop/icon.svg` (the V on a rounded paper tile, Apple's 824-in-1024 grid) into `src-tauri/icons/`, which is never committed. Change the SVG, not the icons.
- **Node is a resource, not a sidecar** (`resources/runtime/node`, not Tauri's `externalBin`): a binary in `Contents/MacOS` is taken for an app of the bundle and shows in the Dock as `node` with a terminal icon.
- **The app bundler drops symbolic links**: Next's standalone output links `apps/gateway/.next/node_modules/<package>-<hash>` to each external package (better-sqlite3, argon2, ssh2). `assemble.mjs` (`replaceLinks`) turns each into a package re-exporting the real one; without it the gateway stops at boot with `Cannot find module 'better-sqlite3-<hash>'`.
- **Notarization refuses any unsigned Mach-O**: the job signs every Mach-O file of the resources (found with `file`, not by extension: a `.dylib` beside an addon counts) and the Node binary (with `entitlements.plist`: JIT) before the bundler signs the app.
- **The bundler notarizes the app, not the `.dmg`**: an image downloaded from a release is checked when it is opened, so the job notarizes and staples the `.dmg` as well (`notarytool`, then `stapler`). Check one with `spctl -a -vv -t open --context context:primary-signature <file>.dmg` (`source=Notarized Developer ID`).
- **The `.dmg` of the Intel runner may stay mounted** (`macos-15-intel`, since alpha.51): `bundle_dmg.sh` ends with `hdiutil: detach: timeout for DiskArbitration expired` after the app is built and notarized. The build step turns Spotlight off and retries the bundler once after a forced detach of the images it left (`desktop.yml`, Build the app); a second failure fails the job.
- **sharp is left out** (`NEVER_LOADED` in `assemble.mjs`): Next traces its image optimizer and libvips although the gateway turns it off (`images.unoptimized`); in the app it was only unsigned native code.
- **The app looks for updates only when built with the updater's public key**: `tauri.conf.json` keeps `pubkey` empty, the workflow fills it from the variable `DESKTOP_UPDATER_PUBKEY`. A local build or a run without the key never checks.
- **A mismatched key only warns at build time** (`tauri build` signs anyway): every installed app then refuses the update. The private key and the variable must come from the same `signer generate`.
- **A version released without the updater key is a dead end** for updates: installed apps of that version find nothing, and the next version must be installed by hand. The first version with the updater (2.0.0-alpha.32 or later) is always installed by hand.
- **Between the site's deployment and the release job's end** (≈ 45 min) the redirect ends on a 404; the app writes `updater: check failed` in its log and tries again six hours later, or at the next launch.
- **The Keychain item follows the signature**: the new app reads the key without a prompt because it carries the same Developer ID and identifier. An ad hoc signed build (no Apple secrets) asks for the Mac's password after each replacement.
- **Replacing needs write access to the app's folder**: in `/Applications` on an administrator's account the updater writes directly; otherwise macOS asks for an administrator's password.
- **Tauri CLI and crate move together** (`TAURI_CLI` in the workflow, `tauri` in `Cargo.lock`, same minor).
- **Windows has no SIGTERM**: the server runs with a console of its own and no window (`CREATE_NO_WINDOW`); `stop` attaches to that console and sends Ctrl+C, which Next's SIGINT handler turns into a clean close. The event comes back to the shell too, sometimes after the server has ended: the shell's handler (`swallow`) answers Ctrl+C and Ctrl+Break as handled, or Windows' default handler ends the shell without its exit hook (seen in CI: exit code `0xC000013A`, the server outliving the app). It is registered right after each `AttachConsole` (attaching resets the handlers), and the shell stays attached until the server has ended (the guard `Attached`): an event that reaches the shell after it let go of the console finds no handler. Both were seen in CI, intermittently. Never `SetConsoleCtrlHandler(None, TRUE)` instead: every process the shell starts inherits that ignoring, and a server started with it can be stopped only by a kill. `gateway.log` ends with `(the gateway stopped when asked)` or `(… killed)`.
- **Windows keeps a few variables of the system**: the shell clears the server's environment, but Node's network stack needs `SystemRoot` (`KEPT_VARIABLES`: `SystemRoot`, `WINDIR`, `TEMP`, `TMP`); `USERPROFILE` is the data folder, as `HOME` is.
- **On Windows the left-over server is recognized by its executable** (the app's own `node.exe`), not its command line, which only WMI gives.
- **The Windows installer is unsigned** (for now): SmartScreen says "Windows protected your PC" and asks for **More info › Run anyway**. Never put it on the website: the intent's SmartScreen criterion waits for the signature. The update path does not depend on it: an installed app checks the installer's updater signature (`.sig`), not Authenticode.
- **On Windows, `update.install` does not return**: it starts the installer (`/P /UPDATE`, it relaunches the app) and ends the process, so the exit hook never runs; `update.rs` stops the server before, on every system.
- **Windows: the uninstaller can delete the data**: its "Delete the application data" box removes `%APPDATA%\com.vaubaan.desktop` (the store); the key stays in the Credential Manager. The data folder is in the roaming profile (`%APPDATA%`), the app in `%LOCALAPPDATA%\Vaubaan`.

## Procedures

- **Updater key** (once, by the operator, on their own machine; never in the repository): generate it with a password, then hand it to GitHub:

  ```bash
  npx @tauri-apps/cli@2.12.4 signer generate -w ~/.tauri/vaubaan-desktop-updater.key
  gh secret set TAURI_SIGNING_PRIVATE_KEY --repo vaubaan/gateway < ~/.tauri/vaubaan-desktop-updater.key
  gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo vaubaan/gateway   # prompts for it
  gh variable set DESKTOP_UPDATER_PUBKEY --repo vaubaan/gateway < ~/.tauri/vaubaan-desktop-updater.key.pub
  ```

  Keep the private key and its password in the password manager: losing it means every installed app must be reinstalled by hand to take a new key.

- **Installed-app client secrets**: `VAUBAAN_DESKTOP_GOOGLE_CLIENT_SECRET` and `VAUBAAN_DESKTOP_GITHUB_CLIENT_SECRET` reach `next build` in the job; without one, the app offers no such sign-in.
- **Signing secrets**: the six `APPLE_*` secrets listed in the workflow's header, all or none. Without them the job builds an unsigned `.dmg` and warns.
- **A release**: the tag's run attaches the signed `.dmg` files and the unsigned Windows installer to the GitHub release (job `desktop-assets` of `release.yml`; the installer even when the Mac's build failed, the `.dmg` files even when the Windows build failed); the bundle's version is the numeric core of the gateway's (`2.0.0` for `2.0.0-alpha.31`), the file name carries the whole version.
- **A release, for updates**: with the updater key, the run also attaches `Vaubaan-<version>-<arch>.app.tar.gz`, its `.sig` and `latest.json`, the manifest last. Check it with `curl -sL https://vaubaan.com/desktop/latest.json | jq .version` once the site is deployed and the release job is green.
- **Test an update** (needs a Mac and two releases built with the updater key; no agent can run it):
  1. Install version N from its release's `.dmg` (drag to `/Applications`), open it, finish the setup, connect one account, create one mission.
  2. Release N+1 (tag, release run green, site deployed). `curl -sL https://vaubaan.com/desktop/latest.json | jq '.version, .security'` answers N+1.
  3. Quit and reopen Vaubaan: once the window shows the gateway, a dialog names N+1, the version running and the notes. Click **Later**: nothing is downloaded and it is not asked again until the next launch.
  4. Reopen, click **Install and relaunch**: the window says "Installing Vaubaan N+1…", the app closes and opens again within a minute. Check: `curl -s http://127.0.0.1:3100/healthz` answers N+1, the account and mission are there, no Keychain prompt appeared, `gateway.log` ends with `updater: installed N+1, relaunching`.
  5. Failure path (optional): cut the network after clicking **Install and relaunch** with a large download pending, or make `/Applications/Vaubaan.app` read-only (`chmod -R a-w`) before accepting: an error dialog says the running version stays, and the gateway answers again on N.
- **Test the first-call path** (needs a Mac with Claude Code, Codex and Claude Desktop installed, and one service that takes a pasted key such as GitHub; no agent can run it). One pass, in order; note at each step what differs from what is written. None of the three agents was ever connected this way: the lines and the file were tested against stand-ins only (ADR [mission-key-reaches-an-agent-through-its-own-secret-store](../decisions/mission-key-reaches-an-agent-through-its-own-secret-store.md)).
  1. **Port in use.** Before opening the app, hold 3100: `python3 -m http.server 3100 --bind 127.0.0.1`. Start over (Debug, below), open Vaubaan: the window opens on another port, `cat ~/Library/Application\ Support/com.vaubaan.desktop/port` says which (3101 expected). Stop the python server, quit and reopen: the app keeps the port of its last start, and every line below carries it.
  2. **Setup.** Two screens: download the key (it lands in `~/Downloads`, shown in the Finder), then an email and a password. You land on the home, signed in, with no second factor asked.
  3. **Account.** "Connect an account", GitHub, paste a fine-grained token and name one repository. You land on the account's labels ("Connect GitHub · <account>"), nothing set: **Next**, then the rules, nothing ticked: **Connect**. You land on the account's page.
  4. **Mission.** On the account's page, "Missions using this account" offers **New mission**: the form opens on the GitHub account, asking which branches, nothing ticked. Tick its repository's branches, **Add card**, every macro-action at Careful, name the mission, then **Create mission**. The key shows once, with the kit; under it, "Waiting for your agent's first call…".
  5. **Claude Code, one line.** In a terminal, in a folder that is a git repository, paste the line of "Add it to Claude Code" and run `claude`. Note: whether the line ran as it is; that `git status` shows no new file and `grep -c vbn_live .mcp.json` finds nothing (no such file, or 0); that `grep -c vbn_live ~/.claude.json` answers 1 or more, as the page says. Within a few seconds the page says "Your agent is connected".
  6. **Instructions when the agent connects.** Paste nothing into Claude Code's instructions. Ask: "What is your Vaubaan mission, and what do you do when a call is refused?" It names the mission and the account, and says to hand the URL to you and wait.
  7. **A refused first call.** Ask it to create a release on the repository. The page changes with no reload: "Your agent's first call waits for your yes" with a link to what waits for you, or "arrived, and was refused" with the reason in one sentence. It must never say only that the call arrived. Answer the request if there is one, and check Claude Code replays the call.
  8. **Codex, one line.** Create a second mission from the same account ("New mission" on Missions). Paste the line of "Or add it to Codex" in a terminal: it answers "mission added to Codex"; run it a second time: "already in Codex", and the file is unchanged. Then run `codex` and ask for the repository's branches. Note: whether `~/.codex/config.toml` ends with a table `[mcp_servers.vaubaan-…]` holding the key; whether Codex lists the mission's tools; that the page says "Your agent made its first call" and names the tool. Ask Codex the question of step 6, with nothing pasted.
  9. **The ChatGPT desktop app** (only if installed). Its documentation says it shares Codex's configuration: open it and note whether the mission's tools of step 8 are there.
  10. **Claude Desktop, one file.** Create a third mission. Click "Download the file for Claude Desktop": `vaubaan-<mission>.mcpb` lands in `~/Downloads`. Double-click it. Note: whether Claude Desktop offers to install it and the exact words of any warning (the file is not signed); whether it asks for the mission key. Paste the key. Then: Keychain Access shows an entry for it, and `grep -rl vbn_live ~/Library/Application\ Support/Claude` finds no file. Ask Claude Desktop for the repository's branches: the page says the first call arrived. Ask the question of step 6 and note whether it knows the mission with nothing pasted.
  11. **Revoking.** On the first mission's page, revoke the key. In Claude Code, the next call says the key was revoked; the line of step 5 no longer works.
  12. **Hand back**: the notes of each step, the port of step 1, and `~/Library/Application Support/com.vaubaan.desktop/gateway.log` if anything stopped.
- **Try a build**: download the artifact `vaubaan-desktop-<target>` of a run; an unsigned app opens with right-click › Open.
- **Test the Windows installer** (needs a Windows 10 or 11 PC, an account without administrator rights if there is one; no agent can run it). Note at each step what differs.
  1. From the run's artifact `vaubaan-desktop-x86_64-pc-windows-msvc`, unzip `Vaubaan-<version>-x64-setup.exe` and double-click it. SmartScreen warns (unsigned): **More info › Run anyway**. No administrator prompt (UAC) must appear; the app lands in `%LOCALAPPDATA%\Vaubaan` and in the Start menu.
  2. The app opens on the setup with no link to copy, two screens: download the key (it lands in Downloads, shown in Explorer), then an email and a password. You land on the home.
  3. In **Credential Manager › Windows Credentials** a generic credential `master-key.com.vaubaan.desktop` exists; `dir %APPDATA%\com.vaubaan.desktop` shows `gateway.db`, `gateway.log`, `port`, and no key file.
  4. Connect an account (GitHub with a pasted token is enough) and create a mission.
  5. Close the window. `curl http://127.0.0.1:3100/healthz` (or the port of `port`) no longer answers; `gateway.log` ends with `(the gateway stopped when asked)`. Reopen from the Start menu: signed in or the sign-in page, the account and the mission are there.
  6. Optional: end `Vaubaan.exe` in Task Manager (its `node.exe` keeps running), reopen: the app starts on the same port and only one `node.exe` of the app runs.
  7. Hand back the notes and `gateway.log`.

## Debug

- **An update is not offered**: `grep updater: ~/Library/Application\ Support/com.vaubaan.desktop/gateway.log` says what the last check met; `defaults read /Applications/Vaubaan.app/Contents/Info.plist CFBundleShortVersionString` gives the version the app compares.
- **The window says the gateway stopped**: `~/Library/Application Support/com.vaubaan.desktop/gateway.log` holds what it printed.
- **Start over** (loses every account and mission): quit, delete that folder and the Keychain item `com.vaubaan.desktop`. On Windows: `%APPDATA%\com.vaubaan.desktop` and the credential `master-key.com.vaubaan.desktop` (`cmdkey /delete:master-key.com.vaubaan.desktop`).

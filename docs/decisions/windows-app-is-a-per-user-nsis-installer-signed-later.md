---
title: The Windows app is a per-user NSIS installer, built unsigned for internal testing until a code-signing certificate exists
status: accepted
date: 2026-12-13
author: Renaud Pelissier
---

# The Windows app is a per-user NSIS installer, built unsigned for internal testing until a code-signing certificate exists

## Context

The desktop shell ([ADR](./desktop-app-tauri-shell-over-the-node-standalone-server.md)) must also run
on Windows for one person with no administrator rights, and update itself as on macOS
([ADR](./desktop-app-updated-by-the-tauri-updater-from-the-github-release.md)). Windows warns about
any installer without an Authenticode signature (SmartScreen); a signature needs a certificate or an
Azure Trusted Signing account, which the project does not have yet. The app must be testable on
Windows before that account exists.

## Decision

The Windows app is the Tauri NSIS installer in per-user mode: it installs under the person's
profile, needs no administrator rights, and is the file the updater downloads and runs. Until a
code-signing identity is set up, it is built without an Authenticode signature, for internal testing
only: the website offers no Windows download while the installer is unsigned.

## Consequences

- Installed apps live under `%LOCALAPPDATA%`; moving to MSI or MSIX later means every installed app
  is reinstalled by hand.
- The updater key, not Authenticode, guarantees an update's integrity: an unsigned installer is
  still refused by an installed app unless its updater signature matches.
- Signing is added to the build without changing the installer: when it lands, the intent's
  SmartScreen criterion is checked and the website may offer the download.
- The Windows build runs on GitHub's Windows runner, as the macOS build runs on its macOS runners:
  the native addons and Node are those of the system that builds.

## Rejected alternatives

### MSI (WiX), per machine

Installs under `Program Files` and needs an administrator for the install and every update, which
the person the app serves may not be.

### MSIX or the Microsoft Store

An MSIX package installs only when signed, even sideloaded: it would block internal testing on the
signing account, and Tauri's updater does not install it.

### Wait for the certificate before any Windows build

Would leave the Windows-specific code of the shell (key hand-over, stop, left-over server) untested
until signing exists, while nothing in it depends on the signature.

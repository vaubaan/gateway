---
title: The plugin SDK 1.0 is the 0.9.4 contract made stable; builds and hosts of either side load each other
status: accepted
date: 2026-11-20
---

# The plugin SDK 1.0 is the 0.9.4 contract made stable; builds and hosts of either side load each other

## Context

A host refuses a plugin whose build range (`peerDependencies["@vaubaan/plugin-sdk"]`, `^<SDK>` so
far) does not hold its own SDK version. Every catalog plugin is built `^0.9.x`, at least 0.9.4, and
instances run gateways of either side of any SDK release: a plain `1.0.0` would turn away every
published plugin on an upgraded gateway, and every rebuilt one on a gateway not yet upgraded. What
a plugin and its host exchange at run time has not changed since 0.9.4; 1.0 removes only the
deprecated names (compile time) and the host's adapter for pre-0.9.4 pins.

## Decision

`1.0.0` freezes the 0.9.4 run-time contract. A 1.x host also loads a build whose range lies within
`>=0.9.4` and its own version (`SDK_CONTRACT_SINCE`), and a build made with a 1.x SDK declares
`^0.9.4 || ^<its SDK>`, `^0.9.4 || ^1.0.0` at 1.0.0 (`sdkBuildRange`). A pin built against an SDK before 0.9.4 is refused with
"rebuild", no longer translated. From 1.0 the handbook's semver table applies by major.

## Consequences

- A change a host relies on to read what a plugin returns or throws is a 2.0 and ends the
  `^0.9.4` half of the range; until then no such change lands in 1.x.
- The range a build declares comes from the SDK (`sdkBuildRange`), never written by hand in the
  CLI, the bundle script or a plugin.
- Removing `^0.9.4` from builds is a later decision, once no supported gateway runs 0.9.4.

## Rejected alternatives

### A plain `^1.0.0`, gateway and catalog moved together

One flag day: every instance's installed plugins refused until both its gateway and the catalog
have moved, and an instance cannot choose its gateway's upgrade date.

### Keeping the pre-0.9.4 adapter in 1.0

It carries the former `provider` words into a stable contract for pins no catalog version needs:
every catalog version is built at 0.9.4 or later.

## Amendment 2026-12-07: 2.0 keeps the contract

SDK 2.0 is a major for plugin authors only: `definePlugin` refuses a permission or scope no tool
uses, and an `oauth2` way needs `scopeUses` (intent connect-a-service-with-a-key-i-make-there,
"Grant exactly the permissions the plugin's tools use"). What a host reads of a build stays: a
guide's `permissions` stay a list (`noPermissionChoice` is added beside it) and `scopes` stay
strings. `SDK_CONTRACT_SINCE` stays 0.9.4, and a 2.x build declares
`^0.9.4 || ^1.0.0 || ^<its SDK>`: no flag day for the catalog or the gateways.
SDK 3.0 ends that contract (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths): a
3.x host refuses 1.x and 2.x builds by their range, so it no longer holds a build to lighter
rules than its own, and `pluginIssues` has one rule set, the build's, at `definePlugin` and at
load.

## Amendment 2026-12-14: 4.0 starts a new contract

SDK 4.0 (labels Lot 7) removes `paths.suggest`, and its builds declare what only a 4.0 host reads
(tools touching no account data, rule fields, single-resource accounts, Railway's environments).
`SDK_CONTRACT_SINCE` moves to 4.0.0: a 4.x build declares `^<its SDK>`, a 3.x host refuses it,
and a 4.0 host refuses every 3.x build by its range. Keeping 3.x builds that never declared
`suggest` was rejected: a build carries its own copy of the SDK, so a 3.x build's `suggest` would
be accepted by that copy and ignored by the host, and no backward compatibility is kept (only the
team runs gateways). Installed 3.x builds are replaced from the catalog at the first start; the
SDK, the plugins and the catalog are published before the gateway's release.

---
title: A plugin's use cases travel as catalog data, so its page is the same on the site and in a gateway
status: accepted
date: 2026-12-23
author: Renaud Pelissier (product owner, P921 option A2), drafted with Claude
---

# A plugin's use cases travel as catalog data, so its page is the same on the site and in a gateway

## Context

A plugin's use cases (each with the calls of one busy ordinary day) live in its demo module,
beside its declaration and outside `ServicePlugin`; the test kit replays them and the catalog's
check reads them, but a host never loads the demo (D7 of
[plugin SDK 6](./plugin-sdk-6-declares-resource-types-actions-and-parts.md)). The site read the
demo directly, so section 6 of the plugin page showed use cases on the site and none in a
gateway's Reference: the "one shared page" had an exception (option A1).

## Decision

The catalog build, which already reads each plugin's demo, writes `use_cases` into the entry of
each version it publishes, and the catalog's check verifies that field. A gateway reads the use
cases of the version it runs from that entry, running nothing of the plugin; the site reads the
same data, never the demo. The plugin page is then exactly the same in both apps for a given
version, and a version whose entry has no `use_cases` shows section 6 without them.

D7 stands: no host loads a plugin's demo. The field ships with the 6.x catalog published on R3
day; the code lands right after R3 (Renaud, 2026-12-23).

## Rejected alternatives

- **A1, the site's alone**: kept two pages under one name, and a gateway's reader saw less than
  the site showed.
- **A gateway loading the demo module**: breaks D7, and runs plugin code that is not needed to
  serve calls.
- **Use cases inside `ServicePlugin`**: makes demo data part of the contract every host loads.

## Consequences

- One source: the catalog entry; the site stops importing a plugin's demo for its page.
- Tests: for one plugin the rendered page is equal in the site and in a gateway; a version
  without `use_cases` renders section 6 without error; the catalog check refuses an entry whose
  `use_cases` differs from the demo's.

---
title: A Meta Page and an Instagram account are resources the mission picks
status: proposed
date: 2026-12-25
author: Renaud Pelissier (product owner), drafted with Claude
---

# A Meta Page and an Instagram account are resources the mission picks

## Context

A Meta ad shows under a Facebook Page and, on Instagram, under an Instagram account: it speaks in
their name to the public. A business's system user often reaches several Pages (one per brand, per
client of an agency), and Meta lets any ad account it may use advertise for any of them. Until
3.0.0 the plugin built no creative, so no call named a Page. Preparing whole campaigns (spec
meta-ads, P976) makes the Page an argument of every creative.

## Decision

Pages and Instagram accounts become resource types of the meta-ads plugin, under the business,
beside the ad accounts. Discovery lists each Page the system user may advertise for and each
Instagram account linked to them. A creative is split into a part on its ad account, a part on its
Page (`advertise-as-page`) and, when it shows on Instagram, a part on its Instagram account
(`advertise-as-instagram`), so the mission must hold all of them and the labels' rights decide each
one. A Page outside the mission gets the refusal a nonexistent one gets (ADR
[a-refused-resource-raises-one-reach-request-telling-nothing-of-it](./a-refused-resource-raises-one-reach-request-telling-nothing-of-it.md)).

## Consequences

- The owner chooses which brands an agent may advertise for, and may sort them into labels (a
  client's Pages apart), exactly as with ad accounts.
- The token needs `pages_show_list`, `pages_manage_ads`, `pages_read_engagement` and
  `instagram_basic`, and each Page is assigned to the system user with the task "Advertise": a
  token made before 3.0.0 must be generated again to list any Page.
- A launch carries no Page part: the Page was checked when the creative was built, and the yes of
  the launch covers what goes public.
- The lists of Pages and Instagram accounts are answered by the gateway from the mission's
  resources, like the list of ad accounts: nothing is read at Meta.

## Rejected alternatives

- **Any Page the ad account may promote** (`promote_pages`): no new resource, but the agent would
  pick the brand an ad speaks for, which the owner does not see before the launch.
- **A list of Page ids as ad account metadata**, like the ceilings: no new type, but the owner
  types ids by hand, and the same Page used by two ad accounts is listed twice.

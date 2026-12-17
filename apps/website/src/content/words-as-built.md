# Words, as the product speaks them today

Frozen on 2026-12-17 from `docs/spec/vaubaan-gateway.md` (§0 and §0 bis) at commit `8413ab23`.
The spec now describes the target words, which the interface does not speak yet; the site's
words page reads this file so it never shows a word the product does not use.

Replaced in lot 9 of the ideal-model plan: when the interface takes the new words, this file is
deleted and the words page reads the spec again.

## 0. Vocabulary

- **account** — your account at a service, plugged once into the instance (the full form "your
  account at a service" in definitions only; never "service account", which names a robot
  identity on cloud platforms). The instance's own password accounts are **sign-in accounts**.
- **service** — the third-party product a plugin connects to (a code host, a mailbox…); a sign-in provider stays
  explicit (IdP).
- **plugin** — only the code package: installed, pinned, built with the SDK, with its reference
  page. The **catalog** is the public list every published plugin comes from; an instance has none
  of them until it installs one; a plugin is shown with its **signer**, what its verified signature says
  of who built it: signed by Vaubaan, by a signer the instance trusts, or not signed (§5).

## 0 bis. Interface words

For the other words, tool names, refusal codes, `RiskId`s, risk catalogs, API fields and configuration
keys spell the protocol's words, and so does this spec where it states a rule. The interface speaks
its own words; §4.2, §4.4 and §7 use them:

| The interface says                               | The protocol and this spec say                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| access — "Who has access", "Share"               | share                                                                              |
| "Shared with you"                                | shares received; missions one is a member of                                       |
| permission (its id stays visible, in mono)       | risk, `RiskId`                                                                     |
| limits, per period and per minute                | budget: quota and rate limit                                                       |
| runs freely / ask me first                       | gate `auto` / `approval`                                                           |
| key, your key                                    | mission token, member token                                                        |
| machine key                                      | named token                                                                        |
| Replace key                                      | rotate                                                                             |
| Waiting for you (a yes to give, a limit reached) | request: approval request, claim; the request inbox                                |
| Vaubaan account                                  | the account of the `vaubaan` plugin, a host account                                |
| Activity                                         | audit; the mission log                                                             |
| teammate                                         | mission member                                                                     |
| team                                             | group                                                                              |
| administrator                                    | operator                                                                           |
| OAuth client; Reference                          | the OAuth client the instance registers at a service; the reference of each plugin |
| stopped; without an owner; needs reconnecting    | `revoked`; `orphaned`, `unowned`; `expired` (of an account)                        |
| setup kit                                        | bootstrap kit                                                                      |
| the service's word (repository, branch, project) | resource; the level it sits at                                                     |
| mission, macro-action, label, rule               | the same                                                                           |

Page paths follow the interface's words (`/accounts`, `/waiting`, `/activity`, `/reference`,
`/settings`); protocol paths do not move (the MCP door, the git remote, the request URL a refusal
carries, a callback registered at a service).

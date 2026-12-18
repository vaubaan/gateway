# Vaubaan Agent Bootstrap

> Self-contained reference for an agent (or any MCP client) that was handed
> the **key of a mission** and must work through a Vaubaan Gateway instance.
>
> This page is generic. The human who created your mission also received a
> **setup kit** with the exact values for _your_ mission (instance URL,
> accounts, resource refs, permissions, limits). When the kit and this page
> differ, the kit wins.
>
> **Two sets of words.** The interface people use says _account_,
> _permission_, _limit_, _key_. The protocol you speak keeps its names, and so
> do the fields, codes, tool names and variables on this page: `accounts`
> (accounts), `risk_id` / `RiskId` (a permission, by its id), `quota` and
> `rate_limit` (limits), `gate` (`auto`: runs freely; `approval`: asks first),
> `token` (a key). When you talk to a human, use the first set; when you read
> or write JSON, the second.

---

## 1. What you have

A **mission key** (`vbn_live_<prefix>_<secret>`), normally in the
environment variable `VAUBAAN_MISSION_TOKEN`. It identifies exactly one
**mission** — a named objective a human created — and carries a **name** the
person who made it chose (`nightly`, `key of ana@example.com`). Every call you
make is recorded under that name. A mission carries:

- **accounts** — the company's accounts at the cloud services you may reach
  (GitHub, Supabase, Vercel…), connected by the company, never by you;
- **labels** — on each account, the labels the mission picks. The account's
  users sort its resources (repositories, branches, projects, databases)
  into labels with ordered rules; the mission reaches the resources of its
  labels, and nothing else;
- the **rights** of each label, set by the account's users, never by the
  mission: a closed list of permissions, each named by its id (a `RiskId`:
  `github.read-code`, `vercel[preview].deploy`), each with how many actions
  per period (`quota`), how many per short window (`rate_limit`), and
  whether it **runs freely** (`gate: auto`) or **asks a user of the
  account first**, each time (`gate: approval`). A call the label does not
  allow is refused;
- an optional expiry.

You hold **no credential of those services** and must not look for one. The
gateway mints a short-lived upstream credential for each call and never shows
it to you.

Treat the key like a password: never print it, never commit it, never send
it anywhere but the instance's MCP endpoint.

## 2. Endpoint and auth

|              |                                                |
| ------------ | ---------------------------------------------- |
| Endpoint     | `<instance URL>/mcp` (from the setup kit)      |
| Protocol     | MCP over HTTP, JSON-RPC 2.0, `POST`            |
| Auth         | `Authorization: Bearer $VAUBAAN_MISSION_TOKEN` |
| Content-Type | `application/json`                             |

An MCP client is configured by reference to the variable, never with the
secret itself:

```json
{
  "mcpServers": {
    "vaubaan": {
      "type": "http",
      "url": "<instance URL>/mcp",
      "headers": { "Authorization": "Bearer ${VAUBAAN_MISSION_TOKEN}" }
    }
  }
}
```

Check that it works:

```bash
curl -sS "<instance URL>/mcp" \
  -H "Authorization: Bearer $VAUBAAN_MISSION_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 3. Discovery

`tools/list` returns the tools of every service on which your mission holds
an account and at least one permission. The list is per service, not per
tool: a listed tool can still be refused at call time on its arguments (a
resource in a label the mission does not pick, a permission its label does not
allow, a limit reached).

Tool names are prefixed by service (`github__…`, `supabase__…`). Cite
resources by the refs of your setup kit (`owner/repo`, a project ref): they
are the only refs the mission knows.

When the mission holds several accounts of one service (two GitHub
repositories, each with its own key), the service is listed once, and its
tools take one more optional argument, `vaubaan_account`, listing the
accounts. A call that names a resource needs nothing more: the resource says
the account. A call that names none (a list, a search, a creation) names the
account with `vaubaan_account`, its name or its id; without it, the call is
refused `account-ambiguous`. With one account, never needed.

## 4. One set of limits, however many agents or keys

Sub-agents use the **same** MCP configuration and the **same** key. Every
allowed call counts against the same limits: multiplying agents does not
multiply them. A refused call counts for nothing.

**Other keys.** A mission may have several keys, each under its own name,
made by any person who reaches it (a user of every account it holds). They
share the labels it picks and its **one** count against those labels' limits:
what another key uses is used for you too. What an agent asks — more room after a limit, a yes before an
action — is answered by a user of the account it touches, whatever key
asked.

**Handing the mission to sub-agents.** An orchestrator gives each sub-agent
the MCP configuration of §2 as is: same endpoint, same
`VAUBAAN_MISSION_TOKEN`. A key is a name, not an agent: there is no key per
agent and nothing to request for a new one.

**Agent labels.** So that the activity of the mission tells who did what,
each agent names itself:

- a sub-agent started with its own copy of the configuration adds one header
  next to `Authorization`:

  ```json
  "headers": {
    "Authorization": "Bearer ${VAUBAAN_MISSION_TOKEN}",
    "X-Vaubaan-Agent": "sub-agent-2"
  }
  ```

- an orchestrator that sends the calls itself on behalf of several agents
  sets `_meta.agent` on each `tools/call` instead:
  `"params": { "name": "…", "arguments": { … }, "_meta": { "agent": "planner" } }`.
  On a call that carries both, `_meta.agent` wins.

A label is 1 to 64 characters: letters, digits and `.` `_` `-` `:` `/` `@`
`+`, starting with a letter or a digit. Anything else is ignored: the call is
served, unlabelled. A label is attribution only: it changes nothing about
what is allowed or counted, it reserves no share of the limits, and it is not
an identity — never put a secret in it. The identity of a call is the name
of its key, which nothing you send can change.

`GET <instance URL>/mcp/catalog`, with the same `Authorization` header,
returns the name of the key you are using (`token.holder`) and who created
the mission (`mission.creator`, information only), the tools of the
instance and which ones your mission can call, the resource refs and
labels you may cite, and what is left of each permission's limit
in the current period.

## 5. When a call is refused

A refusal is a JSON-RPC error (code `-32603`) whose `data` is the refusal:
its `code`, the fields of that code and a `hint`. Read the hint, then act
according to the code:

| Code                      | What happened                                                                                                                                                                                                            | What you do                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `risk-not-accepted`       | The label the call reached does not allow a permission this call needs. Nothing ran.                                                                                                                                     | Do not look for another way to the same effect. With a `request_url`: a request to grant that action to the label was raised; only if the task needs it, hand the URL to the human and follow it with `vaubaan__request`, then send the call again after a yes. `null`: none was raised (daily cap), tell the human. Without one: stop this action, or tell the human. |
| `budget-exhausted`        | The limit of a permission is reached for the period.                                                                                                                                                                     | Stop that kind of action. Hand `claim_url` to the human; continue with work that does not need it. Do not retry in a loop.                                                                                                                                                                                                                                             |
| `approval-required`       | The account asks a user’s yes first for one or more permissions of the call. `risk_ids` lists them; one request covers the call.                                                                                         | Nothing was executed. Hand `approval_url` to the human, wait for their yes, then replay the call with **exactly** the same arguments.                                                                                                                                                                                                                                  |
| `resource-not-in-mission` | The resource the call cites is in a label the mission does not pick (of one of its accounts, or of an account of the same service it does not hold), or in Unsorted (no rule sorts it), or its account was disconnected. | With a `request_url`: a request was raised, to add that label (`label`) or to sort the resource; only if the task needs it, hand the URL to the human and follow it with `vaubaan__request`, then send the call again after a yes. `null`: none was raised (daily cap), tell the human. Without one: use a ref in `allowed_resources`, or tell the human.              |
| `account-ambiguous`       | The mission holds several accounts of the call's service, and the call names no resource or resources of two of them.                                                                                                    | `accounts` lists each one with its resources. Call again naming one resource of the account you mean, or add `vaubaan_account` (its name or id); one call per account.                                                                                                                                                                                                 |
| `rate-limited`            | Too many actions on a permission in a short window.                                                                                                                                                                      | Wait `retry_after_seconds`, retry once. Nothing was counted against the limit.                                                                                                                                                                                                                                                                                         |
| `account-unavailable`     | The account behind the call needs reconnecting, or no user is left on it (`status: without-user`).                                                                                                                       | Nothing you can do fixes it. Tell one of the account's users (`users`), or the human when none is left.                                                                                                                                                                                                                                                                |
| `mission-revoked`         | The mission was revoked: nothing brings it back.                                                                                                                                                                         | Stop calling with this key and report to the human.                                                                                                                                                                                                                                                                                                                    |
| `wrong-credential-kind`   | The key was presented on the wrong door.                                                                                                                                                                                 | A mission key only opens the execution endpoint (`/mcp`).                                                                                                                                                                                                                                                                                                              |
| `tool-unavailable`        | The account behind the call cannot run this tool, whatever the mission allows. Nothing was consumed.                                                                                                                     | Use another account of the mission that runs it, else tell the human which account the tool needs (`hint`).                                                                                                                                                                                                                                                            |
| `call-declined`           | The plugin declined the call itself (`reason`): an argument, a target, a guard; the service did not fail.                                                                                                                | Change what the reason names and call again, or stop this action.                                                                                                                                                                                                                                                                                                      |

**A resource of an account the mission does not hold?** Call on it as if the
mission held it: when one account of that service outside the mission holds it
in a label, the call is refused `resource-not-in-mission` with a `request_url`
asking to add that label, and its account with it (a user who reaches the
mission and is a user of that account answers). No URL, or no account of the
service at all: tell the human which service and why.

**Following a request.** `vaubaan__request`, given the URL or id of a
request you handed over, reads its state once; with a `reason`, it tells the
person why you need it (shown as your text, the last one replacing the one
before); with a `timeout_seconds`, it waits for the answer, capped by the
instance. Replay a call only once it is granted, with exactly the same
arguments.

**Never work around a refusal.** No other tool, no other key, no direct
access to the service, no splitting of an action to slip under a limit.
When a refusal carries a URL (`claim_url`, `approval_url`, `request_url`), give that URL to
the human as is: only a user of the account it touches, signed in to the
instance, can answer it. They also find it under "Waiting for you".

**When the key itself stops working.** An HTTP 401 whose `error.data.reason`
is set means this key authenticated before and no longer does. It is not a
refusal and says nothing about the mission, which may be running for its other
keys:

| Reason          | What happened                                                    | What you do                                          |
| --------------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| `token-rotated` | Someone who reaches the mission replaced this key.               | Ask the human who gave you this key for the new one. |
| `token-revoked` | Someone who reaches the mission revoked it.                      | Stop, and tell the human.                            |
| `token-expired` | The key reached the expiry chosen for it; the message says when. | Ask the human who gave you this key for a new one.   |

Never look for another key to continue.

## 6. Proposing a mission

You cannot enlarge your own mission. You can _propose_ one: a JSON draft the
human pastes into **Missions → New mission → Paste an agent’s proposal**.
The instance checks it against the accounts the human may use and their
labels, loads what passes into the form and lists what does not; nothing
exists until the human reads the accounts and labels and confirms **Create
mission**.

```json
{
  "name": "Ship the billing page",
  "accounts": [
    { "service": "github", "labels": ["dev"] },
    { "service": "supabase", "labels": ["staging"] }
  ],
  "expires_at": null
}
```

Rules of a draft (the field names are the protocol's):

- an account is named by `service` (when the human can use exactly one
  account of that service) or by `account_id`;
- `labels` lists the labels of that account the mission picks, by name;
  left out, the mission picks every label of the account. `*root` is the
  built-in label for the account itself, under the service's word (calls that
  name no resource: creating a repository, listing across labels);
- a draft never carries a permission, a limit, a gate or a trust level: those
  are the labels' rights. If no label allows what the task needs, say so to
  the human; the account's users change the label, not the mission;
- ask for the least that does the job. A narrow proposal is accepted faster.

## 7. Preparing missions: the Vaubaan account

An agent can prepare missions **on behalf of a person** instead of only
proposing them (§6). It does it like any other work: with the key of a
mission on the person's **Vaubaan account**, the gateway's own service. The
person connects that account in one click (Accounts → Connect a service →
Vaubaan), creates the **platform management mission** its page offers, and
gives you its key. Same endpoint, same header, same refusals as §2 and §5:
there is no second server.

The mission's tools, always within what the person may allow, and within what
that mission accepts:

| Tool                            | What it does                                                                                  |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| `vaubaan__list_my_accounts`     | the accounts the person is a user of: their labels, what each holds and allows                |
| `vaubaan__get_catalog`          | one service's permissions as explicit ids: what each right of a label means                   |
| `vaubaan__list_my_missions`     | the missions the person reaches: state, labels, what is left of each limit, who prepared each |
| `vaubaan__preview_mission`      | checks a draft (the format of §6): what each picked label reaches and allows                  |
| `vaubaan__issue_mission`        | creates the mission; returns its key once, and the setup kit                                  |
| `vaubaan__rotate_mission_token` | replaces the key of a mission this mission issued; the previous key stops working at once     |
| `vaubaan__revoke_mission`       | stops a mission for good                                                                      |

How to compose a draft that passes the first time:

1. `vaubaan__list_my_accounts`: the accounts, their labels, the resources
   each label holds and its rights (`vaubaan__get_catalog` explains an id).
2. Pick, per account, **only the labels the task needs**.
3. `vaubaan__preview_mission` until it answers `ok: true`, then
   `vaubaan__issue_mission` with the same draft.

What these tools change and what they do not:

- the **person** is the one user of the Vaubaan account. They are the creator
  of every mission created there (information only: a mission is reached by
  every user of all its accounts). It appears marked as prepared by your
  mission, in Missions and in Activity;
- at Careful, the default of the platform management mission, issuing,
  replacing a key and stopping a mission ask the person first
  (`approval-required`, §5): hand them the URL and wait;
- a draft naming an account the person may not use, or a label the account
  does not have, is refused whole, with its issues. A label's rights cannot
  be widened here;
- a mission you create **never holds a Vaubaan account**
  (`vaubaan-account-not-allowed`), and your own mission is never rotated nor
  stopped through its own key (`self-not-allowed`);
- these tools can **never** answer a request (more room after a limit, a yes
  before an action), change a label or its rights, reset a count, connect an account, add a user to one or disconnect it, or call a
  tool of another service. These stay with the human, in the web interface;
- so holding a Vaubaan account is not a way around a refusal of §5: hand the
  URL to the human. Creating yourself a wider mission to get past a refusal is
  visible to the person and will cost you their trust.

## 8. Git

When your mission holds repositories of a service this gateway serves as a
git remote (GitHub), the gateway is your remote:
`<instance>/git/<service>/<owner>/<repo>.git`, `<service>` the service's id
(`github`).
The catalog (`GET <instance>/mcp/catalog`) gives it per repository as
`git_remote`, and your setup kit has the configuration. Plain git, nothing
else to install:

```sh
git config --global credential.<instance origin>.helper \
  '!f() { echo username=mission; echo "password=$VAUBAAN_MISSION_TOKEN"; }; f'
git config --global url.<instance>/git/<service>/.insteadOf <the service's own git URL prefix>
git clone <instance>/git/<service>/<owner>/<repo>.git
```

The mission key is the password, read from the variable each time git asks.
Never put it in a URL, in `.git/config` or in a credential store.

- **Clone and fetch** need the read permission of the repository. Protocol
  versions 0, 1 and 2 work.
- **A push is decided ref by ref, every ref of it**: which branches and tags,
  deletions, rewrites (force-push), changes to CI workflow files, against the
  mission's permissions and limits. One push is one action: if one ref is
  refused, every ref of the push is.
- **A refusal** shows as `! [remote rejected] <ref> (<reason>)`, with
  `remote: Vaubaan:` lines that say what to do. When they carry a URL (an
  approval, a limit to raise), hand it to the human, wait for the answer, then
  push **exactly the same commits** again. A changed commit asks again.
- **Stale info or non-fast-forward**: the branch moved since your last fetch.
  Fetch, rebase or merge, push again. The gateway checks the value you claim
  for each ref against the service; it never takes your word for it.
- **Not supported**, and refused with a sentence: `git push --atomic`, push
  options (`-o`), signed pushes, more than 50 refs in one push, pushes too
  large for the service's comparison to review (split them), a pack larger
  than the instance's limit, Git LFS.

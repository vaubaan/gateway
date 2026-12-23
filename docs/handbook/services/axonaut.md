---
title: Axonaut plugin
tracks:
  - plugins/axonaut/src/
  - plugins/axonaut/tests/unit/
  - plugins/axonaut/package.json
  - plugins/axonaut/README.md
last_reviewed: 2026-12-18
---

# Axonaut plugin — handbook

`@vaubaan/plugin-axonaut`: the CRM, sales documents, projects and tickets of one Axonaut account,
through Axonaut's REST API v2 with the API key of one Axonaut user. One resource per account: the
account. Rules common to every plugin:
[services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
company file  · root, the account itself
│  ▸ Read the CRM
│  ▸ Read quotes, invoices and payments
│  ▸ Read projects, tasks and tickets
│  ▸ Read the product catalog
│  ▸ Create or modify companies, contacts and CRM events
│  ▸ Create or modify opportunities
│  ▸ Mark an opportunity won or lost
│  ▸ Create or modify tasks and tickets
│  ▸ Create a quotation
│  ▸ Mark a quotation accepted or refused
│  ▸ Create an invoice
│  ▸ Record a payment on an invoice
│  ▸ Delete a company, contact, opportunity or task
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/axonaut/src/call.ts) — `readCall`, the one reader: the account,
  the slices and the request of a call. `parts` turns its slices into parts, `execute` sends its request.
- [`src/fields.ts`](../../../plugins/axonaut/src/fields.ts) — the argument kinds, `axonautId`,
  `readArguments`.
- [`src/tools.ts`](../../../plugins/axonaut/src/tools.ts) — one spec per tool; schema, title and
  arguments derive from it.
- [`src/execute.ts`](../../../plugins/axonaut/src/execute.ts) — transport (`userApiKey` header,
  `page` header), `readMe`, discovery.

## 1. Identifiers and undeclared arguments

- **Identifiers.** One grammar, `axonautId` (`^(0|[1-9][0-9]{0,14})$`, a string or a safe
  integer), for every identifier: the account ref (a part only; Axonaut's paths never carry the
  account, the key selects it), record ids (a URL path segment), ids in a body (sent as the JSON
  number Axonaut's schemas declare), ids in a query (`company_id` of `/tickets`, `invoice_id` of
  `/payments`) and product ids nested in quotation and invoice lines. No leading zero, so the reading,
  the path and the number in a body name the same record. Free text (`search`, `name`, `city`)
  goes into the query through `URLSearchParams`, never into a path. The outcome verbs reach the
  path only as one value of a closed enum.
- **Undeclared arguments.** The executor builds every request field by field from the arguments
  the tool declares; an undeclared argument is never read, never split, never sent, so the
  plugin does not refuse it.

## 2. Edge cases

- **The account is the only boundary.** Axonaut's records are flat: a contact's company, an
  invoice's customer, a task's project are fields of the record, not segments of its path. Nothing
  binds a contact to a company, and the plugin cannot narrow a mission to one customer: a
  mission that may read the CRM reads every company of the account. Filtering a list on a company
  adds `read-crm` because the call names it, not because it confines anything.
- **`/me` answers the key itself** (`user_api_key`). `readMe` copies the user's name and e-mail
  address and the first account's id and name out of the answer and drops the rest; no tool calls
  `/me`, and discovery metadata never holds the key (tests assert it).
- **`page` is a header**, as the OpenAPI file declares it on every list used (`in: header`), not
  a query parameter. The page size is not documented.
- **Rate limit unknown.** Axonaut documents none; a 429, if any, is an `UpstreamHttpError`.
- **Invoice finality.** `invoice.post` has no draft or status field, and `invoice.get` carries a
  `number` and no status: the file does not say whether `POST /invoices` creates a draft. The
  plugin models it as a final, numbered document (the worst case).
- **What an outcome triggers.** The file says of `PATCH /quotations/{id}/accepted`: "The order is
  created automatically (contract_id), linked to the project of the quotation if any", and of
  `/refused`: "An accepted quotation (with an order) cannot be refused". It says nothing of what
  `/opportunities/{id}/won` triggers beyond closing the opportunity.
- **A CRM event of nature 2 (e-mail) is a log, not an e-mail.** `POST /events` records it; sending
  is `POST /events/{id}/send`, which no tool exposes.
- **Nothing sends a document.** Creating a quotation or an invoice does not send it in what the
  file describes; the answer carries a `public_path` and a `customer_portal_url`, links the agent
  could pass on.
- **Ticket comments.** The file does not say whether a comment is shown to or mailed to the
  customer; it is split as a team-visible write (`work-write`).
- **Booleans of `company.post`.** `is_customer` / `is_prospect` reference a schema `boolean` that
  the file declares as `type: string, enum: [true, false]`; the plugin sends JSON booleans, as for
  the other boolean fields. Not verified against Axonaut.

### Tools deliberately left out

- Sending an event as e-mail (`POST /events/{id}/send`): it mails a customer, an exfiltration path
  that needs recipient zoning first.
- Deleting a project: removes work and its time tracking; no agent need identified.
- Expenses and expense payments: supplier-side accounting, outside the CRM and sales scope.
- Payslips: HR data about employees.
- Bank accounts and bank transactions: the company's bank data.
- Suppliers, supplier contracts, order forms and supplier deliveries: the purchasing side, a
  first version keeps to sales.
- SEPA mandates and mandate signature links: they authorise debits from a customer's account.
- Document download (`/documents/{id}/download`, delivery form and order form downloads): binary
  files, not JSON.
- Product and stock writes: the catalog and the stock feed every quotation and invoice.
- Accounting codes: they change the books of the company.
- Users and workforces: the people of the company and their rights.
- Credits history: Axonaut's own billing of the account.
- Custom fields: their definitions change every form of the account.
- Delivery forms: a first version keeps to quotations and invoices.

## 3. Credential, discovery, execution, tests

- **Credential.** `api-key`, one secret field `api_key` (printable, no whitespace, 8 to 256
  characters), sent in the `userApiKey` header (the `securitySchemes.userApiKey` of the file, `in:
header`). No permission choice: the key acts as its user, with the user's rights in Axonaut, on
  the whole account; the guide recommends a dedicated user whose role matches what agents may do.
  `expiry: none`. `verify` → `GET /me` → `<fullname> · <company_name>`; no account → a
  `CredentialRefusal`.
- **Discovery.** `GET /me` → one resource, `ref` = `account[0].id`, metadata `account_id`,
  `company_name`, `user_email`. An id outside `axonautId` is an `UpstreamProtocolError`.
- **Execution.** `readCall` again, then `httpJson`. A deletion answered without content (202 for a
  company, an empty 200 otherwise) returns `{ deleted, id }`. Declines are `refusalResult` before any
  request; service failures are thrown typed.
- **Tests.** `plugin.test.ts` (kit), `sdk6.test.ts` (the split, the use cases), `refusals.test.ts`
  (every refusal of the split),
  `execute.test.ts` (requests, failures, discovery), `identifiers.test.ts` (hostile ids on both
  sides), `credential.test.ts`.

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/axonaut/src/resource-types.ts)): the
  one company file the key opens is the root, the account itself (ref: the account id `/me`
  gives, as in 5.x), and every action sits on it. Discovery lists it alone. `resolveAccount`
  reads it with the SDK's `rootResourceOf` (`ROOT_UNKNOWN` without it), so a call needs no
  `account`; one given must be that file's id, else it is refused naming no resource. Records (customers, quotes, invoices, tasks…) are no type: nobody sorts them
  by hand, an action names the kind of record.
- **Split** ([`src/parts.ts`](../../../plugins/axonaut/src/parts.ts)): `readCall` stays the one
  reader; `actionOfTouch` names the action of each record kind it reads or writes
  (`<kind>`, `<kind>[id]`, `<kind>[id].<leaf>`), and the call has one part per distinct action
  on the company file. A list narrowed to one customer also reads that customer (`read-crm`).
  A deletion keeps its 5.x layer (the record's write too): a label that held a deletion alone
  could not delete under 5.x and must not through the port. A shape no action names is
  declined, never sent.
- **Porting table** (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json)):
  every action keeps its id; the fallback `axonaut.uncategorized-write` falls (`tombe`).
- **Use cases** ([`src/demo.ts`](../../../plugins/axonaut/src/demo.ts), replayed by
  `tests/unit/sdk6.test.ts`), on a heavy month-end day of a small agency: prepare a call and log
  it (15 runs), move the pipeline (8), close a deal (3), quote a customer (4), record a quote's
  answer (3), invoice a delivery (6), match the day's transfers to unpaid invoices (5),
  onboard a customer (3), handle a ticket (10), plan project work (4), remove a duplicate
  customer with its contact, deal and task (1).
- **The rule of the margin** (lot 8, from risk model §4.6): default limit = the busy day of
  the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4), rounded up in
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300,
  400, 500… The busy day is a heavy working day, not an average one, and every action is
  reached by a use case. Templates then multiply by ×1, ×3, ×10 (Careful, Trusting,
  Autonomous). The rate ceiling is the service's speed and does not follow this rule.

| Action                                                                    | Row | Busy day | ×    | Default limit | Rate ceiling  |
| ------------------------------------------------------------------------- | --- | -------- | ---- | ------------- | ------------- |
| Read the CRM (`axonaut.read-crm`)                                         | 2   | 79       | 1.5  | 120 per day   | 30 per minute |
| Read quotes, invoices and payments (`axonaut.read-sales`)                 | 1   | 19       | 2    | 40 per day    | 30 per minute |
| Read projects, tasks and tickets (`axonaut.read-work`)                    | 1   | 32       | 2    | 80 per day    | 30 per minute |
| Read the product catalog (`axonaut.read-catalog`)                         | 1   | 8        | 2    | 20 per day    | 30 per minute |
| Create or modify companies, contacts and CRM events (`axonaut.crm-write`) | 2   | 26       | 1.5  | 40 per day    | 10 per minute |
| Create or modify opportunities (`axonaut.opportunity-write`)              | 1   | 9        | 2    | 20 per day    | 10 per minute |
| Mark an opportunity won or lost (`axonaut.opportunity-outcome`)           | 3   | 3        | 1.25 | 4 per day     | 5 per minute  |
| Create or modify tasks and tickets (`axonaut.work-write`)                 | 1   | 29       | 2    | 60 per day    | 20 per minute |
| Create a quotation (`axonaut.quotation-create`)                           | 1   | 4        | 2    | 8 per day     | 5 per minute  |
| Mark a quotation accepted or refused (`axonaut.quotation-outcome`)        | 3   | 3        | 1.25 | 4 per day     | 5 per minute  |
| Create an invoice (`axonaut.invoice-create`)                              | 4   | 6        | 1    | 6 per day     | 2 per minute  |
| Record a payment on an invoice (`axonaut.payment-record`)                 | 3   | 5        | 1.25 | 8 per day     | 5 per minute  |
| Delete a company, contact, opportunity or task (`axonaut.delete-record`)  | 4   | 4        | 1    | 4 per day     | 2 per minute  |

- **Why these margins.** Sales, work and catalog reads and the ordinary changes are row 1:
  twice the day. The CRM, read or written, is row 2 (personal data of people outside the
  company). An outcome and a payment are row 3 (reporting and the books follow them), close to
  the day. An invoice (a numbered legal document) and a deletion are row 4: the day itself,
  the Trusting and Autonomous templates giving three and ten times as much. The 5.x quotas
  (1000 reads a day) were never sized from a day of work.

## Outside the repo

- The person signs in to Axonaut as the user the agents will act as and copies the key from
  Settings (Paramètres), API, "Afficher la clé API". This menu path comes from two independent
  integration guides; Axonaut publishes no page on it and the address of that settings page is not
  known, so the guide links the sign-in page (`https://axonaut.com/en/login`). Probed 2026-11-05:
  authenticated routes live under `https://axonaut.com/business/` (`/business/dashboard` redirects
  to the sign-in page); a dozen guessed settings paths answered 404.
- Revocation: the person regenerates the key in Settings, API. Nothing is withdrawn by the gateway.
- Documentation read, 2026-11-05: Axonaut's OpenAPI 3.0 file `https://axonaut.com/api/v2/doc.json`
  (the Swagger page `https://axonaut.com/api/v2/doc` renders it): the security scheme, `/me`, and
  the paths, parameters and schemas `company.*`, `employee.*`, `opportunity.*` (with
  `opportunity.status`), `quotation.*`, `invoice.*`, `invoicePayment.*`, `project.get`, `task.*`,
  `ticket.*`, `ticketComment.post`, `event.*`, `product.get`, `date`, `boolean`. Context7's copy
  (`/websites/axonaut_api_v2_doc`) answered nothing for the API key, its header or rate limits.

## Debug

- `<field>: malformed Axonaut id` → a decimal id without sign, space or leading zero, at most 15
  digits.
- `nothing to update: …` → an update tool called with its id alone.
- `account 'N' is not selected in this mission` → the key's account is another one: check
  `account_id` in the account's metadata.
- 401 on every call → the key was regenerated in Axonaut; reconnect with the new one.

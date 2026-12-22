---
title: Brevo service — spec
status: draft
---

# Brevo service — spec

> **Status:** draft, 2026-12-01; templates added 2026-12-12. _What_ the Brevo service exposes and _why_; _how_: the
> [Brevo handbook](../handbook/services/brevo.md). Vocabulary:
> [vaubaan-gateway](./vaubaan-gateway.md) §0; risk model:
> [gateway-risk-model](./gateway-risk-model.md). The model is
> [Resend](./resend.md)'s, applied to Brevo's API: recipients sorted by labels, recipient count,
> campaign send at the highest risk.

## 0. Vision

The gateway's **email marketing and transactional** service on Brevo, **email only**: a
transactional email from a verified domain, a batch of personalised versions, contact lists and
their contacts, and email campaigns drafted, then sent under a distinct risk. As for Resend, the
model is organised around **who the email goes to** (an arbitrary address can exfiltrate anything
the agent read, irreversibly) and **how many it reaches** (a batch or a campaign multiplies one
decision). SMS, WhatsApp and every other Brevo channel are out of scope (§9); widening them is a
later decision.

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what one Brevo API key
authenticates: one Brevo account.

- **Sending domain** — a domain of the account authenticated to send from; a resource.
- **Contact list** — a named list of contacts a campaign targets; a resource.
- **Contact** — a subscriber; personal data; in zero or more lists. **Member** — a contact as a
  member of one list.
- **Campaign** — an email campaign targeting one list; a draft until sent.
- **Template** — a transactional email template (name, subject, body with placeholders) with a
  sender; the product sends it with its own key. It belongs to the domain of its sender's address.
- **Transactional email** — one email sent through the API to its recipients. **Batch** — 2 to 100
  versions of one email, each to its own recipients, in one call.
- **Recipient** — as Resend's ([resend](./resend.md) §1): who an email sent from a sending domain
  goes to, a resource under that domain named by calls and never listed, sorted by the owner's
  rules; **Unsorted** "holds every resource no rule matches and carries no rights"
  ([gateway-risk-model](./gateway-risk-model.md) §4.7).

## 2. Data model

One plane, `email`: `domain` (with the recipients of its emails, the synthetic
`recipient-count[batch]`, and `template`), `list`
(with the synthetic `member`, and `campaign` with the verb leaf `send`), `contact`, `email`.

- `domain` roots every transactional send and every template; `list` roots every campaign.
- **Contacts and email events are not confined by resource selection**: a contact risk reaches
  every contact of the account; only membership is confined to the selected lists.

## 3. Account and resources

### 3.1 Credential

One **API key** (`xkeysib-…`), pasted. An SMTP key or an MCP server key is not an API key and is
refused by Brevo.

### 3.2 Resources

One resource per sending domain (ref: the lower-cased name) and per contact list (its numeric id),
each labelled by the owner. The recipients of a domain are named by calls, never listed: one
the account does not know yet is placed "by the rules on the fields the call gives, and one no rule
matches is Unsorted" ([gateway-risk-model](./gateway-risk-model.md) §3.1). A refresh never erases
what the owner set.

### 3.3 Mission scope

- A send whose sender is not on a mission domain is refused; exact match.
- An operation naming a list or a campaign outside the mission is refused; a campaign is acted on
  only if it targets exactly the named list (§7).
- A template is acted on only if its sender is on the named mission domain; a new sender must be
  on a mission domain too (§7).
- Lists of domains, lists, campaigns and templates return only the mission's.

## 4. Who an email goes to

Resend's rules ([resend](./resend.md) §4.1), on Brevo's fields: all recipients count (`to` ∪ `cc`
∪ `bcc`, and every version's), each a part: "Several recipients: one part per recipient; each must
pass" ([gateway-risk-model](./gateway-risk-model.md) §7.5). A single send carries at most 50
recipients; more is a batch or a campaign. A batch of 2 to 100
versions emits the `batch` marker; outside those bounds it is refused.

Campaigns are not split by recipient (members are unknown at the call): reach is controlled by who may
change membership and which lists the mission selected.

## 5. Risk catalog

Ids are `brevo.<name>`.

- `read-email-events` — delivery events of transactional emails (recipient addresses: personal
  data).
- `read-domains` — sending domains.
- `read-lists` — lists and their contacts (**personal data**).
- `read-campaigns` — campaign metadata and statistics, no contact data.
- `send-from` on the sending domain, `send-to` on each recipient (§4), and `send-batch` on the
  sending domain of a batch; `send-from` never goes without `send-to`.
- `contact-write` — create a contact, add or remove members (**personal data**).
- `campaign-draft` — create a campaign draft targeting one list; nothing leaves.
- `campaign-send` — send a campaign now: bulk, irreversible, **the highest risk**.
- `read-templates` — template names, subjects and bodies; no recipient.
- `template-write` — create or change a template: nothing leaves, but every later send of it,
  the product's own included, carries the new content.
- `uncategorized-write` — the fallback; no tool reaches it.

## 6. Classification

1. Sends and templates are rooted at the sender's domain, campaigns at their list; a template
   moved to another mission domain is written on both.
2. One slice, one named risk; a campaign send ends in a `send` leaf.
3. Refused at classification: a sender missing, malformed or off the mission; a malformed or
   missing recipient; more than 50 recipients on a single send; a malformed batch; an attachment,
   a scheduled send, a template id on a send, custom headers (none is declared); a list or a
   template domain outside the mission; an update with nothing to change; an unknown tool.

## 7. Guarantees at execution

1. The call is classified again right before execution; a refused call is not sent.
2. Requests are built field by field from declared arguments.
3. Before reading or sending a campaign, the plugin reads it and declines unless it targets exactly
   the named list, with no other list or segment.
4. Before reading or changing a template, the plugin reads it and declines unless its sender's
   domain is the named mission domain.
5. Lists of domains, lists, campaigns and templates are filtered to the mission; the template
   list drops Brevo's account-wide count.

## 8. Sending to someone no rule sorts

As Resend's ([resend](./resend.md) §9): a recipient no rule matches is Unsorted, which "carries no
rights" ([gateway-risk-model](./gateway-risk-model.md) §4.7), so nothing reaches them; where a
mission may send, the rights of the labels of the domain and of its recipients set whether it runs
freely or asks first.

## 9. Out of scope

SMS, WhatsApp, push and every non-email channel; attachments; scheduled sends and campaigns;
sending a template (a send takes no template id); deleting a template; sending domains and senders
management; contact import and export; deleting contacts, lists or campaigns; Brevo's MCP server (a
key of its own, full access).

**Coupons and e-commerce** are out of scope too: coupon collections and their codes, products,
categories and orders. No tool reaches them and no permission names them; a code an email carries
is the template's text, written under `brevo.template-write` like any other content. Widening the
plugin to them is a later decision.

## 10. Open points

- **Preset budgets are provisional**, as for every service.

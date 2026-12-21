---
title: Let my agent pass on the files of my mail
status: proposed
actors: [consultant]
spec: ../spec/gateway-risk-model.md
last_reviewed: 2026-12-21
---

# Let my agent pass on the files of my mail

As a consultant, I want my agent to forward a mail with its attachments, or to attach a file
received by mail to a new mail, so that a PDF a client sent reaches a colleague or a partner
without me composing the mail in Gmail or Outlook by hand.

Backlog: after the labels refactor (SDK 6). Today, in Gmail as in Outlook, the agent can read an
attachment (`get_attachment`) and send a draft as it is, attachments kept (`send_draft`).
`create_draft` and `send_message` are plain text, and nothing forwards: a file goes out only from
a draft I prepared by hand. Outlook leaves out `forward_message`, `reply_message` and
`reply_all_message`, and `sendMail` with attachments (spec §7.2). On 2026-12-21, Gmail
`send_draft` answered `sent: true` for five prepared drafts, small PDFs attached, that are
neither in Sent nor in their thread, and a search of the mailbox finds none: this path is not
reliable until that is investigated.

The rights stay open, to settle before the code. Either a dedicated "forward from" action,
priced on the source mail's sender as well as the recipients. Or the read right on the source
mail required beside the send right to the recipients.

## Forward a mail with its attachments to the recipients I name

status: proposed
requires: account, resource, label, rule
relieves: invoices-i-send-by-hand
spec: ../spec/gateway-risk-model.md#75-gmail--one-mailbox-correspondents-sorted-by-rules
acceptance:

- In Gmail and in Outlook, a forward names the source mail and its recipients, and the mail that leaves holds the source's attachments, its subject prefixed "Fwd:" and its text quoted
- The recipients are exactly the ones the call names, never filled in from the source mail
- The forward is refused, unsent, when the source mail is larger than 7 MiB
- The audit line names the source mail and every recipient
- Without the right the call needs on the source mail, or the send right to one of the recipients, the call is refused and nothing leaves

## Attach the attachment of another mail to a new mail or draft

status: proposed
requires: account, resource, label, rule
relieves: invoices-i-send-by-hand
spec: ../spec/gateway-risk-model.md#75-gmail--one-mailbox-correspondents-sorted-by-rules
acceptance:

- In Gmail and in Outlook, `create_draft` and `send_message` take attachments named by their source mail and part, never file bytes, so the file does not pass through the agent
- The plugin builds the MIME message itself and sends it over the transport the account already uses (Gmail: IMAP and SMTP with an app password, no Gmail API)
- A message whose attachments take it over 7 MiB is refused, unsent, and says the limit
- The draft or the mail sent shows the attachment with its file name and type, as in the source mail
- Without the right the call needs on the source mail, the call is refused and nothing is drafted or sent

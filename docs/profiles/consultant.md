---
title: A consultant whose assistant works on their mail, notes and calendar
status: hypothesis
evidence:
  - ../research/2026-11-20-facade.md
  - ../research/2026-11-19-personas.md
last_reviewed: 2026-12-29
---

# A consultant whose assistant works on their mail, notes and calendar

An independent consultant, not a developer, who uses a desktop assistant. The job: the assistant
reads the mail, the calendar and the notes, prepares the weekly client recap, and never sends a mail
to a client without them. They hold the same seats as the developer (evaluator, then mission
creator) on other services; the façade gives them a journey of their own because what blocks them
differs: no terminal, no configuration file. Desk research only, and none of their services has
yet run against the real service: a few consultants trying the desktop app would validate it.
The pain of the invoices sent by hand comes from the operator's own mission on 2026-12-21, where
sending PDF invoices had to be given up; the pain of the files uploaded by hand from the
operator, blocked on 2026-12-29 uploading a video to Meta Ads, which takes it by URL only.

## Pains

- **No way to try without a terminal** — every path today starts with a container or a runtime: "I don't do Docker."
- **A mail sent to a client without me** — the assistant must never write to a client on its own.
- **A configuration file to edit** — desktop assistants expect a sign-in or a bridge, not a header pasted into a file.
- **My own Google client to create** — the calendar needs an OAuth client registered at Google, which I cannot make.
- **Services nobody ran for real** — my mail, notes and calendar have never been tried against the real service.
- **Invoices I send by hand** — the assistant cannot attach the PDF invoice to the mail, so I give up and send it myself.
- **Files I upload by hand** — the assistant cannot pass a file, a video or an image, to a tool that asks for it by URL (Meta Ads `upload_video` wants a `file_url`), so I upload it myself.

## Gains

- **The client mail stopped and shown before it leaves** — the recipient, the subject and the text, then my yes or no.
- **The recap prepared while I do something else** — the assistant reads, sorts and drafts without asking me.
- **Installed like any other app** — a signed installer on macOS or Windows, nothing else to set up.
- **Examples in my own work** — the site shows mail, notes and a calendar, not repositories.

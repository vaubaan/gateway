---
title: Screen capture
tracks:
  - apps/gateway/tests/capture/
  - apps/gateway/tests/unit/capture/
last_reviewed: 2026-12-04
---

# Screen capture — handbook

`npm run capture`: a picture of every screen of a gateway, read-only, for a review of the
interface or the material of a demo. It drives a headless Chromium over the console as one
signed-in person, on a real gateway (with that person's session) or on demo mode
([demo-mode](demo-mode.md)), and writes the pictures and an index outside the repository.

## Start here

- [`main.ts`](../../apps/gateway/tests/capture/main.ts) — the command and its options (`--origin`, `--out`, `--session-cookie`, `--storage-state`, `--demo`, `--widths`, `--themes`, `--only`, `--video`).
- [`routes.ts`](../../apps/gateway/tests/capture/routes.ts) — the pages it may open (`ROUTES`), the ones it leaves out and why (`LEFT_OUT`), the dialogs it opens (`DIALOGS`).
- [`capture.ts`](../../apps/gateway/tests/capture/capture.ts) — the read-only browser, the crawl, the passes, the index.
- [`session.ts`](../../apps/gateway/tests/capture/session.ts) — a session from a copied cookie, or a demo person signed in.

## Invariants

- **Read-only is held by the browser.** Every request but `GET`/`HEAD`, and every request to another origin, is aborted before it leaves and written in the index (column "Refused"). Service workers are blocked (no push subscription).
- **Only console pages are opened.** A link is followed only when its path matches `ROUTES`; route handlers that act on a `GET` (sign-in and OAuth callbacks, `/r/*`, downloads) never match. `routes.test.ts` holds `ROUTES` + `LEFT_OUT` against every `page.tsx` of the app: a new page fails it until listed.
- **A dialog is opened only by a button named exactly as its opener, never a submit button**, then closed with Escape.
- **No page of the console writes on a read, but one.** Checked on demo mode on 2026-12-04 by hashing every table of the store before and after full passes: identical, apart from what the gateway's own timers change meanwhile (the request sweeper deletes expired permission refusals every minute, `server/requests/sweeper.ts`; the accounts' refresh tick). The exception: the first opening ever of Settings › Notifications draws the gateway's Web Push key (`notifications.vapid` in `instance_config`, `server/notifications/vapid-keys.ts`), once per gateway. A stale account's page asks for a refresh by a `POST` (`AutoRefresh`), which the capture refuses: the page shows what is stored.
- **Nothing of the capture enters the repository or the image**: it lives under `tests/`; pictures go to `--out`, by convention `$PROJECT_DATA_DIR/screen-captures/<gateway>/<date>/`.

## Output

- One folder per pass, `<public|signed-in>-<width>-<theme>/`, one PNG per screen (full page; a dialog at window size, named `<page>--<dialog>.png`).
- `index.md` and `index.json`: per picture the page pattern, the path, the page it was linked from, the dialog, width, theme, where the browser landed (a redirect to `/login` or `/` means the person may not see it), the status, refused requests and console errors. A page that fails is listed with "not captured"; the run goes on.
- `--video`: one `.webm` per pass under `video/`, the whole pass as it ran.

## Procedures

- **On demo mode**: `DEMO_PORT=3291 npm run demo`, then `npm run capture -- --origin http://localhost:3291 --out <folder> --demo alice` (Alice is the administrator; `bob` and `carol` see less).
- **On a real gateway, signed in once by its person** (the capturing machine is headless and never sees a password or a second factor):
  1. They sign in on the gateway in Chrome or Firefox, as usual.
  2. DevTools → Application (Firefox: Storage) → Cookies → the gateway's address → `__Host-vbn_session`: copy its **value**.
  3. They put the value alone in a file and hand the file over through a private channel (on the agent platform: drop it in the conversation's data folder). Never in a chat message, a commit or a ticket.
  4. `npm run capture -- --origin https://<gateway> --out <folder> --session-cookie <file>`; the tool deletes its storage state on exit; delete the cookie file after the run.
  5. They **sign out** of that browser when the capture is done: signing out destroys the session on the server, so the copied value stops working at once. It would otherwise last the session lifetime (24 h by default, [authentication](authentication.md)).
- The capture sees what that person sees: an administrator also gets the Administration pages; a person who is not one is sent back from them (column "Landed").
- **A quick look at a few pages**: `--only /missions` (a substring of the patterns).
- **A new page or dialog**: add it to `ROUTES` or `DIALOGS` (`routes.test.ts` names a page left out).

## Traps

- The session cookie is the person's full session: anything the browser could do with it, a script could. Read-only rests on the browser's refusal above, so do not run another tool with the copied value, and keep the file readable by its owner only.
- Signing in itself writes (an audit entry, a session); the capture opens no sign-in.
- `/welcome` answers 404 on an instance that is not in local mode; `/admin/bootstrap` and `/admin/recover` show their "nothing to do" state on an installed gateway.
- Full-page pictures of long pages are tall (a few MB at 390 px); a full 1440 px pass of the demo is about 130 pictures and 35 MB.
- On a real gateway, a stale account shows "Refreshing…" in its picture (the refresh was refused).

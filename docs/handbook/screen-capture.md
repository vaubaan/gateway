---
title: Screen capture
tracks:
  - apps/gateway/tests/capture/
  - apps/gateway/tests/unit/capture/
last_reviewed: 2026-12-05
---

# Screen capture — handbook

`npm run capture`: a picture of every screen of a gateway, and of every choice it offers
(dialogs, menus, lists of options, tabs, folded sections, the steps of a form), read-only, for
a review of the interface or the material of a demo. It drives a headless Chromium over the console as one
signed-in person, on a real gateway (with that person's session) or on demo mode
([demo-mode](demo-mode.md)), and writes the pictures and an index outside the repository.

## Start here

- [`main.ts`](../../apps/gateway/tests/capture/main.ts) — the command and its options (`--origin`, `--out`, `--session-cookie`, `--storage-state`, `--demo`, `--widths`, `--themes`, `--only`, `--video`).
- [`routes.ts`](../../apps/gateway/tests/capture/routes.ts) — the pages it may open (`ROUTES`), the ones it leaves out and why (`LEFT_OUT`), the requests a page may make (`mayRequest`).
- [`capture.ts`](../../apps/gateway/tests/capture/capture.ts) — the read-only browser, the crawl, the passes, the index.
- [`controls.ts`](../../apps/gateway/tests/capture/controls.ts) — on each page, the controls it opens and the ones it never presses.
- [`session.ts`](../../apps/gateway/tests/capture/session.ts) — a session from a copied cookie, or a demo person signed in.

## Invariants

- **Read-only is held by the browser.** Every request but `GET`/`HEAD`, every request to another origin, and every `GET` that is neither a console page of `ROUTES` nor a static file (`mayRequest`) is aborted before it leaves and written in the index (column "Refused"). A button, a menu item or a form can therefore send nothing the server acts on, whatever the capture presses. Service workers are blocked (no push subscription).
- **Only console pages are opened.** A link is followed only when its path matches `ROUTES`; route handlers that act on a `GET` (sign-in and OAuth callbacks, `/r/*`, downloads) never match. `routes.test.ts` holds `ROUTES` + `LEFT_OUT` against every `page.tsx` of the app: a new page fails it until listed.
- **Controls are opened, never submitted.** On each page the capture, then reloads the page to start clean:
  - lists the options of every `<select>` and takes the list unfolded;
  - unfolds every folded section (`<details>`, a button with `aria-expanded="false"`) into one picture;
  - takes each tab, each choice of a radio group (a trust level, a service label), each filter;
  - opens each menu (`aria-haspopup="menu"`) and each of its items that is not a link;
  - presses each other `type="button"` button and keeps what appears (a dialog, a confirmation);
  - inside a dialog, takes its choices and presses the buttons of its body (the next step of a picker), at most two steps deep.
    It never presses a submit button, a button of a dialog's footer (Add, Save, Confirm, Cancel), or a button named Copy. A control already taken on a page of the same pattern is not taken again: same kind, name and options, or, for a group of choices, the same options (the trust levels of every card of a mission are taken once). Each control appears in the index's "Controls" table, with what it gave: a picture, nothing visible, another page, a refused request, or why it was left.
- **No page of the console writes on a read, but one.** Checked on demo mode on 2026-12-04 by hashing every table of the store before and after full passes: identical, apart from what the gateway's own timers change meanwhile (the request sweeper deletes expired permission refusals every minute, `server/requests/sweeper.ts`; the accounts' refresh tick). The exception: the first opening ever of Settings › Notifications draws the gateway's Web Push key (`notifications.vapid` in `instance_config`, `server/notifications/vapid-keys.ts`), once per gateway. A stale account's page asks for a refresh by a `POST` (`AutoRefresh`), which the capture refuses: the page shows what is stored.
- **Nothing of the capture enters the repository or the image**: it lives under `tests/`; pictures go to `--out`, by convention `$PROJECT_DATA_DIR/screen-captures/<gateway>/<date>/`.

- **Each page starts as a first visit.** Before every page the browser's storage is emptied and the pass's theme cookie is set again: a theme picked or a section remembered open by a control does not follow into the next pictures.
- **A page drawn with its dialog open** (Share an account) is explored through its dialog: the page behind cannot be reached.
- **A state written in the address is opened directly.** A form's result that the server puts in its redirect (`?error=` of a sign-in, `?problem=` of an answer to a request, `?done=`/`?problem=` of a plugin install, the notices of the sign-in providers' page) is a plain `GET`: a route's `states` lists those search strings, each opened once on the first path of the pattern that the person sees (not on "You do not administer this gateway"), its parameters kept in the screen's name. Only codes the page knows are listed; the codes are imported from the code that defines them when it is a plain module.

## What read-only does not reach

What only exists after the server has acted is not in the pictures; demo mode, or a person doing it by hand, shows it:

- what a form gives once sent when the server keeps it rather than writing it in the address: a notice taken once from the session (`takeNotice`: the accounts, missions, settings and administration notices), the key shown once at the end of a new mission, the result of Check now;
- the last step of a picker (Add, Save, Apply in a dialog's footer), so a new mission's cards and their trust levels are taken on an existing mission's edit page instead;
- the sign-in pages that follow a provider (code, second factor, password reset with its token), an identity provider's test, the OAuth sign-in at a service when an account is added (another origin), and a download (the setup kit's `.mcpb`, refused);
- a stale account's refresh (refused: the page shows what is stored), the browser's own windows (a push permission, a native select's list, drawn instead as a box of its options), and the desktop app.

## Output

- One folder per pass, `<public|signed-in>-<width>-<theme>/`, one PNG per screen (full page) and per control (`<page>--<kind>-<name>.png`: a dialog, a menu or a choice at window size, an unfolded page or a tab at full page).
- `index.md` and `index.json`: per picture the page pattern, the path, the page it was linked from, the control, its options, width, theme, where the browser landed (a redirect to `/login` or `/` means the person may not see it), the status, refused requests and console errors. A page that fails is listed with "not captured"; the run goes on.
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
- **A new page**: add it to `ROUTES` (`routes.test.ts` names a page left out). A new control needs nothing if it is one of the kinds above.
- **Pages only, faster**: `--pages-only` takes no control.

## Traps

- The session cookie is the person's full session: anything the browser could do with it, a script could. Read-only rests on the browser's refusal above, so do not run another tool with the copied value, and keep the file readable by its owner only.
- Signing in itself writes (an audit entry, a session); the capture opens no sign-in.
- `/welcome` answers 404 on an instance that is not in local mode; `/admin/bootstrap` and `/admin/recover` show their "nothing to do" state on an installed gateway.
- Full-page pictures of long pages are tall (a few MB at 390 px). A 1440 px light pass of the demo, controls included, is about 480 pictures, 100 MB and 30 minutes (pages alone: 130 pictures, 35 MB, 5 minutes); widths and themes multiply it.
- On a real gateway, a stale account shows "Refreshing…" in its picture (the refresh was refused).

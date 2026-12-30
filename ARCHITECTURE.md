# Architecture

How Bessel is put together, and how a change gets from a checkout to production. [CLAUDE.md](CLAUDE.md) has the commands
and working rules, [PHILOSOPHY.md](PHILOSOPHY.md) what Bessel is for, [DESIGN.md](DESIGN.md) how it looks.

## The parts

```mermaid
flowchart LR
  subgraph devices[Your devices]
    web[Web app]
    desktop[Desktop app]
    ios[iPhone app]
    monitor[Activity monitor]
    wa[WhatsApp reader]
  end
  claude[Claude] -->|/mcp| api
  web -->|/v1| api
  desktop -->|/v1| api
  ios -->|/v1| api
  monitor -->|ingest token| api
  wa -->|ingest token| api
  desktop -. installs .-> monitor & wa
  api[API] --> pg[(PostgreSQL)]
  api --> redis[(Redis)]
  redis --> worker[Worker]
  worker --> pg
  api --> files[(R2 files)]
  api & worker --> outside[Google, iCloud, banks, brokers]
```

| Path | What |
|---|---|
| `services/api` | FastAPI server, MCP server and Dramatiq worker: one codebase, one image |
| `apps/web` | The app itself: a single-page app, also bundled inside the desktop app |
| `apps/desktop` | Electron shell: terminals, git, notes, sign-ins that need a real browser, background uploads |
| `apps/ios` | Native SwiftUI app |
| `apps/landing` | Public site, on Cloudflare Pages |
| `packages/client` | TypeScript API client, generated from `services/api/openapi.json` |
| `packages/ui` | Shared components and design tokens |
| `services/monitor` | Python service that records the focused window and idle time |
| `services/whatsapp` | Go service that reads WhatsApp messages and which calls there were, and writes out voice messages on the computer it runs on; it never sends |

## Backend

### A request

Middlewares, outermost first (`app.py`): body size limit, request id and log context, CORS, minimum client version (426 to
iPhone builds too old), one database session per request, sending queued jobs, rate limits, idempotency.

- **Commit.** `DBSession` (`postgres.py`) commits before the response is sent and rolls back on any error. Jobs queued
  during a request reach Redis only after that commit. Business logic never commits; edits to calendars and contacts are
  the exception, as they must commit while holding the account's lock.
- **Idempotency** (`idempotency.py`). A write with an `Idempotency-Key` is done once; a repeat within 24 hours gets the
  first answer.
- **Errors.** `BesselError` and its kinds (`exceptions.py`) carry the status code; answers are `{error, detail}`.

| Who | How | Where |
|---|---|---|
| Apps | Auth0 access token | nearly all of `/v1` (`users/dependencies.py`, `CurrentDBUser`) |
| Monitor, WhatsApp reader | `bsl_` ingest token in `X-Api-Key`, stored hashed | `/v1/activity/batch`, `/v1/whatsapp/messages` |
| Claude | Auth0 token for the MCP address | `/mcp` (`mcp/auth.py`) |
| Google | Channel token | the calendar webhook (`calendars/push.py`) |

### Modules

Each domain in `services/api/src/api/` has `endpoints.py`, `service.py`, `repository.py` and `schemas.py`; models are
shared in `models/`. Queries live in repositories, on the base in `common/repository/base.py`. Larger domains split
further: `calendars` and `contacts` into editing, providers and push; `transactions` into names, tags, transfers, export
and parsers; `memory` into facts, events, people and search. `patterns` only computes. `mail` is described
[below](#mail).

### Data

- Records have a UUID and `created_at`, `modified_at` and `deleted_at` (`models/base.py`). Deletion is soft or real
  depending on the domain, so check the repository.
- Everything belongs to a user, by `user_id` or through its parent. `get_owned_or_404` answers 404 for another's record.
  `tests/test_isolation.py` fails when a new route isn't listed as checked between two users.
- Money is whole minor units with a currency. MCP converts to currency units; currencies are never added together.
- Secrets for outside services are encrypted before they are stored (`common/encryption.py`).
- Activity is by far the largest table. Its sums are made in SQL (`activity/repository.py`), not from loaded rows.
  After a month it keeps only the events the time per app needs: about a fifth.

### Jobs

`worker/` runs Dramatiq with three queues and a scheduler in the same container. Actors don't retry: the next scheduled
run is the retry. A calendar is also synced when Google says it changed, and any sync can be asked for.
[What runs on its own](#what-runs-on-its-own) has the times.

Avanza and Klarna aren't synced by the server: an app on the user's own device signs in and uploads what it read. The
login never leaves the device. (`POST /v1/klarna/import`, which takes one, is for desktop apps up to 0.1.72.)

### Mail

Gmail and iCloud stay the originals; Bessel keeps a copy to read and search (`mail/`).

- **Connecting** (`accounts.py`, `detect.py`): the provider is found from the address, by its mail servers when the domain
  says nothing. iCloud reuses the password of the calendar. Gmail has a sign-in of its own, since a change of password at
  Google ends every sign-in that covers mail and the calendar shouldn't stop with it.
- **What is kept**: subject, people and dates of what has been seen; the text for a year, packed and encrypted
  (`store.py`), and never for junk or trash. Older mail, attachments and texts that aren't kept are read from the provider
  when they are asked for.
- **Following** (`sync.py` reads, `apply.py` writes): Gmail tells what changed since last time; when its log doesn't reach
  back, everything is compared. Gmail counts what is asked of it, so the first year comes as headers first and the texts
  after. For iCloud each folder's counters say whether to look into it (`imap.py`). The worker does
  one job at a time, so the first year comes in pieces, newest first. All reading is done before anything is written, and
  only a complete list may remove a mail.
- **Showing**: a sender's HTML is cleaned when it is read (`html.py`) and shown in a frame without scripts, whose own rules
  fetch no pictures from the web until asked (`components/mail/mail-frame.tsx`).
- **Moving** (`moving.py`): the provider first, then the copy, and the answer says where each mail was so that it can be
  put back. Deleting is moving to the provider's trash; nothing is removed for good. The text of a mail thrown away stays
  until the night, so undoing brings back all of it. iCloud has no way to move, only to copy and then remove the original,
  in that order.
- **Sending** (`writing.py`, `sending.py`, `smtp.py`): only from the Send button; nothing under `mcp` may reach it. The
  message is built once and waits ten seconds in `mail_outgoing`, where it can be called back, then a job sends it. It is
  never sent twice: Gmail is given a draft, which it sends only once, so a lost answer is safe to try again. iCloud has
  nothing like it, so when the connection breaks after the text was handed over the mail is marked `unsure` and the user
  asked to look; before that, it is tried again for about an hour. What is being written is kept on the device
  (`components/mail/mail-drafts.ts`).
- **Files**: uploaded as they are chosen (`mail_files`, encrypted) and packed into the message when Send is pressed. They
  stay until it has been sent, so that a mail called back still has them, or for 30 days if it never is. A mail that is
  passed on brings the chosen attachments and the pictures in its text straight from the provider. If any of them can't be
  had, nothing is sent.
- The MCP mail tools still read iCloud directly (`service.py`), not the copy.

### MCP

`mcp/server.py` is a stateless server with one module per area in `mcp/tools/`. Tools share the services above and go
through `user_session`, which finds the user and commits. Money is read-only, mail is only drafted, and nothing deletes.

### Redis

Job queue, rate limits, idempotent answers, account locks, calendar change messages and small caches (weather, prices,
place names). Only keys with an expiry may be evicted, so jobs aren't lost when it fills up.

## Web app

- **Start** (`routes/_app.tsx`): Auth0, then the user's own storage, then answers kept from the last visit, then the app.
- **Pages** come from `PAGE_REGISTRY` (`components/pages.ts`), and the one showing is state in
  `components/use-active-page.ts`: a link opens its page, and the address is cleared when another is opened. The
  files in `routes/_app/` hold the pages, and the same components are widgets on the desktop canvas
  (`components/canvas/module-registry.tsx`). A page's code loads when it is opened or pointed at.
- **Data** is TanStack Query over the generated client. Changes show at once and are sent in order
  (`lib/optimistic.ts`); invalidate with the generated query keys and `{ client }`. The calendar also listens for changes
  from the server.
- **Kept on the device** (`lib/kept-queries.ts`): an allow-list of answers in IndexedDB, for a week, per user, removed at
  logout. Private kinds are left out, and so is anything a page edits and saves whole. When the latest can't be fetched,
  `OldDataNotice` says how old the page is.
- **Settings and layout** are in localStorage, per user (`lib/user-storage.ts`), not on the server.
- **Design** is held by `design-system.test.ts`, tokens in `packages/ui/src/styles/globals.css` and shared parts in
  `components/ui-kit.tsx`.

## Desktop app

The renderer is the bundled web app on `app://localhost`, sandboxed. `src/preload.ts` offers it `window.electron`, and
`src/ipc.ts` checks who calls. Features are a plain `*-core.ts` that can be tested and a thin Electron wrapper. The
content security policy (`src/csp.ts`) is what keeps other code out of the renderer, which may start programs.

- Tokens are encrypted with the system keyring. Without one, nothing is saved.
- Updates come from a public releases repository and install when the user says so. Old builds stay in use, so the API must
  keep working with them.
- It uploads Claude Code usage and Avanza data in the background, and installs the monitor and the WhatsApp reader as
  systemd user services.

## iPhone app

Each feature has an observable store over one `APIClient`, with a cache per account. New tasks, gym changes and deletes
wait in a queue on disk when there is no connection; other edits need one. HealthKit's place in the data moves only when
the server has accepted it.

The API models are generated (`scripts/generate_swift_models.py`). They accept values and list items they don't know, so a
newer server doesn't blank a screen. A job on a Mac (`apps/ios/scripts/keep_current.py`) builds and installs new versions.

## Local services

Both write to a local database first, send in batches, and move on only when the server has answered, so an outage loses
nothing. The server ignores rows it has seen.

## What runs on its own

Everything with a clock, in Swedish time. Add a line here when you add one.

**Claude**, as scheduled tasks on claude.ai that reach Bessel through `/mcp`. They are changed there, not in this
repository. Their shared rules are the note `rapportregler` in Bessel, which wins over each task's own instructions and
says which other notes to read (`regler-drom`, `regler-morgon`, and `skrivstil` before writing a mail). Each keeps its
state in a note of its own. None of them may send, pay or book.

| When | What | Leaves |
|---|---|---|
| 05:30 Nattskiftet | Answers the questions left under "For Claude", then does the tasks handed to Claude. With none of those, the first half of one it picks itself | Answers and finished work on Today, or the task back with what it needs |
| 06:30 Drömmen | Takes what else was left under "For Claude" (things to do, complaints), writes the diary, tidies memory and saves lasting facts that were found, picks the day's one thing, asks up to three questions. Sundays: searches for what has been missed | Life, and answers, the focus and questions on Today |
| 08:30 Morgonen | Says what to do today, what lies ready and what costs to miss | A short report, "Costs to miss" on Today and a notification |
| 22:02 Kvällen | Ticks off what is clearly done. Speaks only when something can't wait until morning | Usually nothing |

A task is handed over by choosing Claude on it, or by writing `@claude` in its title. Only the user can: `add_tasks` and
`update_tasks` have no such field, since a task's text may come from someone else's mail. The run takes them one at a time
with `take_assigned_task` and ends each with `prepare_work` or `hand_back_task`; the rules are in `tasks/assignment.py`.

**The worker** (`cron_trigger` in each module's `tasks.py`):

| When | What |
|---|---|
| Every minute | Ask iCloud calendars whether anything changed, and look for new mail (Gmail every other minute; an open mail page asks every ten seconds, iCloud at most every twenty) |
| Every minute | Pick up outgoing mail whose job was lost, settle what a restart cut off, and file missing copies in iCloud's Sent |
| Every 15 minutes | Sync all calendars and contacts |
| 06:00 and 18:00 | Banks (Enable Banking) |
| 07:00 | Give back tasks Claude didn't manage, while there is time to do them |
| 07:40 and 18:40 | Montrose |
| Every 6 hours | Warn about syncs that have stopped |
| At night | Clear the texts of mail that has turned a year or was thrown away, the files of mail that was sent, contacts deleted a month ago and old window titles, and activity events that then only repeat the one before |

**The computer Bessel runs on** (systemd timers in `deploy/home/systemd`; `systemctl --user list-timers 'bessel-*'` shows the
last and next run):

| When | What |
|---|---|
| Every other minute | Fetch a new version if there is one |
| 03:15 | Back up the database, uploaded files and settings, encrypted |
| The 2nd of each month, 04:45 | Restore a backup, to know that it works |

**The Mac**, every 30 minutes (`apps/ios/scripts/keep_current.py`): build the iPhone app if it changed, and install it.

**The desktop app**, while it is open: looks for a new version of itself and for what the Mac reports every 30 minutes, and
uploads Claude Code usage and Avanza data.

## From a change to production

Work happens on `master`.

1. **While working:** `scripts/check.sh` checks format, lint, types and migrations on what changed. A Stop hook runs it
   before Claude may stop, and another refuses force pushes and bare stashes.
2. **Landing:** `scripts/land.sh` merges `origin/master`, runs `check.sh --full` (affected tests, all or affected stories,
   generated clients, API compatibility), pushes, and waits for the deploy.
3. **Deploy** (`.github/workflows/deploy.yml`): runs on a push that changes what is deployed. API tests in five parts, the
   API contract and the images run side by side, then `latest` moves to the new images. The computer Bessel runs on looks
   for a new `latest` every other minute, migrates and restarts what changed, and goes back to the version before if the
   new one doesn't become healthy. `land.sh` waits for that too when run on the same computer.

The web tests, stories, desktop tests and iPhone snapshots run in step 2 only. A push that skips `land.sh` skips them.

| Workflow | When | Usually |
|---|---|---|
| Deploy | push to master that changes the API, web app or packages | 2-3 min |
| CI | pull requests, or by hand | 3 min |
| iOS | the iPhone app changes | 5-15 min, mostly waiting for a Mac |
| Deploy Landing | the landing page changes | 1 min |
| Release Desktop | a `v*` tag, made by `apps/desktop/scripts/release.mjs` | 2-4 min |

### Changing the API

Run `make clients` and commit the result. `scripts/check_api_compat.sh` compares the spec with the one that is deployed and
stops what would break installed apps. It can't see a field that stays but changes meaning.

### Running

The API, worker, web server, PostgreSQL and Redis are containers on a computer at home (`deploy/home`), reached only through
a Cloudflare Tunnel it opens itself. Its settings and secrets are files on that computer, not in the repository. The
database, the uploaded files (`api/common/file_export.py`) and the settings are copied every night, encrypted, off the
computer, and a copy is restored every month to know that it works. When the computer is off, so is Bessel. To roll back,
run the Deploy workflow from an older commit; migrations aren't undone.

## Tests

| What | How |
|---|---|
| API | pytest against real PostgreSQL and Redis. Each run has its own databases, each test rolls back. The schema is made from the models, not the migrations |
| Web logic | vitest with jsdom |
| Web looks | Every story in Chromium at 320, 390 and 1280 px, with overflow and accessibility checks. `story-coverage.test.ts` demands a story for new components |
| Desktop | vitest on the `*-core.ts` files and the wrappers with Electron mocked |
| iPhone | Unit tests, and snapshots on the iOS version they were recorded on |
| WhatsApp reader | `go test`, in the desktop release |
| Monitor | pytest, by hand |

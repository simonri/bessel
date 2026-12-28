# Bessel iOS

Native SwiftUI app (iOS 17+), light and dark. Signs in with the same Auth0 +
Google OAuth the web/desktop apps use. Tabs: Today (see below), Tasks, Calendar (a 3-day view of
the calendars connected on the desktop, with full editing), Health (Apple Health
sleep and workouts) and More (Recipes, Places, Contacts and Money); your profile opens from the avatar in
each tab's navigation bar. Contacts is the Google address book, with your tags,
the birthdays and other dates coming up, and each person's life, what you did
together and what Claude knows about them.
The Golf cart screen is off the tab bar for now.
Money (More tab) shows accounts with net worth per currency and sync problems,
transactions by month with search, an account filter and what each day came to
(a transaction's category can be changed, for everything like it too, and it says
what the shop has cost), the month summary and investment holdings. Everything
else about money, like connecting a bank, happens on the web or desktop.

Which pages get opened is counted (`App/PageVisits.swift`), under names like
`ios-today`, so what nobody uses can go.

### Today

Made for a glance, and different over the day (`Today/DayPart.swift`):

- **Day**: the one thing, what costs to miss, what's ready for you, a question,
  the calendar and due tasks in one card, what you leave for Claude, and your mood.
- **Evening**, from 20:00: how it went and what still waits for you, tonight and
  tomorrow. Nothing new to do is handed out.
- **After midnight**: first whether anything more needs you, then a line to put
  things down in, what's there when you wake up, and quietly what got done.

Someone new gets a card on top that says how a day goes, with the first task and
the calendar to add from it (`Today/StartGuide.swift`). It goes once both are there.

The one thing is done where it stands: a number to call, a page to open, a few
words to write, or work Claude prepared for it. From 20:00 until the day turns over
the card asks if it happened: yes, tomorrow, or let it go, each with Undo.

The day turns over at 05:00, not at midnight (`Clock.wakingDay`), as on the web
and in the API. Due dates, quick add and the calendar's "today" on this page go by it.

### Simulator against a local API

Debug builds accept two launch environment variables, so the Simulator can skip
Google sign-in when pointed at a local API that trusts any token:

```bash
(cd services/api && uv run python -m scripts.dev_auth_api)   # :8200, development only
SIMCTL_CHILD_BESSEL_DEBUG_TOKEN=dev \
SIMCTL_CHILD_BESSEL_API_BASE_URL=http://127.0.0.1:8200 \
  xcrun simctl launch booted com.simonri.bessel.dev
```

`BESSEL_TAB` (`today`, `tasks`, `calendar`, `health`, `more`) picks the
starting tab. None of this is compiled into Release builds.

The Xcode project is generated — `Bessel.xcodeproj` is gitignored. Source of truth
is `project.yml` (XcodeGen).

## How it looks

Pages run on made-up data from `Bessel/Previews`, in each state they can be in:
normal, empty, loading, error and long text, and Today at each time of day. The same states are used twice:

- **Previews**: open `TodayPreviews.swift`, `ContactPreviews.swift` or
  `ComponentPreviews.swift` in Xcode to see them side by side.
- **Snapshot tests** (`BesselTests/SnapshotTests.swift`) compare them with the
  pictures in `BesselTests/__Snapshots__`: on the narrowest and the largest
  iPhone, all in dark mode, which is the one that's used.

A picture that differs fails the test, and the result in Xcode shows both. When
the change is meant to be seen, record new ones, look at them, and commit them:

```bash
TEST_RUNNER_SNAPSHOT_TESTING_RECORD=failed scripts/test.sh -only-testing:BesselTests/SnapshotTests
```

`scripts/test.sh` runs all the tests, and `scripts/land.sh` runs it before pushing a
change to the app. The pictures are only compared on the iOS version they were
recorded on. CI has a newer one, so it skips them and runs the rest. To move to a new
version, change `recordedOn` in the test and record them all again.

A new page gets its states in `PreviewData` and `PreviewPages`, its previews, and
a snapshot test of the whole page. Its small parts don't need their own.

Pages that go by the real date have pictures too, only for looking at: run the snapshot
tests with `TEST_RUNNER_PICTURES=1`.

## Dev and prod apps

Two build configurations produce two separate apps that install side by side:

| Configuration | App | Bundle ID | API |
|---|---|---|---|
| Debug | Bessel Dev | `com.simonri.bessel.dev` | Mac's LAN IP (`uv run task api`) |
| Release | Bessel | `com.simonri.bessel.WQH84QWCFP` | `https://api.getbessel.com` |

Both apps are installed the same way: directly, over Wi-Fi (or USB), via
Xcode's Run button (Debug only) or `scripts/deploy.sh` (either or both —
see below). No AltStore, no `.ipa` export, no AirDrop — that whole path was
retired because it silently dropped the HealthKit entitlement (see below).

### Why the prod bundle ID looks like that

Bessel used to be free-sideloaded twice: once directly (dev) and once
re-signed by AltStore (prod), which rewrites the bundle ID it's given. When
we moved prod to direct installs to fix HealthKit (below), Apple's device-side
free-provisioning tracker already had 3 App IDs on file for this device
(dev, AltStore itself, and AltStore's rewritten prod ID) — the max — and that
tracker doesn't free a slot on uninstall, only after its own rolling ~7-day
window. So prod now reuses AltStore's old rewritten ID
(`com.simonri.bessel.WQH84QWCFP`) rather than waiting out the window to
reclaim the clean `com.simonri.bessel`. Ugly, but it's an already-registered
App ID slot, not a new one — swap it back to `com.simonri.bessel` later if
you want, once a slot frees up and AltStore is uninstalled (it's no longer
needed for Bessel at all, freeing its slot for something else).

## Setup

1. **Config** — copy `Config/Dev.example.xcconfig` → `Config/Dev.xcconfig` and
   `Config/Prod.example.xcconfig` → `Config/Prod.xcconfig`, and fill in the
   Auth0 values (same as `VITE_AUTH0_*` in `apps/web/.env`). Dev's
   `API_BASE_URL` must be reachable *from the phone* — the Mac's LAN IP, not
   localhost.
2. **Auth0 dashboard** — add both native callbacks to the application's
   *Allowed Callback URLs*:
   `com.simonri.bessel.WQH84QWCFP://<AUTH0_DOMAIN>/ios/com.simonri.bessel.WQH84QWCFP/callback`,
   `com.simonri.bessel.dev://<AUTH0_DOMAIN>/ios/com.simonri.bessel.dev/callback`
3. **Generate + open**:
   ```bash
   cd apps/ios
   xcodegen generate    # brew install xcodegen
   open Bessel.xcodeproj
   ```
4. **Phone (one-time)** — sign your Apple ID into Xcode (Settings → Accounts),
   plug the iPhone in once to pair, enable Developer Mode
   (Settings → Privacy & Security → Developer Mode), then Run. On first launch,
   trust the certificate under Settings → General → VPN & Device Management.

## Running without a paid Apple Developer account

Free "Personal Team" signing is used (team `WQH84QWCFP` in `project.yml`). The
constraints:

- The signature **expires after 7 days** — the app stops launching (data is kept).
  Reinstalling from the same team resets the clock and preserves data.
- Max **3 sideloaded apps** per device, max **10 bundle IDs per rolling week**
  (keep bundle IDs stable — see "Why the prod bundle ID looks like that" above).
  The 3-app tracker is historical, not live: uninstalling an app does **not**
  free its slot before the rolling window rolls over.
- No paid capabilities: **no push notifications** (APNs), App Groups, iCloud,
  Sign in with Apple, or universal links. Custom URL schemes, Keychain (own app),
  and local notifications all work — which is why auth uses the
  `com.simonri.bessel.WQH84QWCFP://` scheme rather than universal links.
  HealthKit *does* work on a free Personal Team — it only failed when prod was
  distributed through AltStore (below), which doesn't provision the capability.

### Ship a new prod build

```bash
make ios-deploy-prod
# or: CONFIGS=Release apps/ios/scripts/deploy.sh  (make ios-deploy does dev and prod)
```

Direct-installs over Wi-Fi (or USB) via `xcodebuild -allowProvisioningUpdates`
+ `xcrun devicectl`, same as the dev app. Requires the phone on the same
network (or plugged in) and Xcode's Apple ID session still valid.

We used to distribute prod through AltStore instead, so its 7-day signature
could refresh in the background without opening Xcode. That was dropped: **AltStore
re-signs the `.ipa` with its own App ID and doesn't provision capabilities it
doesn't already know about**, so the entitlements requested in
`Bessel.entitlements` (HealthKit) got silently dropped, crashing the app the
first time it touched a HealthKit API — even though the local build's
signature correctly embedded them. If you ever see "Missing entitlement" on
an installed app again, suspect whatever signed it isn't reading this
project's entitlements — same failure mode, different cause.

### Keeping the phone current

`scripts/keep_current.py` runs on the Mac every half hour. It pulls master and,
when the app's code has changed or the 7-day signature has less than 3 days
left, builds the prod app and installs it. Set it up once, from a checkout with
`Config/` filled in:

```bash
apps/ios/scripts/keep_current.py install
```

It works in a checkout of its own, `~/.local/share/bessel/ios/source`, so the
usual one can be on any branch. Beside it are `status.json` (how it went) and
`log`. It needs the Mac awake and logged in, the phone on the same Wi-Fi, and
the Apple ID session in Xcode, which wants a new login every month or two. A
locked phone is asked again every minute until it is unlocked.

To see it in the desktop app (Settings - About, with a notification when it
needs you) and start it from there, let that computer SSH to the Mac, for
instance over Tailscale, and write `{"host": "user@mac"}` to
`~/.config/bessel/ios.json` on it.

## Architecture

- `Bessel/Auth` — Auth0 authorization-code + PKCE via `ASWebAuthenticationSession`
  (native analog of the desktop app's loopback flow). Access/refresh tokens live
  in the Keychain; the API client attaches `Authorization: Bearer` and force-
  refreshes once on 401, mirroring the web client interceptor.
- `Bessel/API` — thin `URLSession` client for the FastAPI backend (`/v1/...`).
  `API/Generated/APIModels.swift` holds every request and response type,
  generated from `services/api/openapi.json` by `make clients`
  (`scripts/generate_swift_models.py`); never edit it by hand. Each feature
  names the types it uses with typealiases (`TaskItem = API.TaskSchema`) and
  adds its own behaviour in extensions. The models read values a build
  doesn't know (enums fall back to `.unknown`, lists skip items they can't
  decode), and PATCH bodies hold double optionals: nil leaves a field out,
  `.some(nil)` sends an explicit null.
- `Bessel/Tasks` — an observable store and the Today, Board and Done views (complete, reopen,
  create, edit, delete, reorder, project filter, done-list paging).
- `Bessel/Support/Theme.swift` — the web's light and dark palettes
  (`packages/ui/src/styles/globals.css`) converted oklch → sRGB, following the
  system appearance.

Not implemented yet: creating recurring tasks from the form (recurring tasks
created on web display and complete correctly, spawning the next instance),
cross-column drag on the board (use the status field in the edit sheet), and
the other dashboard modules.

# Race storage and server API

## Local setup

Node.js 22+ is sufficient. No new dependencies are used. From `web/`, `node server.js`
starts the racing game at `/` without any credentials. The old `/race-test` link
redirects to `/`. Only one game tab should control the hardware at a time.

Use the team's existing Supabase project for storage. For a new empty database,
run `supabase/migrations/001_racing.sql`, then
`supabase/migrations/002_allow_positive_rules_versions.sql` in its SQL editor.
If `001_racing.sql` is already applied, run the pending `002` migration once. It
allows positive rules versions and preserves existing race records. Apply it
before deploying a rules version above 1. The app does not run migrations at startup.

Copy `web/.env.example` to `web/.env`, which is already ignored by Git. Set
`SUPABASE_URL` to the HTTPS project URL and `SUPABASE_SECRET_KEY` to a server secret
key. The module also accepts a legacy service-role JWT in that same variable.
Never use a browser/public key for this module. Never put the secret in frontend
code, HTML, URLs, logs, or source control. The static-file server serves the
existing browser entry points and intended assets under `web/public/` at `/assets/`.
It does not serve the whole `web/` directory. Keep server modules, environment
files, and credentials outside the public directory. See the
[asset contract](game-interface.md#public-frontend-assets).

Private storage and result validation modules are in `web/backend/`. Shared game
modules are in `web/game/`; tests are in `web/tests/`. Only the named browser
module routes expose game code. There is no general static route for `backend/`,
`tests/`, or the web root. The page is `web/public/index.html`, served at `/`,
and `web/public/race.js` remains available at `/race.js`.

Run from `web/`:

```sh
node --env-file=.env server.js
```

The `.env` file is not loaded by plain `node server.js`. Hosted environment variables
work without a file. See [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)
and [Data API security](https://supabase.com/docs/guides/api/securing-your-api).

## Schema

| Table | Fields |
| --- | --- |
| `races` | `id` UUID primary key, `track_id`, `rules_version`, `winner` (1 or 2), `elapsed_time`, `submission_hash`, `completed_at` |
| `race_players` | `race_id`, `player_id`, `name`, `completed_laps`, nullable `finish_time`, nullable `best_lap_time`, `lap_times` array |

Times are seconds, stored as double precision numbers. The server validates totals
with a one-microsecond floating-point tolerance. Race completion time is the
database's first successful save timestamp in UTC, not an untrusted browser clock.
During an outage, it can be later than the actual finish. No other browser
timestamps are stored. The unfinished player's finish time is SQL NULL. Its best
lap is also NULL if it completed no laps. Names are display labels, not verified
accounts or stable identities. The same person/name can have multiple race entries.

Row level security (database access rules) is enabled. Public `anon` and
`authenticated` roles have no access. Only the Node server's privileged service
role can insert/read records and call `submit_race`. The leaderboard view uses
the caller's permissions. The Node API, not the browser, accesses Supabase.

`submit_race` saves the race and both players in one database transaction: all
three records save, or none do. The race ID primary key prevents duplicates across
concurrent requests, processes, and restarts. A SHA-256 hash of the normalized
submission distinguishes an identical retry from conflicting data. It is a
duplicate check, not a signature or evidence that a result is honest.

The leaderboard ranks completed three-lap finishes for the active track and rules
version. History lists both players in each race, newest first, across rules
versions. Both views read the same saved records. See
[track versioning](game-interface.md#shared-track-geometry) for how to version a
change to playable geometry or rules.

## HTTP endpoints

| Endpoint | Request | Success | Errors |
| --- | --- | --- | --- |
| `POST /data` | Existing plain-text `JOY:first:second` | Current READY/PLAY/OVER reply plus newline | 400 malformed/over 64 bytes; production 401 without gateway token |
| `GET /state` | None | Existing positions/directions/presses/connected plus `ageMs` | Production authentication required |
| `POST /command` | `READY` or a [race stage](protocol.md#website-to-board) | `OK` plus newline | 400 invalid; production 401/403 |
| `POST /results` | JSON, maximum 8192 bytes | 201 new; 200 identical retry | 400 invalid; 409 conflicting ID; 413 too large; 415 non-JSON; 503 storage unavailable |
| `GET /history?limit=20` | Integer limit 1–100 | `{ "entries": [...] }`, newest saved first | 400 bad limit; 503 storage unavailable |
| `GET /leaderboard?limit=10` | Integer limit 1–100 | `{ "entries": [...] }` | 400 bad limit; 503 storage unavailable |
| `GET /health` | None, public | `{ "ok": true, "persistenceConfigured": false }` | Does not probe database connectivity |

Unexpected server errors return 500 with `INTERNAL_ERROR`. Database errors are
sanitized; SQL, connection details, and keys are not returned. Supabase requests
time out after five seconds. Database configuration is reported by health only as
a boolean; this is not a database readiness guarantee.

Result payload example:

```json
{
  "raceId": "12345678-1234-4234-8234-123456789abc",
  "trackId": "lab-loop-v1",
  "rulesVersion": 2,
  "winner": 1,
  "elapsedTime": 71,
  "players": [
    {"id":1,"name":"Alice","completedLaps":3,"finishTime":63,"bestLapTime":20,"lapTimes":[21,22,20]},
    {"id":2,"name":"Bob","completedLaps":3,"finishTime":71,"bestLapTime":22,"lapTimes":[22,24,25]}
  ]
}
```

Player records must be in ID order (1, 2). Names are trimmed, 1–40 characters, with
control/format characters rejected. Times must be finite positive numbers, at
most one day. Lap count and lap-time length must match; best lap must match the
minimum. Each three-lap finish time matches that player's lap sum. The earlier
finisher wins, with player 1 winning an exact tie. The second player has up to 30
seconds after the winner. A player who times out has a null finish time. The race
elapsed time is the second finish time or the 30-second deadline. The game
provides the values for the UI to submit.

The server also accepts results from version 1 tabs left open during deployment.
Those races end at the winner's finish time. The other player's finish time
must be null. The server keeps version 1 on the saved result and on retries.

201/200 returns `{ "raceId": "...", "duplicate": false }` (true for a retry).
503 returns `{ "error": "STORAGE_UNAVAILABLE" }`. The server does not pretend to
persist results in memory, queue offline races, or silently discard them. Keep the
captured ID and payload and retry after restoring service. The page keeps failed
results from earlier races until they are saved. Keep the tab open while any
results are unsaved.

History entries contain `raceId`, `completedAt`, `winner`, and two `players` with
their `id`, `name`, and nullable `finishTime`. The browser displays a null finish
time as Did not finish.

Leaderboard entries have `race_id`, `track_id`, `rules_version`, `completed_at`,
`player_id`, `player_name`, `finish_time`, and `best_lap_time`.

## Production access and hardware coordination

Deploy one Render Node Web Service from the published project branch. In Render,
set the root directory to `web`, the start command to `node server.js`, and the
health check path to `/health`. The server uses Render's `PORT`. Apply migration
`002_allow_positive_rules_versions.sql` to the team Supabase database before a
rules-version-2 deploy.

Set these values in the Render service environment:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV=production` | Enables production access checks. |
| `OPERATOR_USER`, `OPERATOR_PASSWORD` | The shared operator login for the browser and History. |
| `APP_ORIGIN` | The exact Render HTTPS origin, without a path or trailing slash. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Server-side connection to the team's Supabase project. |
| `HARDWARE_TOKEN` | A private token shared by Render and the ESP32 bridge. |

Copy `esp32/bridge/secrets.example.h` to the ignored `secrets.h`. Set the Wi-Fi
credentials, `SERVER_URL` to the Render HTTPS URL ending in `/data`,
`HARDWARE_TOKEN` to the server's value, and `SERVER_ROOT_CA` to the PEM root
certificate for the Render hostname's certificate chain. The ESP32 synchronizes
its clock for the certificate check and sends the token in the
`X-Hardware-Token` header. Keep the actual settings private and out of the repo.
Browsers use the operator login and send race results to the same-origin server.

In production, verify that the operator can sign in and load the page. Then
connect both physical boards, wait for the status to show Connected, complete a
race, and reload History to check the stored winner and finish times. See the
[hardware checklist](hardware_test.md) for the countdown and reconnect checks.

## Trust and verification limits

Browser simulation cannot guarantee cheat-proof scores. An authenticated operator
can still fabricate a plausible result. Validation, authentication, and duplicate
protection reduce mistakes and casual access; they do not prove that a race was
played. Competitive score verification would need a trusted simulation or replay
validation, which is outside this term project's current scope.

## Verification evidence

These checks have different scopes:

| Check | Evidence and limits |
| --- | --- |
| Rally interface and rules version 2 | `node --test` from `web/`: 105 passed. The Edge laptop-size check verified countdown and winner replies, automatic save, retry, and History after reload using simulated joystick messages and storage. |
| Firmware checks | The STM32 target built with the STM32CubeIDE compiler. Host simulations covered STM32 feedback and ESP32 message and HTTPS configuration logic. The ESP32 board build and physical Render race are pending. |
| Automated Node tests, 2026-12-05 | `node --test` from `web/`: 88 passed, 0 failed, 0 skipped. Includes asset traversal/link protection, active-version query filtering, and independent joystick mappings, alongside the existing tests. Supabase is mocked; no live database or real board is exercised. |
| Local JavaScript coverage, 2026-12-05 | Node 22.18.0 native coverage: 98.72% lines, 94.32% branches, 94.83% functions across all seven production JavaScript files, including `race.js`. Test sources are excluded from statistics. LCOV is generated locally in ignored `web/coverage/lcov.info`; no Sonar settings or CI workflows changed. |
| Asset path hardening, 2026-12-05 | Filesystem paths are built from directory entries, not URL text. Two added tests verify rejection of links to public directories and invalid/linked asset roots. The public-directory-link test returned 200 before the fix and now returns 404; normal nested assets remain available. No Sonar findings are suppressed. |
| Directory reorganization check, 2026-12-05 | The same 86 tests and coverage results pass with tests in `web/tests/`. A local `node server.js` process serves `/`, all four existing browser script URLs, and `/assets/race.js`; backend, test, and environment paths return 404. Game/frontend source contents are unchanged; backend modules change only their game import paths. A fresh real-browser smoke check remains pending. |
| Earlier manual live smoke check, 2026-12-05 | The user finished a race, the page reported a successful save, and a read of `/leaderboard` found the same race ID with the expected winner and times. This verifies that save/read path for that race. It was separate from the automated suite. |
| Database source review | The migration wraps a race and both player inserts in one database function transaction, and uses a primary key plus submission hash for retries. This is a review of the intended schema, not a live rollback/concurrency test. |
| Physical hardware | Not performed. Firmware behavior is described from source; LED/buzzer output, joystick feel, and network timing still need the boards. |

The 2026-12-05 live save check used the earlier race rules. Verify version 2 saves,
the History readback, and board feedback together using the Render release check.

## Remaining teammate work

| Owner | Remaining verification or integration |
| --- | --- |
| Hardware | Test both joystick assignments, connection status, countdown lights, start and winner beeps, and Wi-Fi reconnect. [Hardware checklist](hardware_test.md) |
| Deployment | Configure the Render service and operator credentials, then run the complete hardware race over HTTPS. |
| Database owner | Apply migration `002` and verify the newest race appears in History after reload. |

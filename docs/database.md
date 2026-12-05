# Race storage and server API

## Local setup

Node.js 22+ is sufficient. No new dependencies are used. From `web/`, `node server.js`
starts the racing game at `/` without any credentials. The old `/race-test` link
redirects to `/`. Only one game tab should control the hardware at a time.

For storage, create a Supabase project separately. Run
`supabase/migrations/001_racing.sql` once in its SQL editor. This file is the initial
schema and migration; there is no separate duplicate schema file to keep in sync.
It creates two tables, one view, and one database function. Database setup is not
performed automatically by server startup and was not applied to a live project
as part of this implementation.

Copy `web/.env.example` to `web/.env`, which is already ignored by Git. Set
`SUPABASE_URL` to the HTTPS project URL and `SUPABASE_SECRET_KEY` to a server secret
key. The module also accepts a legacy service-role JWT in that same variable.
Never use a browser/public key for this module. Never put the secret in frontend
code, HTML, URLs, logs, or source control. The static-file server only serves an
explicit list of browser assets; server modules and environment files are private.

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

The `race_leaderboard` view includes completed three-lap finishes. The API orders
them by finish time, best lap, saved timestamp, then race ID. Only the winner
finishes under the current immediate-end rule. Unfinished players are stored but
excluded from the leaderboard. Track/rules IDs are included so future versions can
be kept separate. The current API accepts only the shipped track/rules version.

## HTTP endpoints

| Endpoint | Request | Success | Errors |
| --- | --- | --- | --- |
| `POST /data` | Existing plain-text `JOY:first:second` | Current READY/PLAY/OVER reply plus newline | 400 malformed/over 64 bytes; production 401 without gateway token |
| `GET /state` | None | Existing positions/directions/presses/connected plus `ageMs` | Production authentication required |
| `POST /command` | `READY`, `PLAY:0` through `PLAY:999`, or `OVER:0` through `OVER:999` | `OK` plus newline | 400 invalid; production 401/403 |
| `POST /results` | JSON, maximum 8192 bytes | 201 new; 200 identical retry | 400 invalid; 409 conflicting ID; 413 too large; 415 non-JSON; 503 storage unavailable |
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
  "rulesVersion": 1,
  "winner": 1,
  "elapsedTime": 63,
  "players": [
    {"id":1,"name":"Alice","completedLaps":3,"finishTime":63,"bestLapTime":20,"lapTimes":[21,22,20]},
    {"id":2,"name":"Bob","completedLaps":2,"finishTime":null,"bestLapTime":24,"lapTimes":[24,25]}
  ]
}
```

Player records must be in ID order (1, 2). Names are trimmed, 1–40 characters, with
control/format characters rejected. Times must be finite positive numbers, at
most one day. Lap count and lap-time length must match; best lap must match the
minimum; completed lap totals cannot exceed elapsed time. Only the winner may
have three laps and a finish time. Its lap sum, finish time, and elapsed time must
match. The game helper produces this structure; the UI should not calculate it.

201/200 returns `{ "raceId": "...", "duplicate": false }` (true for a retry).
503 returns `{ "error": "STORAGE_UNAVAILABLE" }`. The server does not pretend to
persist results in memory, queue offline races, or silently discard them. Keep the
captured ID and payload and retry after restoring service. The racing page
keeps them only while its finished race remains open. A reload/reset loses that
unsaved result.

Leaderboard entries have `race_id`, `track_id`, `rules_version`, `completed_at`,
`player_id`, `player_name`, `finish_time`, and `best_lap_time`.

## Production access and hardware coordination

This remains one Node Web Service. No deployment has been performed. A teammate
can use `node web/server.js` from the repository root, or `node server.js` with
`web/` as the service root. The server uses `PORT` with a local fallback of 3000.

Set `NODE_ENV=production`, `OPERATOR_USER`, `OPERATOR_PASSWORD`, and `APP_ORIGIN`
(the exact public HTTPS origin, without a trailing slash). Startup fails if those
production settings are missing or the origin is not HTTPS. The browser prompts
for HTTP Basic authentication on the page. The browser then sends those credentials
on same-origin requests. Use a strong unique password and HTTPS on the public
service; Basic authentication is not encrypted by itself. TLS termination belongs
to Render or the deployment gateway. Do not expose the Node port directly as a
public plain-HTTP endpoint. The app has no CORS permission for other origins and
rejects cross-origin browser writes. `/health` remains public. The main racing
page and `/race.js` require authentication in production. The old `/race-test`
link redirects to `/` after authentication. The removed development assets are
no longer served.

Production `/data` is disabled unless `HARDWARE_TOKEN` is set and a matching
`X-Hardware-Token` header is sent. Operator credentials do not authorize `/data`.
Secrets in URL query strings are not accepted as authentication.

The current ESP32 sends neither this header nor browser credentials, and uses
`WiFiClient`, not a configured certificate-verifying HTTPS client. It therefore
continues working unchanged with the local development server but cannot connect
directly to the protected public service. Merely changing `SERVER_URL` to HTTPS
has not been established to work and must not be presented as a verified solution.

Coordinate one of these paths with the hardware/deployment team:

- Use a trusted local gateway reachable only on the lab network. It forwards only
  `/data` over verified HTTPS and adds the hardware token from its own environment.
  The ESP32's server address then points to that gateway. Do not expose the local
  unauthenticated listener publicly. A gateway is not included in this repository.
- Agree on a future firmware update for verified HTTPS and a request header. That
  requires team approval and physical testing. No firmware source was changed here.

Do not disable production protection to make the old bridge work over the public
internet. Normal local testing needs no authentication or firmware changes.

## Trust and verification limits

Browser simulation cannot guarantee cheat-proof scores. An authenticated operator
can still fabricate a plausible result. Validation, authentication, and duplicate
protection reduce mistakes and casual access; they do not prove that a race was
played. Competitive score verification would need a trusted simulation or replay
validation, which is outside this term project's current scope.

Automated tests mock Supabase and exercise its request/error behavior. Apply the
migration to a test project separately, submit a race twice, try a conflicting
retry, check both player records and leaderboard order, and confirm public keys
cannot access tables/functions. Live database and physical hardware checks remain
separate from these automated tests.

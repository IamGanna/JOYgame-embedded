# Racing integration contract

The main `/` page runs the two-player rally game and shows saved race history.
The renderer uses the shared road boundaries, checkpoints, and car state. The old
`/race-test` link redirects to `/`. No packages need to be installed.

## Frontend ownership

The frontend uses `web/public/index.html`, `web/public/race.css`, and
`web/public/race.js`. Keep markup and browser bindings in sync if a control or
canvas ID changes.

`web/game/game.js`, `web/game/track.js`, and `web/game/controller.js` remain shared
logic owned by the game/backend developer. Draw snapshots instead of recalculating movement,
collisions, checkpoints, or winners in the renderer. Agree on track changes before
changing the shared geometry or the result API's accepted track version.

`web/server.js`, `web/backend/results.js`, `web/backend/supabase.js`, and the SQL
migration belong to the backend/database work. STM32 and ESP32 firmware belong
to the hardware team.

All automated tests live in `web/tests/`. Keep test fixtures and private backend
code outside `web/public/`. `web/server.js`, `.env`, and `.env.example` stay at the
web root; moving modules does not change the server startup command.

## Run locally

Use Node.js 22 or newer. In `web/`, run:

```sh
node server.js
node --test
```

Open `http://localhost:3000/`. Supabase and authentication are optional
locally. Without database settings, the automatic save reports storage unavailable
and racing still works. Configure persistence using [database.md](database.md).

Keep only one game tab active. Tabs share the hardware state and `/command`.
This server supports one local two-player game, not separate rooms
or network multiplayer. Browser clients do not share a race simulation.

## Load the modules

Use ordinary scripts in this order (or `defer` on all of them):

```html
<script src="/track.js"></script>
<script src="/game.js"></script>
<script src="/controller.js"></script>
```

They expose `RacingTrack`, `RacingGame`, and `RacingController`. They also support
Node `require()` for testing. These are not ES-module `import` exports. No DOM,
canvas, timers, or network operations run inside these three modules.

These public URLs map explicitly to `web/game/track.js`, `web/game/game.js`, and
`web/game/controller.js`. Use the URLs above in the browser, not disk paths such
as `/game/game.js`. Tests in `web/tests/` import them with paths such as
`require('../game/game.js')`. The renderer at `web/public/race.js` still loads as
`/race.js` after the three shared scripts.

```js
const game = RacingGame.createGame();
const controller = RacingController.createController();
const track = RacingTrack.TRACK;

game.startGame(); // READY -> COUNTDOWN
const state = game.updateGame(1 / 60, [
  { throttle: 1, brake: 0, steer: -0.4 },
  { throttle: 0, brake: 1, steer: 0 },
]);
// Draw state.players using the exact track above.
```

## Public frontend assets

Put new public files in `web/public/`. The server exposes that directory at
`/assets/` for the supported asset types below. Its `index.html` is served only
at `/`; `/race.js` maps to its `race.js`. The server does not expose the rest of
`web/` as a directory. For example:

```text
web/public/styles/game.css       -> /assets/styles/game.css
web/public/scripts/view.mjs      -> /assets/scripts/view.mjs
web/public/images/car.png        -> /assets/images/car.png
web/public/fonts/racing.woff2    -> /assets/fonts/racing.woff2
```

Reference them from `web/public/index.html` with root-relative URLs:

```html
<link rel="stylesheet" href="/assets/styles/game.css">
<script type="module" src="/assets/scripts/view.mjs"></script>
```

Inside CSS, `url('../images/car.png')` resolves relative to the CSS file. Inside
an ES module, `import './drawing.mjs'` resolves relative to that module. Load the
shared ordinary scripts above first if your renderer uses their browser globals.
Existing `/race.js`, `/track.js`, `/game.js`, and `/controller.js` URLs still work.

Supported extensions: `css`, `js`, `mjs`, `json`, `png`, `jpg`, `jpeg`, `gif`,
`webp`, `avif`, `svg`, `ico`, `woff`, `woff2`, `ttf`, `otf`, `mp3`, `ogg`, `wav`.
Use letters, digits, underscores, hyphens, and dots in filenames and folder names;
each name must start with a letter, digit, underscore, or hyphen. Spaces, dotfiles,
directory listings, other extensions, and all symlinks/junctions are rejected,
including links to another location inside `public/`. The public root itself
must also be a real directory. Use actual files and folders with exact matching
names. URL parts select entries returned by directory listings; they are not
joined directly into filesystem paths. New assets are available without a server
restart. Asset URLs support query strings such as `?v=2`.

Everything placed here must be intended for browser download. Keep `.env`,
credentials, server modules, tests, and database scripts outside `web/public/`.
This directory is for team-controlled deployment assets, not untrusted uploads.
The server cannot identify a secret copied into an otherwise allowed public file.
Production assets require the same operator authentication as the page.

## Game methods and rules

| Method | Behavior |
| --- | --- |
| `createGame({ track } = {})` | Creates an independent game. Copies custom track data. Defaults to `TRACK`. |
| `game.startGame()` | Starts the six-second countdown from READY: 3, 2 and 1 last two seconds each. Otherwise does nothing. |
| `game.updateGame(deltaTime, inputs)` | Advances by seconds and returns a snapshot. Inputs are indexed player 1, then player 2. |
| `game.getGameState()` | Returns a new snapshot. Changing it does not change the game. |
| `game.resetGame()` | Clears cars, timing, progress, and winner; returns a READY snapshot. |
| `game.getRaceResult(raceId, names)` | Builds a submission from FINISHED state. Throws earlier. Names default to Player 1 and Player 2. |
| `RacingGame.hardwareCommand(state, raceId)` | Returns `READY` or the current [board stage](protocol.md#website-to-board). |
| `RacingGame.countdownNumber(state)` | Returns the countdown number to show, 3, 2 or 1. `state.countdown` itself is in seconds. |

Inputs contain `throttle` and `brake` as numbers 0 or 1; `steer` is a number from
-1 (left) to +1 (right). Missing/invalid controls are neutral. Steering is clamped.
Brake takes priority over throttle. Brake first stops forward movement, then
reverses while held. Neutral input applies friction. Cars steer while moving;
reverse movement reverses steering response. Positive heading rotates clockwise.

Simulation uses fixed 1/120-second steps and accumulates partial frames. Large
updates are capped at 0.25 seconds to avoid a jump after tab suspension. Never
pass milliseconds. Negative or non-finite deltas throw. Race time is simulation
time, excludes the countdown, and is not a trusted real-world stopwatch.

Pass gate 1, 2, 3, then gate 0 in the forward direction for each valid lap. Crossing
the finish early, driving backwards across a gate, or skipping a gate earns no
lap. Gate crossings use the car center. They are interpolated within a simulation
step for lap timing. The first third-lap finish decides the winner. That car
stops and lets the other car pass while the second player gets up to 30 seconds
to finish. An exact crossing-time tie uses the lower player ID. A player who times
out keeps a null finish time and appears as Did not finish.

Cars collide as circles. A wall hit restores the previous valid position and
reduces speed to one quarter. Car-to-car hits separate cars and halve their speeds.
The collision radius is exposed in state; render it when diagnosing collisions.
Physics constants are exported as `RacingGame.PHYSICS` in track units per second.

## State format

Example just after the countdown (numbers rounded here for readability):

```json
{
  "phase": "PLAYING",
  "trackId": "lab-loop-v1",
  "rulesVersion": 2,
  "lapsToWin": 3,
  "countdown": 0,
  "elapsedTime": 0,
  "winner": null,
  "finishTimeRemaining": null,
  "players": [
    {
      "id": 1, "x": 340, "y": 100, "angle": 0, "speed": 0, "radius": 12,
      "completedLaps": 0, "currentLap": 1,
      "lapTimes": [], "bestLapTime": null, "finishTime": null,
      "lapStartedAt": 0, "currentLapTime": 0,
      "nextCheckpoint": 1, "checkpointProgress": 0,
      "position": 1, "collided": false
    },
    {
      "id": 2, "x": 340, "y": 150, "angle": 0, "speed": 0, "radius": 12,
      "completedLaps": 0, "currentLap": 1,
      "lapTimes": [], "bestLapTime": null, "finishTime": null,
      "lapStartedAt": 0, "currentLapTime": 0,
      "nextCheckpoint": 1, "checkpointProgress": 0,
      "position": 2, "collided": false
    }
  ]
}
```

Phases are `READY`, `COUNTDOWN`, `PLAYING`, `FINISHED`. The winner appears while
`PLAYING` as soon as the first car finishes. `finishTimeRemaining` is the number
of seconds left for the other driver, or null outside that window. `FINISHED`
means both cars finished or the window expired. Players remain in ID order.
`position` is rank 1 or 2. Ranking uses completed laps, ordered checkpoint progress,
then distance to the next gate center. It is a simple estimate between gates;
winner determination always uses the finish crossing, never this estimate.

All time fields use seconds. Best/finish times are null until available.
`currentLap` stays at 3 after finishing. `checkpointProgress` is the number of
non-finish gates passed this lap. It resets after a lap. `currentLapTime` resets
after intermediate laps and keeps the last lap's duration for finishers. `collided` means a
collision occurred during the last update; it is suitable for temporary feedback.

## Shared track geometry

`TRACK` is frozen data. Draw it directly; do not recreate its boundaries by eye.
To replace it, provide a new object to `createGame({ track: customTrack })` and
render that same object. Add or change geometry in `web/game/track.js` for the team.

| Field | Format |
| --- | --- |
| `id` | Versioned string. Change it when geometry changes. |
| `width`, `height` | Logical drawing dimensions; default 800 x 600. |
| `outer` | Simple closed polygon as `[[x,y], ...]`, without repeating its first vertex. |
| `inner` | One simple closed island polygon, entirely inside outer. |
| `starts` | Exactly two `{x,y,angle}` objects, on the road and at least two car radii apart. |
| `checkpoints` | Ordered array of `{a:[x,y], b:[x,y], normal:[nx,ny]}`. Index 0 is the finish. |

The road is inside `outer` and outside `inner`. Circle clearance from every edge
is checked by `RacingTrack.onRoad(track,x,y,radius)`. The polygons must have at
least three vertices, no repeated adjacent points, no self-intersections, and a
road wide enough for cars. Winding direction does not matter. The module supports
one island; extra obstacles are outside this initial track format.

Gate endpoints must be distinct, span the road, and lie on a line perpendicular
to a nonzero `normal`. The normal points in the allowed direction. Every legal
route around the island must cross every gate. Keep gates farther apart than one
maximum-speed simulation step (about 1.84 units). Put starting positions before
gate 0, heading toward gate 1 along the circuit. The default course runs clockwise.
Track design is trusted configuration, not a general-purpose geometry editor.

Origin is the top left. `x` increases right, `y` down. Heading 0 faces right;
`Math.PI / 2` faces down. Use `cos(angle)` and `sin(angle)` for the heading vector.
Scale the whole drawing uniformly to fit the screen. Do not scale simulation data.

The result API accepts `lab-loop-v1` with the current rules version (2) and
keeps accepting version 1 results from tabs left open during an update. Changing
playable geometry, starts, or gates requires a new `TRACK.id` in `web/game/track.js`.
Changing physics or race rules requires a new `RULES_VERSION` in `web/game/game.js`,
also exposed as `RacingGame.RULES_VERSION`. Apply the `002` database migration
before deploying a rules version above 1. Rendering-only changes such as colors
or uniform display scaling do not require a new version.

Result validation and leaderboard filtering both use the shared track and
current rules version.
The leaderboard selects only the active track and rules version before ordering
and limiting results. Historical records stay in the database but are not mixed
into the active leaderboard. Custom tracks passed only to `createGame()` remain
local experiments until the team updates the shared track used by the server.

## Controller interface

```js
const controller = RacingController.createController({
  staleAfterMs: 1000,
  joystickOf: [0, 1],
  meanings: [{}, {}]
});
```

`joystickOf[playerIndex]` selects physical joystick 0 or 1. Use `[1,0]` if assignment
is swapped. `meanings[playerIndex]` can contain learned mappings such as
`{LEFT:'UP', RIGHT:'DOWN', UP:'RIGHT', DOWN:'LEFT'}`. Before the first race, while the
board is connected, the page calibrates: the first joystick pressed belongs to player 1,
then each player pushes up, down, left and right when asked. Each push must last 200 ms.
The page then recreates the controller with the learned assignment and mappings. It keeps
them until the page reloads. The Start button is hidden during the calibration; Enter skips it.

Mappings are independent for each player, even when assignments are swapped.
Keys are the raw direction reported by the board; values are the desired game
direction. Unspecified directions retain their original meaning. Example only:

```js
const calibrated = RacingController.createController({
  joystickOf: [1, 0], // Player 1 uses physical joystick 2; player 2 uses joystick 1.
  meanings: [
    { LEFT: 'UP', RIGHT: 'DOWN', UP: 'RIGHT', DOWN: 'LEFT' },
    { LEFT: 'DOWN', RIGHT: 'UP', UP: 'LEFT', DOWN: 'RIGHT' },
  ],
});
```

Measure each physical joystick's raw directions through `/state` before choosing
these values. Keep CENTER and PRESS unchanged. Supply the mappings when creating
the controller; recreate it if calibration changes. Mapping selection, storage,
and any calibration screen belong to the frontend teammate. No firmware or
protocol change is needed for this directional mapping.

| Method | Use |
| --- | --- |
| `keyDown(event.code)` | Records a key. Returns true if handled. Ignore keydown in text fields. |
| `keyUp(event.code)` | Releases a key. |
| `clearKeyboard()` | Clears held keys and pending keyboard starts. Call on window blur. |
| `acceptHardware(state, performance.now())` | Validates `/state`, records current positions, and detects new press counts. Returns false on bad/disconnected/stale data. |
| `disconnect()` | Clears hardware input and pending hardware starts. Call on failed polling. |
| `getInputs(performance.now())` | Returns two controls; automatically expires stale hardware. |
| `consumeStart()` | Returns a pending start/restart request once, then clears it. |

Poll `/state` sequentially, about every 20–50 ms, with a request timeout. Pass the
whole response, including `ageMs`. Never use `directions` for racing. A disconnected
server must call `disconnect()`. Hardware expires after 1000 ms by default, even
if polling stops or the server's five-second `connected` flag is still true.
The first response/reconnection establishes press-counter baselines; old presses
are not replayed. A fresh press after that baseline requests a start.

Mapping: UP = throttle, DOWN = brake/reverse, LEFT/RIGHT = steering, CENTER/PRESS =
neutral movement. PRESS requests start/restart through press counters. Keyboard:
player 1 WASD, player 2 arrow keys, Enter start/restart. Held keyboard controls
override hardware for that player only. Multiple keyboard keys work together;
opposite steering keys cancel. The firmware sends only one direction per joystick,
so players accelerate, then coast and steer. Future analog X/Y messages could
permit acceleration and steering together, but need team agreement and firmware
changes. This implementation does not change firmware or add such messages.

## Frame loop and lifecycle

```js
let previous = null;
function frame(now) {
  const inputs = controller.getInputs(performance.now()); // Match the polling clock.
  if (controller.consumeStart()) {
    const phase = game.getGameState().phase;
    if (phase === 'READY' || phase === 'FINISHED') {
      game.resetGame();
      // Allocate a new race ID and capture player names here.
      game.startGame();
    }
  }
  const dt = previous === null ? 0 : (now - previous) / 1000;
  previous = now;
  const state = game.updateGame(document.hidden ? 0 : dt, inputs);
  render(track, state); // Teammate implements rendering, not game rules.
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

Add key listeners, polling, blur handling, and visibility handling. On tab
visibility change, clear input and set `previous = null`; the next frame should
not advance hidden time. See `web/public/race.js` for a complete working example.

Send `RacingGame.hardwareCommand(state, raceId)` to `/command` when it changes in the
visible tab. Pause reports while hidden and resend the current command on return.
Send one request at a time and retry failures. An occasional repeat allows
recovery after server restart. Keep reporting separate from the frame loop.
`/command` accepts `READY` to reset the board display.

The server serves the page and `/race.js` in development and production. Production
requires operator authentication; see [database.md](database.md).

Before starting, check that each trimmed player name has 1 to 40 characters and
contains no invisible formatting or control characters. Show errors at the name
field so the player can correct them before racing.

At FINISHED, automatically capture `game.getRaceResult(raceId, names)` and POST it as JSON to
`/results`. A UUID identifies one race, not a player. Use `crypto.randomUUID()` on
localhost or HTTPS; the racing page has a `getRandomValues()` fallback for LAN HTTP.
Keep the identical ID and payload when retrying. Generate a new ID only for a new
race. Render player names with `textContent`, not `innerHTML`.

## Saving results and reading history

The frontend can call these functions from an async event handler with
`try`/`catch`, and show any error without stopping the game loop:

```js
async function saveRace(result) {
  const response = await fetch('/results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(result),
    signal: AbortSignal.timeout(7000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'SAVE_FAILED');
  return body; // { raceId, duplicate }
}

async function readHistory(limit = 20) {
  const response = await fetch(`/history?limit=${limit}`, {
    signal: AbortSignal.timeout(7000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'HISTORY_FAILED');
  return body.entries;
}
```

Capture the result once at FINISHED, before resetting the game or changing names.
Retry that exact payload after a failed or timed-out save: the server may have
saved it even if the reply was lost. A new save returns 201; an identical retry
returns 200 with `duplicate: true`; conflicting contents for one ID return 409.
Without database settings, the storage endpoints return 503. Keep the race page
open until a pending result is saved or retried.

History limits are integers from 1 to 100. Entries carry the race ID, save date,
winner, both names, and both finish times. History includes older versions. The
separate `/leaderboard` endpoint ranks finish times for the current track and rules.

On the production site, browser requests use the operator authentication already
established when opening the page. No Supabase key belongs in these functions.

## Development checks

1. Start: confirm the six-second countdown (3, 2, 1), then independent movement with
   WASD and arrows. Hold acceleration and steering together on the keyboard.
2. Release acceleration: confirm coasting. Hold brake: stop, then reverse.
3. Hit an outside wall, the island, and the other car. Inspect collision indicators
   and the collision circles. Confirm cars stay on the road and separate.
4. Cross FINISH before gate 1: no lap. Reverse over a gate: no progress. Drive
   gates 1, 2, 3, FINISH: one lap and a lap time.
5. Complete three laps. Confirm the winner is announced immediately. Finish with
   the other car within 30 seconds, then confirm both finish times in History.
   Repeat and let the window expire to check Did not finish and automatic saving.
6. Reset/restart: confirm progress, speed, timing, and winner clear.
7. Disconnect hardware or stop the server: stale hardware goes neutral. Keyboard
   simulation remains usable. Switch away from the window: held keys clear.
8. Without database credentials, the automatic save shows an error and offers Retry.
   With storage configured, retry a failed save and confirm a single history row.

Automated tests exercise real simulation laps, collisions, input, browser script
wiring, endpoint validation, production access, and mocked database requests.
The browser tests execute scripts against a simulated DOM; they do not verify
visual layout in a real browser. The earlier manual live Supabase save/read check
is separate from these tests. Physical hardware remains unverified. See
[database.md](database.md#verification-evidence) for the evidence and remaining
manual checks.

## Local coverage

Passing tests and measuring coverage are separate operations. Node.js 22 has a
built-in coverage reporter; no package installation is needed. From the
repository root, run these commands (the long test command is one line):

```sh
node -e "require('node:fs').mkdirSync('web/coverage', {recursive: true})"
node --test --experimental-test-coverage --test-coverage-exclude=web/tests/** --test-reporter=spec --test-reporter-destination=stdout --test-reporter=lcov --test-reporter-destination=web/coverage/lcov.info
```

This runs all tests, prints their results and coverage summary, and writes an
LCOV coverage report to `web/coverage/lcov.info`. Generated reports are ignored by
Git. Run from the repository root so report source paths include `web/`. Node
automatically discovers all `*.test.js` files in `web/tests/`. Only that test
directory is excluded from coverage statistics; all tests still run.
The browser harness uses absolute script filenames so coverage includes
`web/public/race.js`, `web/game/*.js`, `web/backend/*.js`, and `web/server.js`.
After a move, regenerate the report; an older report retains the old source paths.
This measures the JavaScript exercised by Node tests, including the simulated
browser; it does not measure firmware or
prove real-browser layout or physical hardware behavior.

No report generation/import configuration or repository CI workflows existed at
review time. Test success alone therefore does not populate Sonar coverage.
Sonar Automatic Analysis cannot import coverage. The project owner should check
its analysis method; a future, separately approved CI-based analysis would need
to generate LCOV before scanning and set
`sonar.javascript.lcov.reportPaths=web/coverage/lcov.info`. Automatic Analysis
would also need to be disabled for that switch. This handoff generates coverage
locally only and changes no workflow, Sonar setting, or quality threshold.
See [Node test coverage](https://nodejs.org/download/release/v22.18.0/docs/api/test.html#collecting-code-coverage)
and [Sonar JavaScript coverage](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage).

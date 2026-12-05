# Board-Website Message Format

The STM32 sends each message to the ESP32 by UART (a two-wire serial connection).
The ESP32 forwards it over Wi-Fi as an HTTP POST to `/data`. The reply goes back
the same way. Each board message is one line of plain text ending with `\n`.

The racing game uses the existing firmware messages. No STM32 or ESP32 firmware
changes or extra board messages are included.

## Board to website

The board sends the next message as soon as it gets a reply:

`JOY:<joystick 1>:<joystick 2>`, for example `JOY:LEFT:CENTER`.

| Position | Racing control |
| --- | --- |
| `UP` | Accelerate |
| `DOWN` | Brake, then reverse while held |
| `LEFT`, `RIGHT` | Steer |
| `CENTER` | Neutral input; the car coasts and slows |
| `PRESS` | Request start, or restart after the race finishes |

The page reads each joystick's **current position** for continuous control. The
main page assigns joystick 1 to player 1 and joystick 2 to player 2. There is no
assignment or calibration wizard. The controller can accept assignment and
calibration mappings from a future frontend.

Only one direction can be sent at a time. Players accelerate and then coast while
steering. An analog X/Y protocol could allow simultaneous acceleration and
steering, but requires a future team decision and firmware changes.

## Website to board

The website answers every valid board message with the latest race state. It
repeats that state until it changes, so a lost reply does no harm.

| Race phase | Reply | What the board does |
| --- | --- | --- |
| READY | `READY` | LED off |
| COUNTDOWN or PLAYING | `PLAY:<score>` | Blue LED. A changed nonzero PLAY reply causes a green flash and one short beep |
| FINISHED | `OVER:<score>` | Red LED and three beeps |
| Invalid message | `ERROR` | No state change |

The score is the **total completed laps from both cars**, using the existing
PLAY/OVER message format. It is at most 5: the winner has 3 laps and the unfinished
player has at most 2. The first player to finish three valid laps ends the race.
Cars must cross gates 1, 2, 3, then FINISH in order and in the forward direction.

The winning lap sends OVER directly, so it uses the end-of-race signal instead
of a separate green flash. The board observes total-score changes, not individual
lap events. If both cars complete a non-winning lap before the next board reply,
the score can jump by two and the firmware produces only one flash/beep. Repeated
identical replies do not trigger another sound. The protocol carries neither a
player ID for each lap nor separate checkpoint/collision events.

The LED and buzzer descriptions reflect the existing firmware behavior, not a
claim of physical verification. Its buzzer delays can briefly delay input messages.
The end-of-race sequence blocks joystick reading for about 900 ms in the current
STM32 code; test its timing around restart before changing input timeouts. Any
firmware change to play sounds while continuing input reads belongs to the
hardware team.
If the ESP32 cannot reach the website, it answers `NO WIFI` or `NO SERVER` itself.
The board then keeps showing its last state.

## Example session

These are selected messages from a race; intermediate messages are omitted.

```text
board   -> JOY:CENTER:CENTER
website -> READY
board   -> JOY:PRESS:CENTER
website -> READY
board   -> JOY:CENTER:CENTER
website -> PLAY:0
board   -> JOY:UP:LEFT
website -> PLAY:1
board   -> JOY:CENTER:CENTER
website -> OVER:3
```

The PRESS response can still be READY because the page starts the countdown and
posts the updated command after observing that press.

## Web page to server

The main racing page at `/` polls `/state` sequentially, with a 50 ms pause between
requests. The response preserves the existing fields:

- `positions`: the current position of each joystick.
- `directions`: the last non-center direction, retained for response compatibility.
  Racing does not use this field.
- `presses`: cumulative press counters; holding PRESS increments a counter only once.
- `connected`: whether valid hardware data arrived within the last five seconds.
- `ageMs`: milliseconds since the last valid message, or null before any message.

After five seconds with no valid message, positions become CENTER and directions
clear. Press counters remain cumulative. Invalid messages do not refresh input.
The racing controller has a shorter one-second stale-input timeout by default.
It also clears input immediately if polling fails. The first response after page
load or reconnection establishes press-counter baselines, so an old press is not
replayed. Press again after the page connects to start a race.

The page sends `READY`, `PLAY:<score>`, and `OVER:<score>` to `/command`.
`RacingGame.hardwareCommand(state)` builds these commands from the simulation.
Send requests sequentially and retry failures to avoid an old command arriving
after a new one during normal operation. After a timeout, retry the latest state;
serial requests alone do not guarantee ordering across delayed/lost connections.
READY is also sent when the race is reset. Startup and timer invocations handle
background promise errors, and the next poll/report is scheduled even if a task
fails. Expected network errors leave the browser simulation running.

Keyboard controls are WASD for player 1, arrow keys for player 2, and Enter to
start/restart. Keyboard input can accelerate and steer at the same time.

For protected public hosting, `/data` requires an `X-Hardware-Token` header supplied
by a trusted gateway. The existing ESP32 does not send it. Local development stays
compatible without authentication. See [database.md](database.md) for HTTPS and
hardware-team coordination. No secret URL tokens or new UART messages are used.

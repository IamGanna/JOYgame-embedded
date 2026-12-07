# Board and website messages

The STM32 NUCLEO-F411RE and ESP32-S3 exchange newline-terminated text at
115200 baud over their wired serial connection (UART). The ESP32 forwards joystick
messages to the web server at `POST /data`. On Render it uses HTTPS, verifies the
site certificate, and sends the configured `X-Hardware-Token`.

## Board to website

The board sends `JOY:<joystick 1>:<joystick 2>`, for example `JOY:UP:LEFT`.
Before the first race, the page asks which joystick is player 1 and learns each
joystick's directions. See [game-interface.md](game-interface.md#controller-interface).

| Position | Racing control |
| --- | --- |
| `UP` | Accelerate |
| `DOWN` | Brake, then reverse while held |
| `LEFT`, `RIGHT` | Steer |
| `CENTER` | Coast |
| `PRESS` | Request start or restart after the race ends |

The board reports one direction per joystick. Accelerate, then coast while
steering. For keyboard play, use WASD for player 1 and the arrow keys for
player 2. Enter requests a start or restart.

## Website to board

The server answers each valid joystick message with its latest display state.
Each race uses a unique ID, so repeated replies for the same race do not replay
the buzzer.

| Reply | Physical feedback |
| --- | --- |
| `READY` | LED off |
| `RACE:<race-id>:3` | Red, blinking, and one short beep |
| `RACE:<race-id>:2` | Blue, blinking, and one short beep |
| `RACE:<race-id>:1` | Green, blinking, and one short beep |
| `RACE:<race-id>:GO` | Green and one longer start beep |
| `RACE:<race-id>:WIN1` or `WIN2` | Green and one winner beep while the other driver can still finish |
| `RACE:<race-id>:END1` or `END2` | Green, with the winner beep if the board missed the earlier winner reply |

Each countdown number lasts two seconds. For example, a complete start reply is
`RACE:12345678-1234-4234-8234-123456789abc:GO`. The LED stays green until
the page goes back to READY or starts another countdown. Network delay can
delay a display change, so confirm the full sequence on the demo Wi-Fi.

## Browser and server

- The page polls `GET /state` for current positions, cumulative press counters,
  and `ageMs`, the time since the last valid board message. A fresh board sample
  shows Connected. An unavailable or stale response clears joystick input.
- The first valid response after connection sets the press-counter baseline.
  Press a joystick once the page shows Connected to start.
- The visible race page posts the current display state to `/command` using
  `RacingGame.hardwareCommand(state, raceId)`. Reports are serial and refresh
  periodically. A hidden tab pauses reports and resends its current state when
  visible. After five seconds without a report, the server returns READY to the
  board. Resuming the same stage restores the LED without replaying its beep.
  Keep one game tab active per board setup.
- The production board endpoint uses the hardware token. The browser uses the
  operator login. See [deployment setup](database.md#production-access-and-hardware-coordination).

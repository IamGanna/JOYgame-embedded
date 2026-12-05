# Hardware Test

This standalone test checks that each module works and is wired correctly.
The checklist below describes manual work to perform, not completed test results.

The code is in `hardware/Project/Core/Src/hw_test.c`. To run it, change `game_run` to `hw_test_run` in both places in `main.c`. Right now `main.c` runs the game, which the full test below checks.

## What is tested

| Module | What the test does |
|--------|--------------------|
| KY-016 3-color LED | Lights red, then green, then blue, half a second each |
| KY-006 passive buzzer | Beeps for half a second after the LED |
| Two KY-023 joysticks | Reads left/right (`X`), up/down (`Y`) and the press (`SW`) 10 times a second |

## What you need

- The NUCLEO-F411RE and its USB cable.
- Two joysticks, the LED, the buzzer and jumper wires.
- STM32CubeIDE.
- A serial monitor (a tool that shows the text the board sends). CubeIDE has one built in, or use PuTTY.

## What to check

The serial monitor shows one line 10 times a second, for example:

```
X1=2051 Y1=2030 SW1=0 X2=2023 Y2=2025 SW2=0
```

`X` and `Y` go from 0 (0V) to 4095 (3.3V), and are about 2048 in the center. `SW` is 1 while you press the joystick. The number is the player.

| Module | How to check | Pass if | Result |
|--------|--------------|---------|--------|
| KY-016 | Watch the LED after reset | Red, green, blue, in that order | |
| KY-006 | Listen after the LED | One short low beep (500 Hz) | |
| KY-023 | Push left, then right | `X` goes near 4095, then near 0 | |
| KY-023 | Push up, then down | `Y` goes near 0, then near 4095 | |
| KY-023 | Press the joystick, then do all three checks with the other one | `SW` changes to 1 | |

Write "pass" or "fail" in the Result column.

## If something fails

| Problem | Likely cause |
|---------|--------------|
| A color is missing | That wire is loose or on the wrong pin |
| Colors are in the wrong order | R, G and B wires are swapped |
| No beep | Buzzer S wire is loose or on the wrong pin |
| `X` or `Y` stays at 0 or 4095 | The GND or 3.3V wire of the joystick is loose |
| `X` or `Y` moves by itself | The VRx or VRy wire is loose |
| No text in the serial monitor | Wrong COM port or wrong baud rate |

# Full Test: Boards and Web Page

This test checks the whole racing game: each joystick controls its own car, and
the LED and buzzer react to completed laps and the end of the race. These are
manual checks to perform; physical hardware operation has not been verified by
the automated tests.

| Part | Code |
|------|------|
| STM32 | `hardware/Project/Core/Src/game.c` |
| ESP32 | `esp32/bridge/` |
| Server | `web/server.js` |
| Web page | `web/public/index.html` |
| Rules of the game | `web/game/game.js` |
| Shared track | `web/game/track.js` |
| Controller mapping | `web/game/controller.js` |
| Rendering and browser input | `web/public/race.js` |

## What you need

- Both boards, each with its own USB cable. The cables must be able to carry data.
- Two KY-023 modules, and the KY-006 and KY-016 modules, wired as in [wire.md](wire.md).
- 3 jumper wires between the boards. See "Board to website link" in [wire.md](wire.md).
- STM32CubeIDE.
- Arduino IDE with the "esp32 by Espressif Systems" board package.
- Node.js (runs the server).
- A 2.4 GHz Wi-Fi network, for example a phone hotspot. The PC and the ESP32 must both be able to reach each other on it.

## Steps

1. Unplug both boards. Connect the 3 wires, then plug both boards in.
2. Connect the PC to the Wi-Fi network.
3. In a terminal, run `ipconfig`. Find "IPv4 Address" under the Wi-Fi adapter. This is your PC's address on the network. It can change when you reconnect.
4. In `esp32/bridge/`, copy `secrets.example.h` to `secrets.h`. Put in the Wi-Fi name, the password and your PC's address.
5. In the `web/` folder, run `node server.js`. If Windows asks about the firewall, allow both private and public networks.
6. Open `esp32/bridge/bridge.ino` in Arduino IDE. In Tools > Board, choose "ESP32S3 Dev Module". In Tools > Port, choose the ESP32's COM port. If the cable is in the ESP32-S3's own USB port (not one labelled UART or COM), set Tools > USB CDC On Boot to "Enabled".
7. Click Upload.
8. In STM32CubeIDE, click Run to upload the STM32 code.
9. Open http://localhost:3000 in a browser on the PC.
10. To see the messages, open a serial monitor on the STM32's COM port at 115200 baud.

To check the server and the rules without any board, run `node --test` in the `web/`
folder. You can also play with the keyboard: WASD for player 1, arrow keys for
player 2, and Enter to start or restart after finishing. No database credentials
are needed to race locally.

## What to check

| Where | Pass if | Result |
|-------|---------|--------|
| Web page | The page shows JOY Racing and "Hardware connected" | |
| Press either joystick after the page connects | The LED turns blue. The page counts down from 3, then both cars can move | |
| Push joystick 1, then joystick 2 | Each controls only its assigned player (1, then 2) | |
| Push UP, then let go and push LEFT or RIGHT | The car accelerates, then coasts while steering | |
| Hold DOWN | The car brakes to a stop, then reverses | |
| Return to CENTER | Input becomes neutral and the car gradually slows | |
| Hit a wall or the other car | The car slows and stays on the road; the race continues | |
| Cross FINISH before gates 1, 2, and 3 | No lap is awarded | |
| Complete a non-winning lap, then let the updated PLAY score reach the board | Lap count increases, with a green flash and one short beep | |
| Complete three valid laps | The page shows the winner. The LED turns red, with three beeps | |
| Press either joystick after finishing | A new countdown starts and lap/timing state resets | |
| Disconnect the bridge while accelerating | Hardware input becomes neutral after the stale-input timeout | |

The winning lap uses OVER and the end-of-race signal directly. The shared LED and
buzzer report total lap changes, not separate player events. Two laps completed
before one board reply can produce a single flash/beep. The firmware waits while
playing sounds, so check joystick responsiveness and restart timing on the boards.
Do not mark those checks complete from the Node tests alone.

The page uses fixed assignments and the wiring's default directions. It does not
run a calibration wizard. If a direction is wrong, check joystick orientation,
wiring, and the positions reported by `/state`. The controller supports calibrated
mappings for a future frontend; see [game-interface.md](game-interface.md).

The current protocol sends one direction at a time, so a joystick cannot accelerate
and steer simultaneously. For protected public hosting, coordinate HTTPS and the
hardware gateway with the team; see [database.md](database.md). Local tests keep
using the existing firmware and `/data` endpoint.

The earlier live Supabase smoke check saved one completed race and found it in the
leaderboard; it did not use or verify these physical modules. Automated database
tests use mocks. See [database.md](database.md#verification-evidence) for the exact
scope and remaining database checks.

## If something fails

The STM32 serial monitor shows what went wrong:

| Message | Likely cause |
|---------|--------------|
| `no reply from ESP32` | TX and RX are swapped, a wire is loose, GND is not connected, or the ESP32 has no power |
| `NO WIFI` | Wrong name or password, or the Wi-Fi is 5 GHz |
| `NO SERVER` | The server is not running, the PC's address is wrong, or the firewall blocks Node.js |
| `ERROR` | The server got a message it does not know. A loose wire can damage the message |
| `NOT FOUND` | `SERVER_URL` does not end with `/data` |

Other problems:

| Problem | Likely cause |
|---------|--------------|
| No COM port | The cable only charges, or you need the board's other USB port |
| ESP32 upload fails | Hold the BOOT button, press and release RESET, let go of BOOT, then upload again. Press RESET once after the upload |
| ESP32 serial monitor is empty | It only prints when the STM32 sends something. Also check "USB CDC On Boot" |

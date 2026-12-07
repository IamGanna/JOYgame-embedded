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

Use this test to verify two independent joysticks, countdown lights, start and
winner sounds, and automatic saving on Render. Record the physical results here.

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
- A laptop and a 2.4 GHz Wi-Fi network with Internet access for the ESP32.
- The deployed Render URL and operator login, plus the board's hardware token
  and the issuing root certificate for the Render hostname.

## Steps

1. Unplug both boards. Connect the 3 wires, then plug both boards in.
2. Prepare the [Render service and Supabase](database.md#production-access-and-hardware-coordination).
3. Copy `esp32/bridge/secrets.example.h` to `secrets.h`. Set the Wi-Fi name and
   password, the HTTPS URL ending in `/data`, the hardware token, and the root certificate.
4. Open `esp32/bridge/bridge.ino` in Arduino IDE. Choose **ESP32S3 Dev Module**,
   select the ESP32 COM port, and upload. Enable **USB CDC On Boot** if you use
   the ESP32-S3 native USB port for serial output.
5. Upload the STM32 firmware from STM32CubeIDE.
6. Open the Render HTTPS site on the laptop, sign in, and wait for the board
   status to show Connected. The STM32's USB serial monitor runs at 115200 baud.

For a local bench check, start `node server.js` in `web/` and use the laptop's
LAN address, such as `http://192.168.1.10:3000/data`, in the ESP32 configuration.
The laptop and bridge need to reach each other on the LAN. Open
`http://localhost:3000` on the laptop. The local bench check can run without
Supabase and does not replace the Render check. Run `node --test` in `web/` for
automated checks. Keyboard control uses WASD, arrow keys, and Enter.

## What to check

| Where | Pass if | Result |
|-------|---------|--------|
| Web page | The Render page shows a connected board after fresh STM32 input arrives | |
| Press one joystick after the page connects | This joystick is player 1. The page asks player 1 to push UP | |
| Do each push the page asks for, and let go after each one | After 4 pushes of each player, the page says Ready | |
| Press either joystick | The LED blinks red at 3, blue at 2, and green at 1, two seconds each, with a short beep at each number. It stays green during the race. A longer beep sounds at GO | |
| Push each joystick | Each controls only its own player, in the direction pushed | |
| Push UP, then let go and push LEFT or RIGHT | The car accelerates, then coasts while steering | |
| Hold DOWN | The car brakes to a stop, then reverses | |
| Return to CENTER | Input becomes neutral and the car gradually slows | |
| Hit a wall or the other car | The car slows and stays on the road; the race continues | |
| Cross FINISH before gates 1, 2, and 3 | No lap is awarded | |
| Complete a non-winning lap | The lap count increases. The buzzer stays quiet | |
| Complete three valid laps | The page shows the winner and the buzzer sounds once. The other car can finish within 30 seconds | |
| Complete the race, then reload the site | History contains one result with the winner and each finish time. A player who timed out shows Did not finish | |
| Press either joystick after finishing | A new countdown starts and lap/timing state resets | |
| Disconnect, then reconnect the bridge | Board status changes, input goes neutral, and a fresh press works after reconnect | |

If a car turns the wrong way, reload the page and do the calibration again. If the
page keeps saying "let go of the joystick" while nobody touches it, a wire of that
joystick is loose. See [game-interface.md](game-interface.md#controller-interface).

The joysticks report one direction at a time. To turn, build speed and then steer
while coasting. Check responsiveness on the actual demo Wi-Fi. A bench test
against localhost does not establish Render timing.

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
| `NO TIME` | The ESP32 is waiting for Internet time before checking the HTTPS certificate |
| `BAD CONFIG` | Check the URL and the HTTPS token and root-certificate settings |
| `NO SERVER` | Check the URL, Render service, root certificate, and hardware token. For LAN testing also check the laptop address and firewall |
| `ERROR` | The server got a message it does not know. A loose wire can damage the message |
| `NOT FOUND` | `SERVER_URL` does not end with `/data` |

Other problems:

| Problem | Likely cause |
|---------|--------------|
| No COM port | The cable only charges, or you need the board's other USB port |
| ESP32 upload fails | Hold the BOOT button, press and release RESET, let go of BOOT, then upload again. Press RESET once after the upload |
| ESP32 serial monitor is empty | It only prints when the STM32 sends something. Also check "USB CDC On Boot" |

# Hardware Test

This test checks that each module works and is wired correctly, before we write the real program.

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

This test checks the whole game: each joystick steers its own snake on the web page, and the LED and the buzzer react to the game.

| Part | Code |
|------|------|
| STM32 | `hardware/Project/Core/Src/game.c` |
| ESP32 | `esp32/bridge/` |
| Server | `web/server.js` |
| Web page | `web/index.html` |
| Rules of the game | `web/snake.js` |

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

To check the server and the rules without any board, run `node --test` in the `web/` folder. You can also play with the keyboard while the joysticks are not connected: arrow keys for player 1, W, A, S, D for player 2, and Enter to start.

## What to check

| Where | Pass if | Result |
|-------|---------|--------|
| Web page | "Joysticks" says connected | |
| Press one joystick after the page opens | This joystick is now player 1. The page asks player 1 to push up | |
| Do each push the page asks for, and let go after each one | After 4 pushes of each player, the page says "Press a joystick to start" | |
| Press either joystick again | The LED turns blue. The page counts down from 3, then both snakes start | |
| Push each joystick | Only its own snake turns, in the same direction | |
| Eat the red food | Green flash and one short beep | |
| One player hits a wall or themselves | That player is out, and the other keeps playing | |
| Both players are out | The page shows the winner. The LED turns red, with three beeps | |

If the snake turns the wrong way, refresh the page and do the pushes again. If the page keeps saying "let go of the joystick" while nobody touches it, a wire of that joystick is loose.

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

# Hardware Test

This test checks that each module works and is wired correctly, before we write the real program.

The code is in `hardware/Project/Core/Src/hw_test.c`. To run it, change `lie_detector_run` to `hw_test_run` in both places in `main.c`. Right now `main.c` runs the lie detector program, which the full test below checks.

## What is tested

| Module | What the test does |
|--------|--------------------|
| KY-016 3-color LED | Lights red, then green, then blue, half a second each |
| KY-006 passive buzzer | Beeps for half a second after the LED |
| KY-039 heartbeat sensor | Reads the analog signal (`HB`) 10 times a second |
| KY-036 touch sensor | Reads the analog signal (`AO`) and the digital signal (`DO`) 10 times a second |

## What you need

- The NUCLEO-F411RE and its USB cable.
- The four modules and jumper wires.
- STM32CubeIDE.
- A serial monitor (a tool that shows the text the board sends). CubeIDE has one built in, or use PuTTY.

## What to check

The serial monitor shows one line 10 times a second, for example:

```
HB=2051 AO=1730 DO=0
```

`HB` and `AO` go from 0 (0V) to 4095 (3.3V). `DO` is 0 or 1.

| Module | How to check | Pass if | Result |
|--------|--------------|---------|--------|
| KY-016 | Watch the LED after reset | Red, green, blue, in that order | |
| KY-006 | Listen after the LED | One short low beep (500 Hz) | |
| KY-039 | Put your finger between the LED and the sensor | `HB` changes, and moves a little with your pulse | |
| KY-036 | Touch the metal tip | `AO` changes and `DO` flips between 0 and 1 | |

Write "pass" or "fail" in the Result column.

## If something fails

| Problem | Likely cause |
|---------|--------------|
| A color is missing | That wire is loose or on the wrong pin |
| Colors are in the wrong order | R, G and B wires are swapped |
| No beep | Buzzer S wire is loose or on the wrong pin |
| A number stays at 0 or 4095 | Signal wire is loose, or + and - are swapped |
| `DO` never flips | Turn the small screw (potentiometer) on the KY-036 slowly until it does |
| `HB` changes very little | Normal at 3.3V. Block room light with your hand and try again |
| No text in the serial monitor | Wrong COM port or wrong baud rate |

# Full Test: Boards and Web Page

This test checks that the STM32 can send readings to the web page through the ESP32, and that the buttons on the page control the LED and the buzzer. Touch is real. The heart rate is fake and counts up from 60 to 99, so the KY-039 is not needed.

| Part | Code |
|------|------|
| STM32 | `hardware/Project/Core/Src/lie_detector.c` |
| ESP32 | `esp32/bridge/` |
| Server | `web/server.js` |
| Web page | `web/index.html` |

## What you need

- Both boards, each with its own USB cable. The cables must be able to carry data.
- The KY-036, KY-006 and KY-016 modules, wired as in [wire.md](wire.md).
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

To check the server without any board, run `node --test` in the `web/` folder.

## What to check

| Where | Pass if | Result |
|-------|---------|--------|
| Web page | "Board" says connected, and the heart rate changes about once a second | |
| Web page | "Touch" says finger on while you touch the KY-036 | |
| Click Ask | The LED turns blue | |
| Click Truth | The LED turns green, with one beep | |
| Click Lie | The LED turns red, with three beeps | |

The LED reacts in about a second. Clicking the same button twice does nothing the second time.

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

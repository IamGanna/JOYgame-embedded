# Board-Website Message Format

The STM32 sends each message to the ESP32 by UART (a 2-wire serial connection). The ESP32 sends it to the website over Wi-Fi, as an HTTP POST (a web request that carries data) to `/data`. The reply goes back the same way.

This file lists the messages the board and the website send each other. Each message is one line of text that ends with a newline (`\n`). Plain text is easy to read in a serial monitor (a tool that shows the text a board sends), so it is easy to debug.

## Board to website

| Message        | Meaning                                   | Example    |
|----------------|-------------------------------------------|------------|
| `BASE:<bpm>`   | Baseline heart rate after calibration. Not sent yet. | `BASE:75` |
| `HR:<bpm>`     | Heart rate, once a second. Fake for now.  | `HR:92`    |
| `TOUCH:<0/1>`  | Finger off (0) or on (1) the sensor, once a second | `TOUCH:1` |

bpm means beats per minute.

## Website to board

The website cannot start a message by itself. It answers every message from the board with the current command. It repeats the command until it changes, so a lost reply does no harm.

| Reply           | Meaning                                  | What the board does |
|-----------------|------------------------------------------|---------------------|
| `OK`            | Nothing has been asked yet               | LED off             |
| `ASK`           | A question has started                   | Blue LED            |
| `RESULT:TRUTH`  | The answer is true                       | Green LED, one beep |
| `RESULT:LIE`    | The answer is a lie                      | Red LED, three beeps |
| `ERROR`         | The website does not know the message    | Nothing             |

If the ESP32 cannot reach the website, it answers `NO WIFI` or `NO SERVER` itself. The board then keeps showing the last command.

## Example session

```
board   -> TOUCH:1
website -> OK
board   -> HR:80
website -> ASK
board   -> TOUCH:1
website -> ASK
board   -> HR:81
website -> RESULT:LIE
```

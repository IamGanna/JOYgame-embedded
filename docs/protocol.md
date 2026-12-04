# Board-Website Message Format

The STM32 sends each message to the ESP32 by UART (a 2-wire serial connection). The ESP32 sends it to the website over Wi-Fi, as an HTTP POST (a web request that carries data) to `/data`. The reply goes back the same way.

This file lists the messages the board and the website send each other. Each message is one line of text that ends with a newline (`\n`). Plain text is easy to read in a serial monitor (a tool that shows the text a board sends), so it is easy to debug.

## Board to website

The board sends one message again and again. It sends the next one as soon as it gets a reply:

`JOY:<joystick 1>:<joystick 2>`, for example `JOY:LEFT:CENTER`

| Position | Meaning                |
|----------|------------------------|
| `UP`, `DOWN`, `LEFT`, `RIGHT` | Pushed that way |
| `CENTER` | Not pushed             |
| `PRESS`  | Pressed. Chooses player 1. After the calibration, starts a game |

The website remembers the last direction of each joystick, so a snake keeps going when its joystick returns to the center.

## Website to board

The website cannot start a message by itself. It answers every message from the board with the state of the game. It repeats the state until it changes, so a lost reply does no harm.

| Reply          | Meaning                               | What the board does  |
|----------------|---------------------------------------|----------------------|
| `READY`        | No game has been played yet           | LED off              |
| `PLAY:<score>` | A game is running, or the countdown before it. The score is both players together                     | Blue LED. When the score goes up: green flash, one beep |
| `OVER:<score>` | Both players are out                      | Red LED, three beeps |
| `ERROR`        | The website does not know the message | Nothing              |

If the ESP32 cannot reach the website, it answers `NO WIFI` or `NO SERVER` itself. The board then keeps showing the last state.

## Example session

```
board   -> JOY:PRESS:CENTER
website -> READY
board   -> JOY:CENTER:CENTER
website -> PLAY:0
board   -> JOY:UP:LEFT
website -> PLAY:1
board   -> JOY:CENTER:CENTER
website -> OVER:1
```

## Web page to server

The page asks for `/state` again and again, with a 20 ms pause, to read the joysticks. The reply has the position, the last direction and the number of presses of each joystick. The first joystick that is pressed after the page opens belongs to player 1. Then the page asks each player to push up, down, left and right, and learns which position each push sends. The page sends `PLAY:<score>` and `OVER:<score>` to `/command`.

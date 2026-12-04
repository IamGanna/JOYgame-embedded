# Wiring Plan

> These pins are used by the hardware test (`Core/Src/hw_test.c`) and the game (`Core/Src/game.c`). They are not set in `Project.ioc` yet. When you set them there, use the same pins.
>
> Power the joysticks from 3.3V, even though their pin is labelled +5V. The STM32 analog pins can be damaged by 5V.

## Module wiring

"Pin type needed" is the kind of board pin each module pin must connect to:

- ADC: reads an analog signal (a voltage that changes smoothly).
- GPIO in / out: reads or sets a simple on/off signal.
- PWM: switches a pin on and off very fast. The buzzer needs this to make sound.

| Module | Module pin       | Pin type needed | Board pin | Header and pin number |
|--------|------------------|-----------------|-----------|-----------------------|
| KY-023, player 1 | VRx (left, right) | ADC     | PA0 (A0)  | CN8 pin 1             |
| KY-023, player 1 | VRy (up, down) | ADC        | PA1 (A1)  | CN8 pin 2             |
| KY-023, player 1 | SW (press) | GPIO in        | PB5 (D4)  | CN9 pin 5             |
| KY-023, player 1 | +5V    | Power              | 3.3V      | CN6 pin 4             |
| KY-023, player 1 | GND    | Ground             | GND       | CN6 pin 6 or 7        |
| KY-023, player 2 | VRx (left, right) | ADC     | PA4 (A2)  | CN8 pin 3             |
| KY-023, player 2 | VRy (up, down) | ADC        | PB0 (A3)  | CN8 pin 4             |
| KY-023, player 2 | SW (press) | GPIO in        | PC7 (D9)  | CN5 pin 2             |
| KY-023, player 2 | +5V    | Power              | IOREF (3.3V) | CN6 pin 2          |
| KY-023, player 2 | GND    | Ground             | GND       | CN6 pin 6 or 7, or CN5 pin 7 |
| KY-006 | S (signal)       | PWM             | PB4 (D5), TIM3_CH1 | CN9 pin 6    |
| KY-006 | -                | Ground          | GND       | CN6 pin 6 or 7, or CN5 pin 7 |
| KY-016 | R                | GPIO out        | PA8 (D7)  | CN9 pin 8             |
| KY-016 | G                | GPIO out        | PB10 (D6) | CN9 pin 7             |
| KY-016 | B                | GPIO out        | PA6 (D12) | CN5 pin 5             |
| KY-016 | -                | Ground          | GND       | CN5 pin 7             |

The labels in brackets (A0, D4, ...) are printed next to the Arduino-style headers on the board.

CN6 has only two GND pins. If you need more, use CN5 pin 7 or a breadboard.

Pin numbers are from the Arduino-style headers (pink in the image below). For example, on CN9, pin 1 is D0 and pin 8 is D7.

![NUCLEO-F411RE pinout](images-14532-17561896997043.png)
## Board to website link

The STM32 connects to a NodeMCU ESP32-S3 (a small board with Wi-Fi) by UART (a 2-wire serial connection: TX sends, RX receives). The game (`Core/Src/game.c`) uses these pins.

| STM32 pin            | ESP32-S3 pin | Header and pin number on the STM32 board |
|----------------------|--------------|------------------------------------------|
| PA9 (D8), USART1 TX  | GPIO18 (RX)  | CN5 pin 1                                |
| PA10 (D2), USART1 RX | GPIO17 (TX)  | CN9 pin 3                                |
| GND                  | GND          | CN6 pin 6 or 7, or CN5 pin 7             |

TX on one board connects to RX on the other. Both boards must share GND. Do not connect 3.3V or 5V between the boards. Each board gets power from its own USB cable.

## Pins already in use

These pins are already used by the NUCLEO-F411RE. Do not connect modules to them.

| Pin       | Used for                                      |
|-----------|-----------------------------------------------|
| PA2, PA3  | USART2, sends text to the PC over the USB cable |
| PA5       | Green LED on the board (LD2)                  |
| PA13, PA14 | Debugger connection (SWD)                    |
| PB3       | Debugger output (SWO)                         |
| PC13      | Blue user button on the board                 |
| PC14, PC15 | 32 kHz clock crystal                         |
| PH0, PH1  | Main clock input                              |

Because USART2 is already used for the PC, the ESP32-S3 link uses USART1.

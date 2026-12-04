# Lie Detector - Embedded System Project

Term project for Embedded System Lab (2110366), semester 2026/1.

## Group Members

- Kantinun Sucharitkul
- Kaokanya Kokirdpanich
- Taranon Puangpetch
- Karitt Thanawan

## Overview

This project is a lie detector. It uses two sensors:

- KY-039 measures your heart rate.
- KY-036 checks that your finger is touching the sensor.

The board sends the readings to our website. The website runs an LLM (large language model, an AI that works with text, like ChatGPT) that decides if the answer is a lie. The website shows the score live. The board also shows the result with a 3-color LED and a buzzer.

## Hardware

| Component          | Module              | Role                         |
|--------------------|---------------------|------------------------------|
| Microcontroller    | STM32 NUCLEO-F411RE | Main board that runs our code |
| Heartbeat sensor   | KY-039              | Heart rate                   |
| Metal touch sensor | KY-036              | Finger contact               |
| Passive buzzer     | KY-006              | Sound output                 |
| 3-color LED        | KY-016              | Light output                 |

## Wiring

Power all modules from 3.3V, not 5V. The STM32 analog pins can be damaged by 5V.

| Module | Module pin | Board pin (header label) |
|--------|------------|--------------------------|
| KY-039 | S          | PA0 (A0)                 |
| KY-036 | AO         | PA1 (A1)                 |
| KY-036 | DO         | PB5 (D4)                 |
| KY-006 | S          | PB4 (D5)                 |
| KY-016 | R / G / B  | PA8 (D7) / PB10 (D6) / PA6 (D12) |
| All    | + / -      | 3.3V / GND               |

The STM32 connects to the website through a NodeMCU ESP32-S3. See [docs/wire.md](docs/wire.md) for the full wiring plan.

## Pipeline

```mermaid
flowchart LR
    A[KY-039 + KY-036] --> B[Calibrate baseline]
    B --> C[Ask question]
    C --> D[Send data to website]
    D --> E[LLM scores answer]
    E --> F[Send result to board]
    F --> G[KY-016 LED + KY-006 buzzer]
    G -.-> C
```

1. Calibrate: The user rests a finger on the sensors. The board records their normal heart rate. This is called the baseline.
2. Ask: We ask a question. The board records sensor data while the user answers.
3. Analyze: The board sends the data to the website. The LLM compares it to the baseline and decides "truth" or "lie". The website shows the score.
4. Respond: The website sends the result back. The board shows it with the LED and the buzzer.

The STM32 has no Wi-Fi. A NodeMCU ESP32-S3, a small board with Wi-Fi, passes the data between the STM32 and the website.

Not done yet: the real heart rate, the baseline and the LLM. For now the heart rate is fake, and you choose truth or lie with buttons on the website.

## Project Structure

```
embedded/
├── docs/
│   ├── hardware_test.md  how to test each module
│   ├── protocol.md       messages between the board and the website
│   └── wire.md           wiring plan
├── esp32/bridge/         ESP32 code: passes data between the STM32 and the website
├── hardware/Project/     firmware (the code that runs on the board)
│   ├── Core/             our code, starting from main.c
│   ├── Drivers/          ST's library code for the chip (do not edit)
│   └── Project.ioc       pin and peripheral settings
└── web/                  website: shows the score and runs the LLM
```

Edit `Project.ioc` with STM32CubeMX, the pin setup tool built into STM32CubeIDE. After saving, it regenerates part of the code in `Core/`.

## Getting Started

### Firmware

You need STM32CubeIDE, ST's free tool to write and upload code to STM32 boards.

1. Open STM32CubeIDE. Choose the `hardware/` folder as the workspace.
2. Import the project: File > Import > Existing Projects into Workspace, then select `hardware/Project`.
3. Connect the board with a USB cable.
4. Click Run. This builds the code and flashes it (uploads it) to the board.

### Hardware test

The hardware test checks that each module works and is wired correctly. The full test checks both boards and the website together. See [docs/hardware_test.md](docs/hardware_test.md) for how to run them and what to check.

### Website

1. Copy `web/.env.example` to `web/.env`.
2. Put your LLM API key in `web/.env`.

3. In the `web/` folder, run `node server.js`. Then open http://localhost:3000.

Steps 1 and 2 are not needed yet, because the LLM is not used yet. The ESP32 also needs your Wi-Fi details. See the full test in [docs/hardware_test.md](docs/hardware_test.md).

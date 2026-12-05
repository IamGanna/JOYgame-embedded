# Webpage game - Embedded System Project

Term project for Embedded System Lab (2110366), semester 2026/1.

## Racing game

This is a two-player racing game with shared track geometry, joystick and keyboard
controls, a result API, and an optional Supabase database. The first player to
complete three valid laps wins. The current page uses a simple temporary track.

Use Node.js 22 or newer. From `web/`, run `node server.js`, then open
http://localhost:3000/ to race. Player 1 uses WASD,
player 2 uses the arrow keys, and Enter starts or restarts. No dependencies,
Supabase credentials, or authentication are required for local racing.

Run all automated tests in `web/tests/` with `node --test` from `web/`. Supabase
is mocked during tests. Production serves the same racing page behind operator authentication.
The old `/race-test` link redirects to `/`.

- [Game and frontend interface](docs/game-interface.md): rules, shared track,
  controller inputs, module usage, public asset organization, local coverage, and
  manual racing checks. New assets go in `web/public/` and load at `/assets/`.
- [Database and API setup](docs/database.md): SQL migration, optional environment
  variables, result retries, production protection, and hardware HTTPS coordination.
- [Hardware protocol](docs/protocol.md): existing messages and racing lap scores.

The leaderboard returns only the active track and rules version; historical
records remain stored. Change the track ID when playable geometry changes.
Both players support independent joystick direction mappings. Final rendering,
calibration UI, physical board checks, and deployment belong to the assigned
teammates; see the handoff guides above for their configuration and checklists.

Automated tests use mocked Supabase and a simulated browser environment. A manual
race was saved to live Supabase and found by its race ID in the leaderboard on
2026-12-05. That smoke check does not verify concurrent database writes, database
access rules, or physical hardware. See the verification notes in
[docs/database.md](docs/database.md). Board testing and Render deployment remain
with the assigned teammates.

## Group Members

- Kantinun Sucharitkul
- Kaokanya Kokirdpanich
- Taranon Puangpetch
- Karitt Thanawan

## Overview

This project is a two-player racing game. Each player controls a car with a real
joystick, and the game runs on a web page.

The board also reacts to the game with a 3-color LED and a buzzer.

## Hardware

| Component          | Module              | Role                         |
|--------------------|---------------------|------------------------------|
| Microcontroller    | STM32 NUCLEO-F411RE | Main board that runs our code |
| Wi-Fi board        | NodeMCU ESP32-S3    | Connects the STM32 to the website |
| Joystick           | KY-023              | Controls acceleration, braking, and steering |
| Passive buzzer     | KY-006              | Sound output                 |
| 3-color LED        | KY-016              | Light output                 |

## Wiring

Power the joystick from 3.3V, even though its pin is labelled +5V. The STM32 analog pins can be damaged by 5V.

| Module | Module pin | Board pin (header label) |
|--------|------------|--------------------------|
| KY-023, joystick 1 | VRx | PA0 (A0)            |
| KY-023, joystick 1 | VRy | PA1 (A1)            |
| KY-023, joystick 1 | SW  | PB5 (D4)            |
| KY-023, joystick 1 | +5V | 3.3V                |
| KY-023, joystick 2 | VRx | PA4 (A2)            |
| KY-023, joystick 2 | VRy | PB0 (A3)            |
| KY-023, joystick 2 | SW  | PC7 (D9)            |
| KY-023, joystick 2 | +5V | IOREF (3.3V)        |
| KY-006 | S          | PB4 (D5)                 |
| KY-016 | R / G / B  | PA8 (D7) / PB10 (D6) / PA6 (D12) |
| All    | GND or -   | GND                      |

The STM32 connects to the website through a NodeMCU ESP32-S3. See [docs/wire.md](docs/wire.md) for the full wiring plan.

## How it works

```mermaid
flowchart LR
    A[KY-023 joystick] --> B[STM32]
    B --> C[ESP32]
    C -- Wi-Fi --> D[Server]
    D --> E[Game on the web page]
    E -- game state --> D
    D -- Wi-Fi --> C
    C --> B
    B --> F[KY-016 LED + KY-006 buzzer]
```

1. The STM32 reads the joystick and sends its position to the ESP32. The STM32 has no Wi-Fi, so the ESP32 passes it to the server.
2. The web page asks the server for both joystick positions and runs the racing simulation.
3. The server answers the STM32 with the state of the race. The existing firmware
   uses blue for playing, a green flash and a beep when it receives a changed
   nonzero PLAY score, and red with three beeps when the race finishes. A score is
   the total completed laps; the winning lap sends OVER directly. These signals
   still require physical testing.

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
└── web/                  website: the server and the game
```

The web directory separates shared game logic, private backend code, frontend,
and tests:

```text
web/
  server.js                 single Node service entry point
  .env                      optional local secrets; ignored by Git
  .env.example              configuration template
  game/                     game.js, track.js, controller.js
  backend/                  results.js, supabase.js
  public/                   index.html, race.js, and frontend assets
  tests/                    all *.test.js files
```

Disk locations do not change browser URLs: `/` still serves the racing page,
and `/race.js`, `/game.js`, `/track.js`, and `/controller.js` still work.
Additional public assets load at `/assets/`. Backend code, tests, and environment
files have no static route. Start the same single Render Web Service with
`node server.js` and `web/` as its root directory.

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

You need Node.js. In the `web/` folder, run `node server.js`. Then open http://localhost:3000.

Without the boards, player 1 uses WASD and player 2 uses the arrow keys. Press Enter
to start or restart after finishing. With the boards, joystick 1 controls player 1
and joystick 2 controls player 2. The ESP32 needs your Wi-Fi details. See the full
test in [docs/hardware_test.md](docs/hardware_test.md).

/* Game program. Wiring: see docs/wire.md. Messages: see docs/protocol.md.
 * Sends the position of both joysticks to the server through the ESP32. The reply is the
 * state of the game, which is shown on the LED and the buzzer.
 * Also prints everything to the PC serial monitor (115200 baud).
 */
#include "main.h"
#include "hw_test.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define REPLY_TIMEOUT_MS 5000
#define POLL_DELAY_MS    50
#define JOY_CENTER       2048
#define JOY_DEAD_ZONE    600    /* how far to push before it counts */
#define RACE_ID_LENGTH   36

extern UART_HandleTypeDef huart2;       /* to the PC */
static UART_HandleTypeDef huart1;       /* to the ESP32 */

/* USART1 is not set in Project.ioc yet, so set it up here. */
static void esp_uart_init(void)
{
  GPIO_InitTypeDef g = {0};

  __HAL_RCC_USART1_CLK_ENABLE();

  g.Pin = GPIO_PIN_9 | GPIO_PIN_10;     /* PA9 (D8) = TX, PA10 (D2) = RX */
  g.Mode = GPIO_MODE_AF_PP;
  g.Pull = GPIO_PULLUP;                 /* keeps RX quiet when no wire is connected */
  g.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  g.Alternate = GPIO_AF7_USART1;
  HAL_GPIO_Init(GPIOA, &g);

  huart1.Instance = USART1;
  huart1.Init.BaudRate = 115200;
  huart1.Init.WordLength = UART_WORDLENGTH_8B;
  huart1.Init.StopBits = UART_STOPBITS_1;
  huart1.Init.Parity = UART_PARITY_NONE;
  huart1.Init.Mode = UART_MODE_TX_RX;
  huart1.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart1.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&huart1) != HAL_OK)
  {
    Error_Handler();
  }
}

/* A partial or invalid line is discarded through its next newline. */
static int read_reply(char *reply, size_t size)
{
  static int discarding;
  size_t length = 0;
  uint32_t start = HAL_GetTick();
  uint8_t c;

  while (HAL_GetTick() - start < REPLY_TIMEOUT_MS)
  {
    if (HAL_UART_Receive(&huart1, &c, 1, 10) != HAL_OK)
    {
      continue;
    }
    if (c == '\n')
    {
      int valid = !discarding && length > 0;
      discarding = 0;
      reply[length] = '\0';
      return valid;
    }
    if (c < ' ' || c > '~' || length == size - 1)
    {
      discarding = 1;
    }
    if (!discarding)
    {
      reply[length++] = (char)c;
    }
  }
  if (length > 0)
  {
    discarding = 1;
  }
  return 0;
}

static const char *joystick_position(int player)
{
  int x = (int)joystick_x(player) - JOY_CENTER;
  int y = (int)joystick_y(player) - JOY_CENTER;

  if (joystick_pressed(player))
  {
    return "PRESS";
  }
  if (abs(x) < JOY_DEAD_ZONE && abs(y) < JOY_DEAD_ZONE)
  {
    return "CENTER";
  }
  if (abs(x) > abs(y))
  {
    return (x > 0) ? "LEFT" : "RIGHT";
  }
  return (y > 0) ? "DOWN" : "UP";
}

enum race_stage
{
  STAGE_INVALID, STAGE_THREE, STAGE_TWO, STAGE_ONE, STAGE_GO, STAGE_WINNER
};

static enum race_stage parse_stage(const char *stage)
{
  if (strcmp(stage, "3") == 0) return STAGE_THREE;
  if (strcmp(stage, "2") == 0) return STAGE_TWO;
  if (strcmp(stage, "1") == 0) return STAGE_ONE;
  if (strcmp(stage, "GO") == 0) return STAGE_GO;
  if (strcmp(stage, "WIN1") == 0 || strcmp(stage, "WIN2") == 0 ||
      strcmp(stage, "END1") == 0 || strcmp(stage, "END2") == 0)
  {
    return STAGE_WINNER;
  }
  return STAGE_INVALID;
}

/* Each race advances through the countdown and beeps once at each new stage. */
static void show_state(const char *state)
{
  static char shown_race[RACE_ID_LENGTH];
  static enum race_stage shown_stage;

  if (strcmp(state, "READY") == 0 || strcmp(state, "NO WIFI") == 0 ||
      strcmp(state, "NO SERVER") == 0 || strcmp(state, "NO TIME") == 0 ||
      strcmp(state, "BAD CONFIG") == 0)
  {
    led_set(0, 0, 0);
    return;
  }
  if (strncmp(state, "RACE:", 5) != 0)
  {
    return;
  }

  const char *race = state + 5;
  if (strlen(race) < RACE_ID_LENGTH + 2U)  /* Require the ID, separator, and a stage. */
  {
    return;
  }
  for (size_t i = 0; i < RACE_ID_LENGTH; i++)
  {
    char c = race[i];
    int separator = i == 8 || i == 13 || i == 18 || i == 23;
    int hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
    if (separator ? c != '-' : !hex)
    {
      return;
    }
  }
  if (race[RACE_ID_LENGTH] != ':')
  {
    return;
  }
  enum race_stage stage = parse_stage(race + RACE_ID_LENGTH + 1);
  const int same_race = memcmp(shown_race, race, RACE_ID_LENGTH) == 0;
  if (stage == STAGE_INVALID || (same_race && stage < shown_stage))
  {
    return;
  }

  const int new_stage = !same_race || stage != shown_stage;
  memcpy(shown_race, race, RACE_ID_LENGTH);
  shown_stage = stage;
  /* Countdown colors blink: on for 250 ms, off for 250 ms. Each reply updates the LED. */
  const int lit = stage > STAGE_ONE || (HAL_GetTick() / 250) % 2 == 0;
  led_set(lit && stage == STAGE_THREE, lit && stage >= STAGE_ONE, lit && stage == STAGE_TWO);
  if (new_stage)
  {
    buzzer_beep(stage == STAGE_GO ? 200 : 60);  /* a longer beep marks the start */
  }
}

void game_run(void)
{
  char message[24];
  char reply[sizeof "RACE:01234567-89ab-cdef-0123-456789abcdef:WIN1"] = {0};
  char line[sizeof message + sizeof reply + sizeof " -> \r\n"];

  modules_init();
  led_set(0, 0, 0);
  esp_uart_init();

  while (1)
  {
    const char *first = joystick_position(0);
    const char *second = joystick_position(1);
    int n = snprintf(message, sizeof message, "JOY:%s:%s\n", first, second);
    __HAL_UART_CLEAR_OREFLAG(&huart1);  /* drop anything left over from before */
    HAL_UART_Transmit(&huart1, (uint8_t *)message, n, HAL_MAX_DELAY);

    if (read_reply(reply, sizeof reply))
    {
      show_state(reply);
    }
    else
    {
      led_set(0, 0, 0);
      snprintf(reply, sizeof reply, "no reply from ESP32");
    }
    n = snprintf(line, sizeof line, "JOY:%s:%s -> %s\r\n", first, second, reply);
    HAL_UART_Transmit(&huart2, (uint8_t *)line, n, HAL_MAX_DELAY);

    HAL_Delay(POLL_DELAY_MS);
  }
}

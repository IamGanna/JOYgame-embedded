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

#define REPLY_TIMEOUT_MS 3000   /* longer than the ESP32 waits for the server */
#define JOY_CENTER       2048
#define JOY_DEAD_ZONE    600    /* how far to push before it counts */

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

/* Reads one line from the ESP32, without the newline. Returns 0 if none came in time. */
static int read_reply(char *reply, size_t size)
{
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
      reply[length] = '\0';
      return 1;
    }
    if (length < size - 1)
    {
      reply[length++] = (char)c;
    }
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

/* Shows the game state once, when it changes. The server repeats it in every reply.
 * Other replies, such as "NO WIFI", change nothing. */
static void show_state(const char *state)
{
  static char shown[32] = "READY";

  if (strcmp(state, shown) == 0)
  {
    return;
  }

  if (strcmp(state, "READY") == 0)
  {
    led_set(0, 0, 0);
  }
  else if (strncmp(state, "PLAY:", 5) == 0)
  {
    if (strcmp(state, "PLAY:0") != 0)   /* the score changed, so the snake ate */
    {
      led_set(0, 1, 0);
      buzzer_beep(30);              /* short, because the joysticks wait for it */
    }
    led_set(0, 0, 1);
  }
  else if (strncmp(state, "OVER:", 5) == 0)
  {
    led_set(1, 0, 0);
    for (int i = 0; i < 3; i++)
    {
      buzzer_beep(200);
      HAL_Delay(100);
    }
  }
  else
  {
    return;
  }
  snprintf(shown, sizeof shown, "%s", state);
}

void game_run(void)
{
  char message[24];
  char reply[32];
  char line[64];

  modules_init();
  esp_uart_init();

  while (1)
  {
    const char *first = joystick_position(0);
    const char *second = joystick_position(1);
    int n = snprintf(message, sizeof message, "JOY:%s:%s\n", first, second);
    __HAL_UART_CLEAR_OREFLAG(&huart1);  /* drop anything left over from before */
    HAL_UART_Transmit(&huart1, (uint8_t *)message, n, HAL_MAX_DELAY);

    if (!read_reply(reply, sizeof reply))
    {
      snprintf(reply, sizeof reply, "no reply from ESP32");
    }
    n = snprintf(line, sizeof line, "JOY:%s:%s -> %s\r\n", first, second, reply);
    HAL_UART_Transmit(&huart2, (uint8_t *)line, n, HAL_MAX_DELAY);

    show_state(reply);
  }
}

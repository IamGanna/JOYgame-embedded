/* Link test between the STM32 and the ESP32. Wiring: see docs/wire.md.
 * Sends a fake heart rate to the ESP32 once a second and prints the reply
 * to the PC serial monitor (115200 baud).
 */
#include "main.h"
#include <stdio.h>

#define REPLY_TIMEOUT_MS 3000   /* longer than the ESP32 waits for the server */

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

void esp_test_run(void)
{
  char message[16];
  char reply[32];
  char line[64];
  int bpm = 60;

  esp_uart_init();

  while (1)
  {
    int n = snprintf(message, sizeof message, "HR:%d\n", bpm);
    __HAL_UART_CLEAR_OREFLAG(&huart1);  /* drop anything left over from before */
    HAL_UART_Transmit(&huart1, (uint8_t *)message, n, HAL_MAX_DELAY);

    if (!read_reply(reply, sizeof reply))
    {
      snprintf(reply, sizeof reply, "no reply from ESP32");
    }
    n = snprintf(line, sizeof line, "HR:%d -> %s\r\n", bpm, reply);
    HAL_UART_Transmit(&huart2, (uint8_t *)line, n, HAL_MAX_DELAY);

    bpm = (bpm < 99) ? bpm + 1 : 60;
    HAL_Delay(1000);
  }
}

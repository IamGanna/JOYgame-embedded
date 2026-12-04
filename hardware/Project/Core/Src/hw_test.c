/* Hardware test for the game modules. Wiring: see docs/wire.md.
 * 1. LED shows red, green, blue. Then the buzzer beeps.
 * 2. Prints the joystick readings to the PC serial monitor (115200 baud), 10 times a second.
 */
#include "main.h"
#include "hw_test.h"
#include <stdio.h>

extern UART_HandleTypeDef huart2;

#define BUZZER_PORT     GPIOB           /* KY-006 S   -> PB4 (D5) */
#define BUZZER_PIN      GPIO_PIN_4
#define LED_R_PORT      GPIOA           /* KY-016 R   -> PA8 (D7) */
#define LED_R_PIN       GPIO_PIN_8
#define LED_G_PORT      GPIOB           /* KY-016 G   -> PB10 (D6) */
#define LED_G_PIN       GPIO_PIN_10
#define LED_B_PORT      GPIOA           /* KY-016 B   -> PA6 (D12) */
#define LED_B_PIN       GPIO_PIN_6

/* KY-023 joysticks. The channels are ADC channel numbers. */
static const struct
{
  uint32_t x_channel;
  uint32_t y_channel;
  GPIO_TypeDef *sw_port;
  uint16_t sw_pin;
} joysticks[2] = {
  {0, 1, GPIOB, GPIO_PIN_5},            /* player 1: VRx PA0 (A0), VRy PA1 (A1), SW PB5 (D4) */
  {4, 8, GPIOC, GPIO_PIN_7},            /* player 2: VRx PA4 (A2), VRy PB0 (A3), SW PC7 (D9) */
};

/* The project has no HAL ADC driver yet, so set up ADC1 through its registers. */
static void adc_init(void)
{
  RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
  ADC->CCR = ADC_CCR_ADCPRE_0;          /* 84 MHz / 4 = 21 MHz, under the 36 MHz limit */
  /* Longest sample time on channels 0, 1, 4 and 8 (3 bits each), for steady readings. */
  ADC1->SMPR2 = (7U << 0) | (7U << 3) | (7U << 12) | (7U << 24);
  ADC1->CR2 = ADC_CR2_ADON;
  HAL_Delay(1);                         /* ADC needs a few microseconds to wake up */
}

static uint32_t adc_read(uint32_t channel)
{
  ADC1->SQR3 = channel;
  ADC1->CR2 |= ADC_CR2_SWSTART;
  while (!(ADC1->SR & ADC_SR_EOC))
  {
  }
  return ADC1->DR;
}

void modules_init(void)
{
  GPIO_InitTypeDef g = {0};

  g.Mode = GPIO_MODE_ANALOG;
  g.Pull = GPIO_NOPULL;
  g.Pin = GPIO_PIN_0 | GPIO_PIN_1 | GPIO_PIN_4;
  HAL_GPIO_Init(GPIOA, &g);
  g.Pin = GPIO_PIN_0;
  HAL_GPIO_Init(GPIOB, &g);

  g.Mode = GPIO_MODE_INPUT;
  g.Pull = GPIO_PULLUP;                 /* SW connects to ground when pressed, and to nothing otherwise */
  for (int i = 0; i < 2; i++)
  {
    g.Pin = joysticks[i].sw_pin;
    HAL_GPIO_Init(joysticks[i].sw_port, &g);
  }

  g.Mode = GPIO_MODE_OUTPUT_PP;
  g.Pull = GPIO_NOPULL;
  g.Speed = GPIO_SPEED_FREQ_LOW;
  g.Pin = LED_R_PIN | LED_B_PIN;
  HAL_GPIO_Init(GPIOA, &g);
  g.Pin = LED_G_PIN | BUZZER_PIN;
  HAL_GPIO_Init(GPIOB, &g);

  adc_init();
}

void led_set(int red, int green, int blue)
{
  HAL_GPIO_WritePin(LED_R_PORT, LED_R_PIN, red ? GPIO_PIN_SET : GPIO_PIN_RESET);
  HAL_GPIO_WritePin(LED_G_PORT, LED_G_PIN, green ? GPIO_PIN_SET : GPIO_PIN_RESET);
  HAL_GPIO_WritePin(LED_B_PORT, LED_B_PIN, blue ? GPIO_PIN_SET : GPIO_PIN_RESET);
}

uint32_t joystick_x(int player)
{
  return adc_read(joysticks[player].x_channel);
}

uint32_t joystick_y(int player)
{
  return adc_read(joysticks[player].y_channel);
}

int joystick_pressed(int player)
{
  return HAL_GPIO_ReadPin(joysticks[player].sw_port, joysticks[player].sw_pin) == GPIO_PIN_RESET;
}

/* Passive buzzer only sounds when the pin switches on and off.
 * Toggling once per 1 ms tick gives a 500 Hz tone. */
void buzzer_beep(uint32_t ms)
{
  uint32_t start = HAL_GetTick();
  uint32_t last = start;

  while (HAL_GetTick() - start < ms)
  {
    if (HAL_GetTick() != last)
    {
      last = HAL_GetTick();
      HAL_GPIO_TogglePin(BUZZER_PORT, BUZZER_PIN);
    }
  }
  HAL_GPIO_WritePin(BUZZER_PORT, BUZZER_PIN, GPIO_PIN_RESET);
}

void hw_test_run(void)
{
  char line[96];

  modules_init();

  led_set(1, 0, 0);
  HAL_Delay(500);
  led_set(0, 1, 0);
  HAL_Delay(500);
  led_set(0, 0, 1);
  HAL_Delay(500);
  led_set(0, 0, 0);
  buzzer_beep(500);

  while (1)
  {
    int n = snprintf(line, sizeof line, "X1=%lu Y1=%lu SW1=%d X2=%lu Y2=%lu SW2=%d\r\n",
                     joystick_x(0), joystick_y(0), joystick_pressed(0),
                     joystick_x(1), joystick_y(1), joystick_pressed(1));
    HAL_UART_Transmit(&huart2, (uint8_t *)line, n, HAL_MAX_DELAY);
    HAL_Delay(100);
  }
}

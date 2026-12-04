/* Module functions shared by the hardware test and the game. */
#ifndef HW_TEST_H
#define HW_TEST_H

#include <stdint.h>

void modules_init(void);
void led_set(int red, int green, int blue);   /* 1 = on, 0 = off */
void buzzer_beep(uint32_t ms);

/* player is 0 or 1 */
uint32_t joystick_x(int player);              /* 0..4095, about 2048 in the center */
uint32_t joystick_y(int player);
int joystick_pressed(int player);             /* 1 = pressed */

#endif

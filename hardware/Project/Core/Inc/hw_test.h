/* Module functions shared by the hardware test and the lie detector. */
#ifndef HW_TEST_H
#define HW_TEST_H

#include <stdint.h>

void pins_init(void);
void led_set(int red, int green, int blue);   /* 1 = on, 0 = off */
void buzzer_beep(uint32_t ms);
int touch_read(void);                         /* the KY-036 DO pin, 0 or 1 */

#endif

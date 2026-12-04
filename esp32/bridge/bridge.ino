/* Passes messages between the STM32 and the server. Wiring: see docs/wire.md.
 * Reads a line from the STM32, sends it to the server over Wi-Fi, and sends the
 * reply back. Also prints both to the serial monitor (115200 baud).
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include "secrets.h"

#define STM32_RX_PIN 18  /* from STM32 PA9 (D8) */
#define STM32_TX_PIN 17  /* to STM32 PA10 (D2) */

String sendToServer(const String &message) {
  if (WiFi.status() != WL_CONNECTED) {
    return "NO WIFI";
  }

  /* static keeps the connection open between messages, which is much faster. */
  static WiFiClient client;
  static HTTPClient http;
  http.begin(client, SERVER_URL);
  if (client.connected()) {
    client.setNoDelay(true);  /* send at once, without waiting for the PC to confirm */
  }
  /* Give up before the STM32 stops waiting (3 seconds). */
  http.setConnectTimeout(1000);
  http.setTimeout(1000);
  http.addHeader("Content-Type", "text/plain");
  String reply = "NO SERVER";
  if (http.POST(message) > 0) {
    reply = http.getString();
    reply.trim();
  }
  http.end();
  return reply;
}

void setup() {
  Serial.begin(115200);
  Serial1.begin(115200, SERIAL_8N1, STM32_RX_PIN, STM32_TX_PIN);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  WiFi.setSleep(false);  /* sleeping between messages makes the joystick slow */
}

void loop() {
  if (!Serial1.available()) {
    return;
  }
  String message = Serial1.readStringUntil('\n');
  String reply = sendToServer(message);
  Serial1.print(reply + "\n");
  Serial.println(message + " -> " + reply);
}

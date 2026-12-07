/* Passes messages between the STM32 and the server. Wiring: see docs/wire.md.
 * Reads a line from the STM32, sends it to the server over Wi-Fi, and sends the
 * reply back. Also prints both to the serial monitor (115200 baud).
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <string.h>
#include <time.h>
#include "secrets.h"

#ifndef HARDWARE_TOKEN
#define HARDWARE_TOKEN ""
#endif
#ifndef SERVER_ROOT_CA
#define SERVER_ROOT_CA ""
#endif

#define STM32_RX_PIN 18  /* from STM32 PA9 (D8) */
#define STM32_TX_PIN 17  /* to STM32 PA10 (D2) */

static const bool useTls = strncmp(SERVER_URL, "https://", 8) == 0;
static const bool useHttp = strncmp(SERVER_URL, "http://", 7) == 0;
static const uint32_t RETRY_DELAY_MS = 1000;
static const uint32_t MAX_REPLY_AGE_MS = 4000;  /* less than the STM32's wait */
static WiFiClient plainClient;
static WiFiClientSecure tlsClient;

static String readServerReply(HTTPClient &http) {
  const int length = http.getSize();  /* -1 when the reply comes in chunks, as through Render */
  const int maxLength = sizeof "RACE:01234567-89ab-cdef-0123-456789abcdef:WIN1";
  if (length == 0 || length > maxLength) {
    return "";
  }

  String reply = http.getString();
  if (length > 0 && reply.length() != (unsigned)length) {
    return "";
  }
  if (reply.endsWith("\n")) {
    reply.remove(reply.length() - 1);
  }
  if (reply.length() >= (unsigned)maxLength) {
    return "";
  }
  for (unsigned i = 0; i < reply.length(); i++) {
    if (reply[i] < ' ' || reply[i] > '~') {
      return "";
    }
  }
  return reply;
}

static String sendToServer(const char *message) {
  static HTTPClient http;
  static bool retryPending;
  static uint32_t failedAt;

  if (WiFi.status() != WL_CONNECTED) {
    return "NO WIFI";
  }
  if ((!useTls && !useHttp) || (useTls && (!*HARDWARE_TOKEN || !*SERVER_ROOT_CA))) {
    return "BAD CONFIG";
  }
  if (useTls && time(nullptr) < 1704067200) {  /* wait for internet time for the certificate check */
    static bool clockStarted;
    if (!clockStarted) {
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      clockStarted = true;
    }
    return "NO TIME";
  }
  if (retryPending && millis() - failedAt < RETRY_DELAY_MS) {
    return "NO SERVER";
  }

  WiFiClient &client = useTls ? static_cast<WiFiClient &>(tlsClient) : plainClient;
  if (!http.begin(client, SERVER_URL)) {
    return "BAD CONFIG";
  }
  http.setReuse(true);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  http.setConnectTimeout(1000);
  http.setTimeout(1000);
  http.addHeader("Content-Type", "text/plain");
  if (useTls) {
    http.addHeader("X-Hardware-Token", HARDWARE_TOKEN);
  }

  const uint32_t startedAt = millis();
  String reply;
  if (http.POST(message) == HTTP_CODE_OK) {
    reply = readServerReply(http);
  }
  retryPending = reply.length() == 0 || millis() - startedAt >= MAX_REPLY_AGE_MS;
  if (retryPending) {
    failedAt = millis();
    http.setReuse(false);
  } else if (client.connected()) {
    client.setNoDelay(true);
  }
  http.end();
  return retryPending ? String("NO SERVER") : reply;
}

static bool validPosition(const char *value, size_t length) {
  const char *const positions[] = {"UP", "DOWN", "LEFT", "RIGHT", "CENTER", "PRESS"};
  for (const char *position : positions) {
    if (strlen(position) == length && strncmp(position, value, length) == 0) {
      return true;
    }
  }
  return false;
}

static bool validControls(const char *message) {
  if (strncmp(message, "JOY:", 4) != 0) {
    return false;
  }
  const char *first = message + 4;
  const char *separator = strchr(first, ':');
  return separator && validPosition(first, separator - first) &&
         validPosition(separator + 1, strlen(separator + 1));
}

void setup() {
  Serial.begin(115200);
  Serial1.begin(115200, SERIAL_8N1, STM32_RX_PIN, STM32_TX_PIN);
  if (useTls) {
    tlsClient.setCACert(SERVER_ROOT_CA);
    tlsClient.setHandshakeTimeout(2);  /* seconds */
  }
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  WiFi.setSleep(false);  /* sleeping between messages makes the joystick slow */
}

void loop() {
  static char message[sizeof "JOY:CENTER:CENTER"];
  static size_t length;
  static bool discarding;

  while (Serial1.available()) {
    const int c = Serial1.read();
    if (c == '\n') {
      message[length] = '\0';
      const bool valid = !discarding && validControls(message);
      const String reply = valid ? sendToServer(message) : String("ERROR");
      Serial1.print(reply + "\n");
      if (valid) {
        Serial.println(String(message) + " -> " + reply);
      }
      length = 0;
      discarding = false;
      return;
    }
    if (c < ' ' || c > '~' || length == sizeof message - 1) {
      discarding = true;
    }
    if (!discarding) {
      message[length++] = (char)c;
    }
  }
}

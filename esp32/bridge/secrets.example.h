/* Copy this file to secrets.h and put your real values there.
 * secrets.h is in .gitignore, so it will not be uploaded. */
#define WIFI_NAME     "your-wifi-name"
#define WIFI_PASSWORD "your-wifi-password"
#define SERVER_URL    "http://192.168.1.10:3000/data"  /* change 192.168.1.10 to your PC's address */

/* For Render, use https://your-service.onrender.com/data and fill in both values.
 * The token must match Render's HARDWARE_TOKEN. The root CA uses PEM text with
 * a \n after every line. Leave both empty for local HTTP. */
#define HARDWARE_TOKEN  ""
#define SERVER_ROOT_CA  ""

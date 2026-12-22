// Copy to secrets.h (git-ignored). Never commit the real file.
#define WIFI_SSID "..."
#define WIFI_PASS "..."
#define API_BASE  "https://europe-west1-YOUR_PROJECT.cloudfunctions.net"
static const char ROOT_CA[] = R"(-----BEGIN CERTIFICATE-----
(paste the ISRG Root X1 / GTS Root R1 PEM that your endpoint chains to)
-----END CERTIFICATE-----)";

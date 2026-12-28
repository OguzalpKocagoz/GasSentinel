#include <Arduino.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "secrets.h yok: secrets.example.h dosyasini secrets.h adiyla kopyalayip parolalari yazin."
#endif
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <PubSubClient.h>
#include <LittleFS.h>
#include <SPI.h>
#include <MFRC522.h>
#include <ESP32Servo.h>
#include <time.h>
#include <sys/time.h>
#include "door_types.h"

// GAS SENTINEL - MERKEZ / ESP32 WROOM-32
// WiFi: AP+STA. Yerel Bulgur agi HER ZAMAN acik kalir.
// Internet: Mete. Bulut MQTT sadece Mete bagliyken kullanilir.

// --- AG VE CIHAZ KIMLIGI ---
const char* UPLINK_SSID = SECRET_UPLINK_SSID;
const char* UPLINK_PASS = SECRET_UPLINK_PASS;
const char* LOCAL_SSID = SECRET_LOCAL_SSID;
const char* LOCAL_PASS = SECRET_LOCAL_PASS;
const char* MQTT_HOST   = "v2208877.ala.eu-central-1.emqxsl.com";
const uint16_t MQTT_PORT = 8883;
const char* MQTT_ID     = "central-01";
const char* MQTT_USER   = "central-01";
const char* MQTT_PASS = SECRET_MQTT_PASS;

static const char CA_CERT[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDjjCCAnagAwIBAgIQAzrx5qcRqaC7KGSxHQn65TANBgkqhkiG9w0BAQsFADBh
MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
d3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH
MjAeFw0xMzA4MDExMjAwMDBaFw0zODAxMTUxMjAwMDBaMGExCzAJBgNVBAYTAlVT
MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5j
b20xIDAeBgNVBAMTF0RpZ2lDZXJ0IEdsb2JhbCBSb290IEcyMIIBIjANBgkqhkiG9
w0BAQEFAAOCAQ8AMIIBCgKCAQEAuzfNNNx7a8myaJCtSnX/RrohCgiN9RlUyfuI
2/Ou8jqJkTx65qsGGmvPrC3oXgkkRLpimn7Wo6h+4FR1IAWsULecYxpsMNzaHxmx
1x7e/dfgy5SDN67sH0NO3Xss0r0upS/kqbitOtSZpLYl6ZtrAGCSYP9PIUkY92eQ
q2EGnI/yuum06ZIya7XzV+hdG82MHauVBJVJ8zUtluNJbd134/tJS7SsVQepj5Wz
tCO7TG1F8PapspUwtP1MVYwnSlcUfIKdzXOS0xZKBgyMUNGPHgm+F6HmIcr9g+UQ
vIOlCsRnKPZzFBQ9RnbDhxSJITRNrw9FDKZJobq7nMWxM4MphQIDAQABo0IwQDAP
BgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBhjAdBgNVHQ4EFgQUTiJUIBiV
5uNu5g/6+rkS7QYXjzkwDQYJKoZIhvcNAQELBQADggEBAGBnKJRvDkhj6zHd6mcY
1Yl9PMWLSn/pvtsrF9+wX3N3KjITOYFnQoQj8kVnNeyIv/iPsGEMNKSuIEyExtv4
NeF22d+mQrvHRAiGfzZ0JFrabA0UWTW98kndth/Jsw1HKj2ZL7tcu7XUIOGZX1NG
Fdtom/DzMNU+MeKNhJ7jitralj41E6Vf8PlwUHBHQRFXGU7Aj64GxJUTFy8bJZ91
8rGOmaFvE7FBcf6IKshPECBV1/MUReXgRPTqh5Uykw7+U0b6LJ3/iyK5S9kJRaTe
pLiaWN0bfVKfjllDiIGknibVb63dDcY3fe0Dkhvld1927jyNxF1WW6LZZm6zNTfl
MrY=
-----END CERTIFICATE-----
)EOF";

// --- DONANIM PINLERI ---
const uint8_t RFID_SS    = 5, RFID_RST   = 22;
const uint8_t BTN_PAINT  = 26, BTN_WELD  = 25;
const uint8_t SERVO_PAINT_PIN = 14; // 1. Kapi (Boya Odasi) Servo Pini
const uint8_t SERVO_WELD_PIN  = 27; // 2. Kapi (Kaynak Odasi) Servo Pini

// --- KAPI DERECE VE HIZ AYARLARI ---
const int PAINT_CLOSED_DEG = 60;
const int PAINT_OPEN_DEG   = 0;

const int WELD_CLOSED_DEG  = 48;
const int WELD_OPEN_DEG    = 105;

const uint32_t SERVO_STEP_MS      = 20;   // Her 1 derece arasi bekleme (kucuk = daha hizli, buyuk = daha yavas)
const uint32_t DOOR_HOLD_OPEN_MS  = 7000; // Tam acik kalma suresi (7 saniye)

const uint32_t CARD_WINDOW_MS     = 8000;
const uint32_t RFID_COOLDOWN_MS   = 1200;
const uint32_t UPLINK_RETRY_MS    = 300000;
const uint32_t UPLINK_CONNECT_TIMEOUT_MS = 12000;
const uint8_t  OFFLINE_AP_CHANNEL = 6;
const uint32_t MQTT_RETRY_MS      = 10000;
const uint32_t QUEUE_FLUSH_MS     = 1000;
const size_t   QUEUE_LIMIT_BYTES  = 65536;
const size_t   MAX_OCCUPANTS      = 32;

// --- AYGIT VE KONTROL DURUMLARI ---
WebServer server(80);
WiFiClientSecure tls;
PubSubClient mqtt(tls);
MFRC522 reader(RFID_SS, RFID_RST);
Servo paintServo;
Servo weldServo;
const char* QUEUE_FILE = "/queue.jsonl";

unsigned long lastWifiAttempt = 0, lastMqttAttempt = 0, lastFlush = 0;
unsigned long uplinkAttemptStarted = 0;
bool waitingForUplink = false;
bool offlineMode = true;
bool internetAutoRetry = true;
unsigned long lastRfid = 0, deadline = 0;
String cardUid = "";
bool apStarted = false;
IPAddress paintNodeIp, weldNodeIp;
int centralConfigVer = 0;
String cardsConfig = "";
uint64_t commandRxEpoch = 0;
String centralBootId = "";

// ISR yalnizca olayi isaretler; RFID, HTTP ve servo islemleri loop'ta yapilir.
volatile bool paintEdge = false, weldEdge = false;
portMUX_TYPE buttonMux = portMUX_INITIALIZER_UNLOCKED;
uint32_t lastPaintPress = 0, lastWeldPress = 0;
void IRAM_ATTR onPaintButton() { portENTER_CRITICAL_ISR(&buttonMux); paintEdge = true; portEXIT_CRITICAL_ISR(&buttonMux); }
void IRAM_ATTR onWeldButton()  { portENTER_CRITICAL_ISR(&buttonMux); weldEdge = true; portEXIT_CRITICAL_ISR(&buttonMux); }

bool consumeButton(volatile bool& edge, uint32_t& last, uint32_t now) {
  portENTER_CRITICAL(&buttonMux);
  bool pending = edge;
  edge = false;
  portEXIT_CRITICAL(&buttonMux);
  // Kisa basma, HTTP/MQTT servis edilirken bitmis olsa bile kaybolmaz.
  if (!pending || now - last < 50) return false;
  last = now;
  return true;
}

uint64_t epochMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return tv.tv_sec > 1600000000 ? (uint64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000 : 0;
}
uint32_t lastPaintRx = 0, lastWeldRx = 0;
uint32_t lastPaintSeq = 0, lastWeldSeq = 0;

DoorController paintDoor{paintServo, "paint-01", PAINT_CLOSED_DEG, PAINT_OPEN_DEG, PAINT_CLOSED_DEG};
DoorController weldDoor{weldServo,  "weld-01", WELD_CLOSED_DEG, WELD_OPEN_DEG, WELD_CLOSED_DEG};

struct OccupantRecord {
  bool active = false;
  String uid = "";
  String currentRoom = ""; // "paint-01" veya "weld-01"
};
OccupantRecord occupants[MAX_OCCUPANTS];

// --- PERSONEL VE KAPI KONTROLU ---
int findOccupantIndex(const String& uid) {
  for (size_t i = 0; i < MAX_OCCUPANTS; ++i) {
    if (occupants[i].active && occupants[i].uid == uid) {
      return (int)i;
    }
  }
  return -1;
}

int findFreeOccupantSlot() {
  for (size_t i = 0; i < MAX_OCCUPANTS; ++i) {
    if (!occupants[i].active) return (int)i;
  }
  return -1;
}

int countRoomOccupants(const String& roomName) {
  int cnt = 0;
  for (size_t i = 0; i < MAX_OCCUPANTS; ++i) {
    if (occupants[i].active && occupants[i].currentRoom == roomName) {
      ++cnt;
    }
  }
  return cnt;
}

bool hasPaintOccupant() {
  return countRoomOccupants("paint-01") > 0;
}

void triggerDoorOpen(DoorController& d, unsigned long now) {
  d.state = DOOR_OPENING;
  d.lastStepMs = now;
  Serial.printf("[KAPI] %s aciliyor (%d -> %d)\n", d.name, d.currentAngle, d.openAngle);
}

void updateDoor(DoorController& d, unsigned long now) {
  if (d.state == DOOR_OPENING) {
    if (now - d.lastStepMs >= SERVO_STEP_MS) {
      d.lastStepMs = now;
      if (d.currentAngle < d.openAngle) {
        d.currentAngle++;
        d.servo.write(d.currentAngle);
      } else if (d.currentAngle > d.openAngle) {
        d.currentAngle--;
        d.servo.write(d.currentAngle);
      } else {
        d.state = DOOR_HOLD_OPEN;
        d.holdUntilMs = now + DOOR_HOLD_OPEN_MS;
        Serial.printf("[KAPI] %s tam acik (%lu ms sonra kapanacak)\n", d.name, (unsigned long)DOOR_HOLD_OPEN_MS);
      }
    }
  } else if (d.state == DOOR_HOLD_OPEN) {
    if (now >= d.holdUntilMs) {
      d.state = DOOR_CLOSING;
      d.lastStepMs = now;
      Serial.printf("[KAPI] %s kapaniyor (%d -> %d)\n", d.name, d.currentAngle, d.closedAngle);
    }
  } else if (d.state == DOOR_CLOSING) {
    if (now - d.lastStepMs >= SERVO_STEP_MS) {
      d.lastStepMs = now;
      if (d.currentAngle > d.closedAngle) {
        d.currentAngle--;
        d.servo.write(d.currentAngle);
      } else if (d.currentAngle < d.closedAngle) {
        d.currentAngle++;
        d.servo.write(d.currentAngle);
      } else {
        d.state = DOOR_IDLE_CLOSED;
      }
    }
  }
}

// --- WIFI VE YEREL AG ---
void logNetwork() {
  Serial.printf("[AP] IP=%s clients=%d | [STA] status=%d IP=%s CH=%d\n",
    WiFi.softAPIP().toString().c_str(), WiFi.softAPgetStationNum(),
    WiFi.status(), WiFi.localIP().toString().c_str(), WiFi.channel());
}

void onWifiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  switch (event) {
    case ARDUINO_EVENT_WIFI_STA_CONNECTED:
      Serial.println("[STA] Mete baglandi (L2)"); break;
    case ARDUINO_EVENT_WIFI_STA_GOT_IP:
      Serial.println("[STA] IP alindi"); break;
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
      Serial.printf("[STA] Baglanti kesildi reason=%u\n", info.wifi_sta_disconnected.reason);
      break;
    case ARDUINO_EVENT_WIFI_AP_STACONNECTED:
      Serial.println("[AP] Yerel cihaz baglandi"); break;
    case ARDUINO_EVENT_WIFI_AP_STADISCONNECTED:
      Serial.println("[AP] Yerel cihaz ayrildi"); break;
    default: break;
  }
}

void startLocalOnly() {
  waitingForUplink = false;
  offlineMode = true;
  WiFi.mode(WIFI_AP);
  WiFi.softAPdisconnect(true);
  IPAddress ip(192,168,4,1), gw(192,168,4,1), mask(255,255,255,0);
  WiFi.softAPConfig(ip, gw, mask);
  apStarted = WiFi.softAP(LOCAL_SSID, LOCAL_PASS, OFFLINE_AP_CHANNEL, 0, 4);
  Serial.printf("[LOCAL] Bulgur %s AP-only IP=%s Kanal=%d\n",
    apStarted ? "ACIK" : "HATA", WiFi.softAPIP().toString().c_str(), OFFLINE_AP_CHANNEL);
}

void attemptUplink() {
  if (waitingForUplink || WiFi.status() == WL_CONNECTED) return;
  lastWifiAttempt = millis();
  Serial.println("[UPLINK] Mete araniyor (kisa AP kesintisi olabilir)");
  WiFi.mode(WIFI_AP_STA);
  int count = WiFi.scanNetworks(false, true);
  int bestChannel = -1, bestRssi = -1000;
  for (int i = 0; i < count; ++i) {
    if (WiFi.SSID(i) == UPLINK_SSID && WiFi.RSSI(i) > bestRssi) {
      bestChannel = WiFi.channel(i); bestRssi = WiFi.RSSI(i);
    }
  }
  WiFi.scanDelete();
  if (bestChannel < 0) {
    Serial.println("[UPLINK] Mete yok; yerel moda donuluyor");
    startLocalOnly();
    return;
  }
  WiFi.softAPdisconnect(true);
  IPAddress ip(192,168,4,1), gw(192,168,4,1), mask(255,255,255,0);
  WiFi.softAPConfig(ip, gw, mask);
  apStarted = WiFi.softAP(LOCAL_SSID, LOCAL_PASS, bestChannel, 0, 4);
  Serial.printf("[AP] Bulgur %s kanal=%d\n", apStarted ? "ACIK" : "HATA", bestChannel);
  WiFi.begin(UPLINK_SSID, UPLINK_PASS);
  waitingForUplink = true;
  offlineMode = false;
  uplinkAttemptStarted = millis();
}

void startNetwork() {
  WiFi.persistent(false);
  WiFi.onEvent(onWifiEvent);
  WiFi.setSleep(false);
  startLocalOnly();
  attemptUplink();
}

void ensureUplink(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) {
    waitingForUplink = false;
    offlineMode = false;
    return;
  }
  if (waitingForUplink) {
    if (now - uplinkAttemptStarted >= UPLINK_CONNECT_TIMEOUT_MS) {
      Serial.println("[UPLINK] Zaman asimi; Bulgur AP-only'a donuluyor");
      WiFi.disconnect(false, false);
      delay(80);
      startLocalOnly();
    }
    return;
  }
  if (internetAutoRetry && now - lastWifiAttempt >= UPLINK_RETRY_MS) {
    attemptUplink();
  }
}

// --- MQTT OLAY KUYRUGU ---
bool queueEvent(const String& topic, const String& payload) {
  if (!LittleFS.exists(QUEUE_FILE)) {
    File init = LittleFS.open(QUEUE_FILE, FILE_WRITE);
    if (init) init.close();
  }
  File f = LittleFS.open(QUEUE_FILE, FILE_APPEND);
  if (!f) return false;
  if (f.size() + topic.length() + payload.length() + 3 > QUEUE_LIMIT_BYTES) {
    Serial.println("[KUYRUK] Doldu; yeni kayit reddedildi");
    f.close(); return false;
  }
  f.print(topic); f.print('|'); f.println(payload);
  f.close(); return true;
}

bool sendEvent(const String& topic, const String& payload) {
  if (mqtt.connected() && mqtt.publish(topic.c_str(), payload.c_str(), false)) {
    Serial.printf("[MQTT] Gitti %s\n", topic.c_str()); return true;
  }
  bool ok = queueEvent(topic, payload);
  Serial.printf("[OFFLINE] %s\n", ok ? "Kaydedildi" : "Kayit basarisiz");
  return ok;
}

void flushQueue() {
  if (!mqtt.connected() || !LittleFS.exists(QUEUE_FILE)) return;
  File input = LittleFS.open(QUEUE_FILE, FILE_READ);
  if (!input || input.size() == 0) { if (input) input.close(); return; }
  File output = LittleFS.open("/queue.tmp", FILE_WRITE);
  if (!output) { input.close(); return; }
  bool failed = false;
  int processed = 0;
  while (input.available()) {
    String line = input.readStringUntil('\n'); line.trim();
    if (line.isEmpty()) continue;
    int pos = line.indexOf('|');
    if (pos <= 0) continue;
    if (!failed && processed < 25) {
      String topic = line.substring(0, pos), payload = line.substring(pos + 1);
      const bool telemetry = topic.endsWith("/telemetry");
      String wire = payload;
      if (telemetry && payload.endsWith("}")) {
        uint64_t txEpoch = epochMs();
        char epochBuf[24];
        snprintf(epochBuf, sizeof(epochBuf), "%llu", (unsigned long long)txEpoch);
        wire = payload.substring(0, payload.length() - 1) +
          ",\"center_tx_ms\":" + String(millis()) +
          ",\"center_tx_epoch_ms\":" + (txEpoch ? String(epochBuf) : String("null")) +
          ",\"center_tx_boot\":\"" + centralBootId + "\"}";
      }
      if (mqtt.publish(topic.c_str(), wire.c_str(), false)) {
        ++processed; mqtt.loop(); continue;
      }
      failed = true;
    }
    output.println(line);
  }
  input.close(); output.close();
  LittleFS.remove(QUEUE_FILE);
  LittleFS.rename("/queue.tmp", QUEUE_FILE);
  if (processed) Serial.printf("[KUYRUK] %d kayit gonderildi\n", processed);
}

// --- KOMUT VE AYAR ILETISIMI ---
String jsonStringField(const String& json, const char* key) {
  String token = "\"" + String(key) + "\"";
  int p = json.indexOf(token), colon = p < 0 ? -1 : json.indexOf(':', p + token.length());
  int q1 = colon < 0 ? -1 : json.indexOf('"', colon + 1), q2 = q1 < 0 ? -1 : json.indexOf('"', q1 + 1);
  return (q1 >= 0 && q2 > q1) ? json.substring(q1 + 1, q2) : "";
}

void publishCommandAck(const String& dev, const String& id, const char* status, const char* reason = nullptr,
                       uint32_t roomRttMs = 0, uint32_t centerRxMs = 0, uint32_t roomApplyMs = 0) {
  String ack = "{\"v\":1,\"dev\":\"" + dev + "\",\"id\":\"" + id +
               "\",\"status\":\"" + status + "\"";
  if (reason && *reason) ack += ",\"reason\":\"" + String(reason) + "\"";
  if (centerRxMs) ack += ",\"center_rx_ms\":" + String(centerRxMs);
  if (commandRxEpoch) {
    char epochBuf[24];
    snprintf(epochBuf, sizeof(epochBuf), "%llu", (unsigned long long)commandRxEpoch);
    ack += ",\"center_rx_epoch_ms\":" + String(epochBuf);
  }
  if (roomRttMs) ack += ",\"room_http_rtt_ms\":" + String(roomRttMs);
  if (roomApplyMs) ack += ",\"room_apply_ms\":" + String(roomApplyMs);
  ack += "}";
  sendEvent("fab/v1/" + dev + "/cmd/ack", ack);
}

void publishCentralState() {
  String state = "{\"v\":1,\"dev\":\"central-01\",\"cfg_ver\":" + String(centralConfigVer) +
                 ",\"buffered\":0,\"dropped\":0}";
  sendEvent("fab/v1/central-01/state", state);
}

bool cardKnown(const String& uid) {
  return cardsConfig.length() > 0 && cardsConfig.indexOf("\"uid\":\"" + uid + "\"") >= 0;
}

bool postRoomRequest(const IPAddress& ip, const char* path, const String& body, String& response) {
  if (ip == IPAddress()) return false;
  HTTPClient http;
  http.setTimeout(1800);
  String url = "http://" + ip.toString() + path;
  if (!http.begin(url)) return false;
  http.addHeader("Content-Type", "application/json");
  int code = http.POST((uint8_t*)body.c_str(), body.length());
  response = http.getString();
  http.end();
  return code == 200;
}

void onMqttMessage(char* topicRaw, byte* payload, unsigned int len) {
  const uint32_t commandRxMs = millis();
  commandRxEpoch = epochMs();
  String topic(topicRaw), body;
  body.reserve(len + 1);
  for (unsigned int i = 0; i < len; ++i) body += (char)payload[i];
  Serial.printf("[MQTT KOMUT] %s: %s\n", topic.c_str(), body.c_str());
  bool isCommand = topic.endsWith("/cmd");
  bool isConfig = topic.endsWith("/config");
  if (!isCommand && !isConfig) return;

  int suffixLen = isCommand ? 4 : 7;
  String dev = topic.substring(String("fab/v1/").length(), topic.length() - suffixLen);
  if (isConfig) {
    if (dev == "central-01") {
      int p = body.indexOf("\"ver\"");
      int colon = p < 0 ? -1 : body.indexOf(':', p);
      if (colon >= 0) centralConfigVer = body.substring(colon + 1).toInt();
      cardsConfig = body;
      File cfg = LittleFS.open("/cards.json", FILE_WRITE);
      if (cfg) { cfg.print(body); cfg.close(); }
      Serial.printf("[CONFIG] Kart listesi uygulandi, ver=%d\n", centralConfigVer);
      publishCentralState();
      return;
    }
    IPAddress target = dev == "paint-01" ? paintNodeIp : dev == "weld-01" ? weldNodeIp : IPAddress();
    String ignored;
    postRoomRequest(target, "/config", body, ignored);
    return;
  }

  String id = jsonStringField(body, "id");
  String cmd = jsonStringField(body, "cmd");
  if (id.isEmpty() || cmd.isEmpty()) return;

  if (dev == "central-01" && cmd == "resync") {
    publishCommandAck(dev, id, "ok");
    return;
  }
  if (dev == "central-01" && cmd == "open_door") {
    String room = jsonStringField(body, "room");
    if (room == "paint-01") triggerDoorOpen(paintDoor, millis());
    else if (room == "weld-01") triggerDoorOpen(weldDoor, millis());
    else { publishCommandAck(dev, id, "rejected", "bad_args"); return; }
    publishCommandAck(dev, id, "ok");
    return;
  }

  IPAddress target;
  if (dev == "paint-01") target = paintNodeIp;
  else if (dev == "weld-01") target = weldNodeIp;
  else {
    publishCommandAck(dev, id, "rejected", "unknown_cmd");
    return;
  }

  String roomReply;
  const uint32_t txStart = millis();
  if (!postRoomRequest(target, "/command", body, roomReply)) {
    publishCommandAck(dev, id, "rejected", "room_offline", millis() - txStart, commandRxMs);
    return;
  }
  String status = jsonStringField(roomReply, "status");
  String reason = jsonStringField(roomReply, "reason");
  if (status != "ok" && status != "rejected" && status != "expired") status = "rejected";
  const int applyPos = roomReply.indexOf("\"room_apply_ms\"");
  const uint32_t roomApply = applyPos < 0 ? 0 : (uint32_t)roomReply.substring(roomReply.indexOf(':', applyPos) + 1).toInt();
  publishCommandAck(dev, id, status.c_str(), reason.isEmpty() ? nullptr : reason.c_str(),
                    millis() - txStart, commandRxMs, roomApply);
}

void ensureMqtt(unsigned long now) {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) { mqtt.loop(); return; }
  if (now - lastMqttAttempt < MQTT_RETRY_MS) return;
  lastMqttAttempt = now;
  Serial.println("[MQTT] Buluta baglaniyor...");
  String offline = "{\"v\":1,\"dev\":\"central-01\",\"online\":false}";
  if (mqtt.connect(MQTT_ID, MQTT_USER, MQTT_PASS,
        "fab/v1/central-01/status", 1, true, offline.c_str())) {
    mqtt.publish("fab/v1/central-01/status",
      "{\"v\":1,\"dev\":\"central-01\",\"online\":true}", true);
    mqtt.subscribe("fab/v1/+/cmd");
    mqtt.subscribe("fab/v1/+/config");
    Serial.println("[MQTT] Baglandi");
  } else Serial.printf("[MQTT] rc=%d\n", mqtt.state());
}

// --- RFID ISLEMLERI ---
String readUid() {
  String uid;
  for (byte i = 0; i < reader.uid.size; ++i) {
    if (reader.uid.uidByte[i] < 16) uid += '0';
    uid += String(reader.uid.uidByte[i], HEX);
  }
  uid.toUpperCase(); return uid;
}

void handleButton(uint8_t doorNum, DoorController& targetDoor, unsigned long now) {
  if (cardUid.isEmpty() || now > deadline) {
    Serial.println("[RFID] Once kart okutun");
    return;
  }

  String activeUid = cardUid;
  cardUid = "";
  deadline = 0;

  if (!cardKnown(activeUid)) {
    Serial.printf("[RFID] Taninmayan kart: %s\n", activeUid.c_str());
    sendEvent("fab/v1/central-01/event", "{\"v\":1,\"dev\":\"central-01\",\"type\":\"access\",\"uid\":\"" + activeUid + "\",\"room\":\"" + String(targetDoor.name) + "\",\"dir\":null,\"granted\":false,\"reason\":\"unknown_card\"}");
    return;
  }

  int occIdx = findOccupantIndex(activeUid);
  const char* action = "enter";

  if (occIdx >= 0) {
    if (occupants[occIdx].currentRoom == targetDoor.name) {
      action = "exit";
      occupants[occIdx].active = false;
      occupants[occIdx].uid = "";
      occupants[occIdx].currentRoom = "";
      Serial.printf("[ODA] Kart %s %s odasindan cikti\n", activeUid.c_str(), targetDoor.name);
    } else {
      Serial.printf("[KILIT] Kart %s su an '%s' odasinda! Disari cikmadan '%s' acilamaz.\n",
        activeUid.c_str(), occupants[occIdx].currentRoom.c_str(), targetDoor.name);
      return;
    }
  } else {
    int slot = findFreeOccupantSlot();
    if (slot < 0) {
      Serial.println("[ODA] Kapasite dolu, yeni giris kaydedilemedi");
      return;
    }
    occupants[slot].active = true;
    occupants[slot].uid = activeUid;
    occupants[slot].currentRoom = targetDoor.name;
    Serial.printf("[ODA] Kart %s '%s' odasina girdi\n", activeUid.c_str(), targetDoor.name);
  }

  triggerDoorOpen(targetDoor, now);

  String msg = "{\"v\":1,\"dev\":\"central-01\",\"uid\":\"" + activeUid +
    "\",\"door\":" + String(doorNum) +
    ",\"room\":\"" + String(targetDoor.name) +
    "\",\"action\":\"" + String(action) +
    "\",\"ms\":" + String(now) + "}";
  sendEvent("fab/v1/central-01/door", msg);
}

// --- ODA HTTP ILETISIMI ---
String extractRoom(const String& body) {
  int idx = body.indexOf("\"room\"");
  if (idx < 0) return "";
  int colon = body.indexOf(':', idx), q1 = body.indexOf('"', colon + 1), q2 = body.indexOf('"', q1 + 1);
  if (colon < 0 || q1 < 0 || q2 < 0) return "";
  return body.substring(q1 + 1, q2);
}

void handleTelemetry() {
  const uint32_t received = millis();
  const uint64_t receivedEpoch = epochMs();
  String body = server.arg("plain");
  if (body.length() < 2 || body.length() > 700 || body[0] != '{' || body[body.length() - 1] != '}') {
    server.send(400, "text/plain", "Gecersiz JSON boyutu/formati"); return;
  }
  String room = extractRoom(body);
  if (room != "paint-01" && room != "weld-01" && room != "welding-01") {
    server.send(400, "text/plain", "Gecersiz room"); return;
  }
  if (room == "welding-01") room = "weld-01";
  // Oda uptime degeri farkli saat alanindadir; merkezi gecikme hesabi icin cikarmayin.
  const int seqAt = body.indexOf("\"sample_seq\"");
  const uint32_t sampleSeq = seqAt < 0 ? 0 : (uint32_t)body.substring(body.indexOf(':', seqAt) + 1).toInt();
  IPAddress peer = server.client().remoteIP();
  if (room == "paint-01") { paintNodeIp = peer; lastPaintRx = received; lastPaintSeq = sampleSeq; }
  else { weldNodeIp = peer; lastWeldRx = received; lastWeldSeq = sampleSeq; }
  String topic = "fab/v1/" + room + "/telemetry";
  // Boyut denetimi yukarida; merkezin saat alanlari MQTT tamponuna sigmalidir.
  char epochBuf[24];
  snprintf(epochBuf, sizeof(epochBuf), "%llu", (unsigned long long)receivedEpoch);
  String enriched = body.substring(0, body.length() - 1) +
    ",\"center_rx_ms\":" + String(received) + ",\"center_rx_epoch_ms\":" +
    (receivedEpoch ? String(epochBuf) : String("null")) +
    ",\"center_boot\":\"" + centralBootId + "\"}";
  bool accepted = queueEvent(topic, enriched);
  server.send(accepted ? 200 : 507, "text/plain", accepted ? "OK" : "QUEUE_FULL");
  if (accepted) Serial.printf("[NODE] %s %s\n", room.c_str(), body.c_str());
}

void handleState() {
  String body = server.arg("plain");
  String room = extractRoom(body);
  if (room == "welding-01") room = "weld-01";
  if (room != "paint-01" && room != "weld-01") {
    server.send(400, "text/plain", "Gecersiz room"); return;
  }
  IPAddress peer = server.client().remoteIP();
  if (room == "paint-01") paintNodeIp = peer; else weldNodeIp = peer;
  bool accepted = sendEvent("fab/v1/" + room + "/state", body);
  server.send(accepted ? 200 : 507, "text/plain", accepted ? "OK" : "QUEUE_FULL");
}

void handleOccupancy() {
  String room = server.hasArg("room") ? server.arg("room") : "weld-01";
  if (room == "welding-01") room = "weld-01";
  if (room != "paint-01" && room != "weld-01") {
    server.send(400, "text/plain", "Gecersiz room");
    return;
  }
  int cnt = countRoomOccupants(room);
  server.send(200, "text/plain", String(cnt));
}

void handlePaintDoor() {
  server.send(200, "text/plain", hasPaintOccupant() ? "1" : "0");
}

// --- KURULUM ---
void setup() {
  centralBootId = String((uint32_t)esp_random(), HEX);
  Serial.begin(115200); delay(300);
  pinMode(BTN_PAINT, INPUT_PULLUP); pinMode(BTN_WELD, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(BTN_PAINT), onPaintButton, FALLING);
  attachInterrupt(digitalPinToInterrupt(BTN_WELD), onWeldButton, FALLING);

  paintServo.setPeriodHertz(50);
  weldServo.setPeriodHertz(50);
  paintServo.attach(SERVO_PAINT_PIN, 500, 2400);
  weldServo.attach(SERVO_WELD_PIN, 500, 2400);
  paintServo.write(PAINT_CLOSED_DEG);
  weldServo.write(WELD_CLOSED_DEG);

  SPI.begin(); reader.PCD_Init(RFID_SS, RFID_RST);
  Serial.printf("[RFID] Version=0x%02X\n", reader.PCD_ReadRegister(MFRC522::VersionReg));
  if (!LittleFS.begin(true)) Serial.println("[FS] Baslatilamadi");
  if (LittleFS.exists("/cards.json")) {
    File cfg = LittleFS.open("/cards.json", FILE_READ);
    if (cfg) { cardsConfig = cfg.readString(); cfg.close(); }
  }
  startNetwork();
  configTime(0, 0, "pool.ntp.org", "time.google.com");

  server.on("/telemetry", HTTP_POST, handleTelemetry);
  server.on("/state", HTTP_POST, handleState);
  server.on("/occupancy", HTTP_GET, handleOccupancy);
  server.on("/paint-door", HTTP_GET, handlePaintDoor);
  server.on("/health", HTTP_GET, []() {
    String s = "{\"ap\":\"Bulgur\",\"clients\":" + String(WiFi.softAPgetStationNum()) +
       ",\"uplink\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + "}";
    server.send(200, "application/json", s);
  });
  server.on("/metrics", HTTP_GET, []() {
    String s = "{\"paint_seq\":" + String(lastPaintSeq) + ",\"paint_rx_ms\":" + String(lastPaintRx) +
      ",\"weld_seq\":" + String(lastWeldSeq) + ",\"weld_rx_ms\":" + String(lastWeldRx) +
      ",\"queue_bytes\":" + String(LittleFS.exists(QUEUE_FILE) ? LittleFS.open(QUEUE_FILE, FILE_READ).size() : 0) + "}";
    server.send(200, "application/json", s);
  });
  server.begin();

  tls.setTimeout(2);
  tls.setCACert(CA_CERT);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setKeepAlive(30);
  mqtt.setSocketTimeout(2);
  mqtt.setCallback(onMqttMessage);
  Serial.println("[MERKEZ] HTTP /telemetry, /state, /occupancy, /paint-door, /health ve servo kapilar hazir");
}

// --- ANA DONGU ---
void loop() {
  unsigned long now = millis();
  server.handleClient();
  ensureUplink(now);
  if (!waitingForUplink && WiFi.status() == WL_CONNECTED) ensureMqtt(now);

  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n'); cmd.trim(); cmd.toUpperCase();
    if (cmd == "LOCAL") { internetAutoRetry = false; startLocalOnly(); }
    else if (cmd == "NET") { internetAutoRetry = true; if (WiFi.status() != WL_CONNECTED) attemptUplink(); }
    else if (cmd == "AUTO") { internetAutoRetry = true; Serial.println("[UPLINK] Otomatik arama acik"); }
    else if (cmd == "DURUM") {
      logNetwork();
      Serial.printf("[BOYA] Kisi=%d | KaynakKisi=%d\n",
        countRoomOccupants("paint-01"), countRoomOccupants("weld-01"));
    }
  }

  if (mqtt.connected() && now - lastFlush >= QUEUE_FLUSH_MS) {
    lastFlush = now; flushQueue();
  }

  if (!cardUid.isEmpty() && now > deadline) {
    cardUid = ""; deadline = 0; Serial.println("[RFID] Kart zaman asimi");
  }

  if (now - lastRfid >= RFID_COOLDOWN_MS &&
      reader.PICC_IsNewCardPresent() && reader.PICC_ReadCardSerial()) {
    cardUid = readUid(); deadline = now + CARD_WINDOW_MS; lastRfid = now;
    Serial.printf("[RFID] Kart %s | 8 sn icinde buton\n", cardUid.c_str());
    reader.PICC_HaltA(); reader.PCD_StopCrypto1();
  }

  if (consumeButton(paintEdge, lastPaintPress, now)) handleButton(1, paintDoor, now);
  if (consumeButton(weldEdge, lastWeldPress, now)) handleButton(2, weldDoor, now);

  updateDoor(paintDoor, now);
  updateDoor(weldDoor, now);

  static unsigned long lastStat = 0;
  if (now - lastStat >= 10000) { lastStat = now; logNetwork(); }
}

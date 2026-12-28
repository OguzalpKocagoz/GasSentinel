#include <Arduino.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "secrets.h yok: secrets.example.h dosyasini secrets.h adiyla kopyalayip parolalari yazin."
#endif
#include <WiFi.h>
#include <WebServer.h>
#include <DHT.h>
#include <ArduinoJson.h>

// GAS SENTINEL - BOYA ODASI / RASPBERRY PI PICO W
// Arduino-Pico (Earle Philhower)


// --- AG VE CIHAZ KIMLIGI ---
const char* AP_SSID = SECRET_AP_SSID;
const char* AP_PASS = SECRET_AP_PASS;

const IPAddress CENTRAL_IP(192, 168, 4, 1);
const uint16_t CENTRAL_PORT = 80;

const char* DEV_ID  = "room-picow-01";
const char* ROOM_ID = "paint-01";

// --- SENSOR VE AKTUATOR PINLERI ---
const uint8_t PIN_FAN     = 15;
const uint8_t PIN_DHT     = 26;
const uint8_t PIN_GAS_ADC = 27;

#define BUZZER_PIN    17
#define LED_ALARM_PIN 18

DHT dht(PIN_DHT, DHT22);
WebServer commandServer(80);

// --- NEM ESIKLERI ---
float humOpenTh = 60.0f, humCloseTh = 52.0f, humDangerTh = 80.0f;

// --- GAZ ESIKLERI (HAM ADC) ---
int gasOnAdc  = 1500;
int gasOffAdc = 1350;
int gasDangerAdc = 2500;

// --- ZAMANLAMA AYARLARI ---
const unsigned long SENSOR_INTERVAL_MS = 3000;
const unsigned long SEND_INTERVAL_MS   = 5000;
const unsigned long OCC_INTERVAL_MS    = 3000;
const unsigned long WIFI_RETRY_MS      = 10000;
const unsigned long STATUS_INTERVAL_MS = 10000;
const unsigned long GAS_WARMUP_MS      = 120000;
const unsigned long BUZZ_TOGGLE_MS     = 350;
const unsigned long WARN_BEEP_MS       = 300;
const unsigned long WARN_GAP_MS        = 300;
const unsigned long WARN_CYCLE_MS      = 10000;
const unsigned long MANUAL_TIMEOUT_MS  = 600000;
const unsigned int  BUZZ_FREQ_HZ       = 2000;

enum ActMode {
  ACT_AUTO,
  ACT_ON,
  ACT_OFF
};

// --- SENSOR, PERSONEL VE KONTROL DURUMLARI ---
bool fanAcik = false;
bool otomatikMod = true;
bool gasAlarm = false;
bool humAlarm = false;
bool paintDoorOpen = false; // Boya odasinda iceride personel var mi (1 = var, 0 = yok)
bool manualDoorOverride = false;

ActMode ledMode = ACT_AUTO;
ActMode buzzMode = ACT_AUTO;

bool alarmLedAcik = false;
bool buzzerSesAcik = false;

float sicaklik = NAN;
float nem = NAN;
int gasADC = 0;
float gasPercent = 0;

unsigned long lastSensor = 0;
uint32_t sampleSequence = 0, lastSampleMs = 0;
uint32_t lastHttpRttMs = 0;
unsigned long lastSend = 0;
unsigned long lastOccTime = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastStatus = 0;
unsigned long lastAlive = 0;
unsigned long lastBuzzToggle = 0;
uint32_t alarmStartedMs = 0, fanDelayMs = 0, fanSampleSeq = 0;
int alarmLevel = 0, previousAlarmLevel = -1;
unsigned long manualUntil = 0;
unsigned long telemetryIntervalMs = SEND_INTERVAL_MS;
int cfgVer = 0;

bool wifiBagliydi = false;

const char* resetReasonName() {
  switch (rp2040.getResetReason()) {
    case RP2040::PWRON_RESET: return "PWRON_RESET";
    case RP2040::RUN_PIN_RESET: return "RUN_PIN_RESET";
    case RP2040::SOFT_RESET: return "SOFT_RESET";
    case RP2040::WDT_RESET: return "WDT_RESET";
    case RP2040::DEBUG_RESET: return "DEBUG_RESET";
    case RP2040::GLITCH_RESET: return "GLITCH_RESET";
    case RP2040::BROWNOUT_RESET: return "BROWNOUT_RESET";
    default: return "UNKNOWN_RESET";
  }
}

// --- FAN, LED VE BUZZER KONTROLU ---

void setFan(bool ac) {
  if (fanAcik == ac) return;

  fanAcik = ac;
  digitalWrite(PIN_FAN, ac ? HIGH : LOW);
  fanDelayMs = millis() - lastSampleMs; // GPIO komutu; fiziksel donus sensorle dogrulanmiyor
  fanSampleSeq = sampleSequence;

  Serial.println(
    ac ? "[BOYA-FAN] ACILDI" : "[BOYA-FAN] KAPANDI"
  );
}

void setAlarmLed(bool ac) {
  if (alarmLedAcik == ac) return;

  alarmLedAcik = ac;
  digitalWrite(LED_ALARM_PIN, ac ? HIGH : LOW);

  Serial.printf(
    "[BOYA-LED] %s (ICERIDE=%d)\n",
    ac ? "ACIK" : "KAPALI",
    paintDoorOpen ? 1 : 0
  );
}

void setBuzzerTone(bool ac) {
  if (buzzerSesAcik == ac) return;

  buzzerSesAcik = ac;
  if (ac) {
    tone(BUZZER_PIN, BUZZ_FREQ_HZ);
    Serial.println("[BOYA-BUZZER] SES ACIK");
  } else {
    noTone(BUZZER_PIN);
    digitalWrite(BUZZER_PIN, LOW);
    Serial.println("[BOYA-BUZZER] SES KAPALI");
  }
}

bool isThreeBeepPattern(unsigned long now) {
  uint32_t phase = (now - alarmStartedMs) % WARN_CYCLE_MS;
  return phase < WARN_BEEP_MS ||
         (phase >= WARN_BEEP_MS + WARN_GAP_MS && phase < 2 * WARN_BEEP_MS + WARN_GAP_MS) ||
         (phase >= 2 * (WARN_BEEP_MS + WARN_GAP_MS) && phase < 2 * (WARN_BEEP_MS + WARN_GAP_MS) + WARN_BEEP_MS);
}

bool isDangerPattern(unsigned long now) {
  uint32_t phase = (now - alarmStartedMs) % 5000;
  return phase < 500 || (phase >= 1000 && phase < 1500) || (phase >= 2000 && phase < 4500);
}

bool dangerActive() {
  return gasADC >= gasDangerAdc || (!isnan(nem) && nem >= humDangerTh);
}

const char* levelName() {
  if (dangerActive()) return "danger";
  if (millis() < GAS_WARMUP_MS || sampleSequence == 0) return "warmup";
  return gasAlarm || humAlarm ? "warn" : "normal";
}

void updateAlarmOutputs(unsigned long now) {
  alarmLevel = dangerActive() ? 2 :
               (gasAlarm || humAlarm ? 1 : 0);
  if (alarmLevel != previousAlarmLevel) { alarmStartedMs = now; previousAlarmLevel = alarmLevel; }
  uint32_t phase = now - alarmStartedMs;

  bool hedefLed = false;
  if (alarmLevel == 2) {
    hedefLed = (phase / 250) % 2 == 0;
  } else if (ledMode == ACT_ON) {
    hedefLed = true;
  } else if (ledMode == ACT_OFF) {
    hedefLed = false;
  } else {
    // Boya odasinda iceride biri varsa (veya ortam alarmi varsa) LED yanik kalir, kimse yoksa soner
    hedefLed = paintDoorOpen;
  }
  setAlarmLed(hedefLed);

  if (alarmLevel == 2) {
    setBuzzerTone(isDangerPattern(now));
    return;
  }
  if (buzzMode == ACT_ON) {
    setBuzzerTone(true);
    return;
  }

  if (buzzMode == ACT_OFF) {
    setBuzzerTone(false);
    return;
  }

  if (alarmLevel == 1) {
    setBuzzerTone(isThreeBeepPattern(now));
  } else setBuzzerTone(false);
}

// --- MERKEZDEN KISI BILGISI ---

void pollOccupancy() {
  if (manualDoorOverride) return;
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  WiFiClient client;
  client.setTimeout(300);

  if (!client.connect(CENTRAL_IP, CENTRAL_PORT)) {
    Serial.println("[BOYA-HTTP] Merkeze baglanilamadi");
    return;
  }

  client.print("GET /occupancy?room=paint-01 HTTP/1.1\r\n");
  client.print("Host: 192.168.4.1\r\n");
  client.print("Connection: close\r\n\r\n");
  client.flush();

  unsigned long startWait = millis();
  while (!client.available() && client.connected() && millis() - startWait < 500) {
    delay(5);
  }

  String raw = "";
  while (client.available()) {
    raw += client.readString();
  }
  client.stop();

  int bodyIdx = raw.indexOf("\r\n\r\n");
  String body = (bodyIdx >= 0) ? raw.substring(bodyIdx + 4) : raw;
  body.trim();

  bool validCount = body.length() > 0;
  for (size_t i = 0; i < body.length(); ++i) {
    if (!isDigit(body[i])) validCount = false;
  }
  if (validCount) {
    paintDoorOpen = body.toInt() > 0;
  } else {
    Serial.printf("[BOYA-PERSONEL] Beklenmeyen doluluk yaniti: %s\n", body.c_str());
  }
}

// --- SENSOR OKUMA ---

int readGasADC() {
  unsigned long toplam = 0;

  for (int i = 0; i < 16; i++) {
    toplam += analogRead(PIN_GAS_ADC);
    delayMicroseconds(200);
  }

  return toplam / 16;
}

// --- SENSORLER VE OTOMATIK KONTROL ---

void readSensors() {
  lastSampleMs = millis();
  ++sampleSequence;
  gasADC = readGasADC();
  gasPercent = (gasADC / 4095.0f) * 100.0f;

  float yeniNem = dht.readHumidity();
  float yeniSicaklik = dht.readTemperature();

  if (!isnan(yeniNem) && !isnan(yeniSicaklik)) {
    nem = yeniNem;
    sicaklik = yeniSicaklik;

    if (nem >= humOpenTh) {
      humAlarm = true;
    } else if (nem <= humCloseTh) {
      humAlarm = false;
    }
  } else {
    Serial.println("[BOYA-SENSOR] AM2120 Okuma hatasi, onceki alarm korunuyor");
    nem = NAN;
    sicaklik = NAN;
  }

  if (millis() >= GAS_WARMUP_MS) {
    if (gasADC >= gasOnAdc) {
      gasAlarm = true;
    } else if (gasADC <= gasOffAdc) {
      gasAlarm = false;
    }
  }

  if (otomatikMod || dangerActive()) {
    setFan(gasAlarm || humAlarm || gasADC >= gasDangerAdc || (!isnan(nem) && nem >= humDangerTh));
  }

  Serial.printf("[SENSOR] Gaz=%.2f%% Sicaklik=%.2f Nem=%.2f (t=%lu)\n",
                gasPercent, sicaklik, nem, (unsigned long)millis());
  Serial.printf(
    "[BOYA-ALARM] Gaz=%d Hum=%d Iceride=%d LED=%d BUZZ=%d FAN=%s AUTO=%d\n",
    gasAlarm, humAlarm, paintDoorOpen,
    alarmLedAcik, buzzerSesAcik,
    fanAcik ? "ACIK" : "KAPALI", otomatikMod
  );
}

// --- WIFI VE TELEMETRI ---

void ensureWiFi(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiBagliydi) {
      wifiBagliydi = true;
      Serial.println("[BOYA-WIFI] Bulgur agina baglandi (L2)");
      Serial.printf("[BOYA-WIFI] IP alindi: %s\n", WiFi.localIP().toString().c_str());
    }
    return;
  }

  if (wifiBagliydi) {
    wifiBagliydi = false;
    Serial.println("[BOYA-WIFI] Bulgur baglantisi koptu");
  }

  if (lastWifiAttempt == 0 || now - lastWifiAttempt >= WIFI_RETRY_MS) {
    lastWifiAttempt = now;
    Serial.printf("[BOYA-WIFI] '%s' agina baglaniliyor...\n", AP_SSID);
    WiFi.beginNoBlock(AP_SSID, AP_PASS);
  }
}

// --- TELEMETRI VERISI ---

String jsonNumber(float value, int digits) {
  if (isnan(value) || isinf(value)) {
    return "null";
  }
  return String(value, digits);
}

String createPayload(unsigned long now) {
  String json = "{";
  json += "\"v\":1,";
  json += "\"dev\":\"";
  json += DEV_ID;
  json += "\",";
  json += "\"room\":\"";
  json += ROOM_ID;
  json += "\",";
  json += "\"gas\":{\"raw\":";
  json += String(gasADC);
  json += ",\"filt\":";
  json += String(gasADC);
  json += "}";
  json += ",";
  json += "\"temp\":";
  json += jsonNumber(sicaklik, 2);
  json += ",";
  json += "\"hum\":";
  json += jsonNumber(nem, 2);
  json += ",";
  json += "\"occupied\":";
  json += (paintDoorOpen ? "true" : "false");
  json += ",";
  json += "\"ms\":";
  json += String(now);
  json += ",\"sample_seq\":" + String(sampleSequence);
  json += ",\"sample_ms\":" + String(lastSampleMs);
  json += ",\"last_http_rtt_ms\":" + String(lastHttpRttMs);
  json += ",\"act_delay_ms\":" + String(fanDelayMs);
  json += ",\"act_sample_seq\":" + String(fanSampleSeq);
  json += ",\"actuator_on\":" + String(fanAcik ? "true" : "false");
  json += ",\"level\":\"" + String(levelName()) + "\"";
  json += "}";
  return json;
}

// --- MERKEZE HTTP ILETISIMI ---

void sendTelemetry(unsigned long now) {
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  String payload = createPayload(now);

  WiFiClient client;
  client.setTimeout(500);

  if (!client.connect(CENTRAL_IP, CENTRAL_PORT)) {
    Serial.println("[BOYA-HTTP] Merkeze baglanilamadi");
    return;
  }

  client.print("POST /telemetry HTTP/1.1\r\n");
  client.print("Host: 192.168.4.1\r\n");
  client.print("Content-Type: application/json\r\n");
  client.print("Connection: close\r\n");
  client.print("Content-Length: ");
  client.print(payload.length());
  client.print("\r\n\r\n");
  const uint32_t txStart = millis();
  client.print(payload);
  client.flush();

  unsigned long baslangic = millis();
  while (!client.available() &&
         client.connected() &&
         millis() - baslangic < 500) {
    delay(10);
  }

  int statusCode = -1;
  if (client.available()) {
    String statusLine = client.readStringUntil('\n');
    statusLine.trim();
    int bosluk = statusLine.indexOf(' ');
    if (bosluk >= 0 && statusLine.length() >= bosluk + 4) {
      statusCode = statusLine.substring(bosluk + 1, bosluk + 4).toInt();
    }
  }

  client.stop();
  lastHttpRttMs = millis() - txStart;

  Serial.printf("[BOYA-HTTP] Kod=%d JSON=%s\n", statusCode, payload.c_str());
  Serial.printf("[BOYA-OLCUM] seq=%lu ornekleme->HTTP=%lu ms HTTP_RTT=%lu ms\n",
    (unsigned long)sampleSequence, (unsigned long)(txStart - lastSampleMs), (unsigned long)(millis() - txStart));

  if (statusCode == 200) {
    Serial.println("[BOYA-NODE] Merkez telemetriyi kabul etti");
  } else {
    Serial.println("[BOYA-NODE] Gonderim basarisiz");
  }
}

bool postCentralJson(const char* path, const String& payload) {
  WiFiClient client;
  client.setTimeout(1200);
  if (!client.connect(CENTRAL_IP, CENTRAL_PORT)) return false;
  client.printf("POST %s HTTP/1.1\r\nHost: 192.168.4.1\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: %u\r\n\r\n",
                path, (unsigned)payload.length());
  client.print(payload);
  unsigned long start = millis();
  while (!client.available() && client.connected() && millis() - start < 1500) delay(5);
  String line = client.available() ? client.readStringUntil('\n') : "";
  client.stop();
  return line.indexOf(" 200 ") > 0;
}

void publishState() {
  long left = otomatikMod ? 0 : max(0L, (long)(manualUntil - millis()) / 1000L);
  String state = "{\"v\":1,\"dev\":\"paint-01\",\"room\":\"paint-01\",\"level\":\"";
  state += levelName();
  state += "\",\"mode\":\"" + String(otomatikMod ? "auto" : "manual") + "\",\"manual_left_s\":";
  state += otomatikMod ? "null" : String(left);
  state += ",\"fan\":{\"on\":" + String(fanAcik ? "true" : "false") + "},\"cfg_ver\":" + String(cfgVer) + "}";
  postCentralJson("/state", state);
}

void handleAccessState() {
  JsonDocument doc;
  doc["room"] = ROOM_ID;
  doc["level"] = levelName();
  String body;
  serializeJson(doc, body);
  commandServer.send(200, "application/json", body);
}

void handleRemoteCommand() {
  JsonDocument doc;
  const bool valid = !deserializeJson(doc, commandServer.arg("plain")) && doc.is<JsonObject>();
  const char* cmdField = valid ? doc["cmd"].as<const char*>() : nullptr;
  const char* modeField = valid ? doc["args"]["mode"].as<const char*>() : nullptr;
  String cmd = cmdField ? cmdField : "";
  String mode = modeField ? modeField : "";
  const char* status = "ok";
  const char* reason = nullptr;
  if (!valid || cmd.isEmpty() || !doc["args"].is<JsonObject>()) {
    status = "rejected"; reason = "bad_args";
  } else if (cmd == "set_mode" && (mode == "auto" || mode == "manual")) {
    otomatikMod = mode == "auto";
    manualUntil = otomatikMod ? 0 : millis() + MANUAL_TIMEOUT_MS;
    if (otomatikMod || dangerActive()) setFan(gasAlarm || humAlarm || dangerActive());
  } else if (cmd == "set_mode") {
    status = "rejected"; reason = "bad_args";
  } else if (cmd == "set_fan") {
    bool on = doc["args"]["on"].as<bool>();
    if (!doc["args"]["on"].is<bool>()) { status = "rejected"; reason = "bad_args"; }
    else if (otomatikMod) { status = "rejected"; reason = "auto_mode"; }
    else if (!on && dangerActive()) { status = "rejected"; reason = "danger_lock"; }
    else setFan(on);
  } else if (cmd == "set_led" || cmd == "set_buzzer") {
    bool on = doc["args"]["on"].as<bool>();
    if (!doc["args"]["on"].is<bool>()) { status = "rejected"; reason = "bad_args"; }
    else if (cmd == "set_led") { ledMode = on ? ACT_ON : ACT_OFF; updateAlarmOutputs(millis()); }
    else { buzzMode = on ? ACT_ON : ACT_OFF; updateAlarmOutputs(millis()); }
  } else { status = "rejected"; reason = "unknown_cmd"; }
  String reply = "{\"status\":\"" + String(status) + "\"";
  if (reason) reply += ",\"reason\":\"" + String(reason) + "\"";
  reply += ",\"room_apply_ms\":" + String(millis()) + "}";
  commandServer.send(200, "application/json", reply);
  publishState();
}

void handleRemoteConfig() {
  JsonDocument doc;
  if (deserializeJson(doc, commandServer.arg("plain")) || !doc.is<JsonObject>() ||
      !doc["thr"].is<JsonObject>()) {
    commandServer.send(400, "text/plain", "bad_config"); return;
  }
  const int ver = doc["ver"] | 0;
  const int warn = doc["thr"]["warn"].isNull() ? 1500 : doc["thr"]["warn"].as<int>();
  const int danger = doc["thr"]["danger"].isNull() ? 2500 : doc["thr"]["danger"].as<int>();
  const int seconds = doc["telemetry_s"] | 0;
  const int humWarn = doc["hum_warn"] | 60;
  const int humClose = doc["hum_close"] | 52;
  const int humDanger = doc["hum_danger"] | 80;
  if (ver <= 0 || !doc["ver"].is<int>() || !doc["telemetry_s"].is<int>() ||
      (!doc["thr"]["warn"].isNull() && !doc["thr"]["warn"].is<int>()) ||
      (!doc["thr"]["danger"].isNull() && !doc["thr"]["danger"].is<int>()) ||
      (!doc["hum_warn"].isNull() && !doc["hum_warn"].is<int>()) ||
      (!doc["hum_close"].isNull() && !doc["hum_close"].is<int>()) ||
      (!doc["hum_danger"].isNull() && !doc["hum_danger"].is<int>()) ||
      warn < 0 || danger <= warn || danger > 4095 || seconds < 1 || seconds > 60 ||
      humClose < 0 || humWarn <= humClose || humDanger <= humWarn || humDanger > 100) {
    commandServer.send(400, "text/plain", "bad_config"); return;
  }
  if (ver <= cfgVer) { commandServer.send(200, "text/plain", "OK"); return; }
  cfgVer = ver;
  gasOnAdc = warn;
  gasOffAdc = max(0, warn - max(10, warn / 10));
  gasDangerAdc = danger;
  humOpenTh = humWarn; humCloseTh = humClose; humDangerTh = humDanger;
  telemetryIntervalMs = (unsigned long)seconds * 1000UL;
  commandServer.send(200, "text/plain", "OK");
  publishState();
}

// --- SERI KOMUTLAR ---

void handleSerial() {
  if (!Serial.available()) return;

  String komut = Serial.readStringUntil('\n');
  komut.trim();
  komut.toUpperCase();

  if (komut == "AUTO") {
    otomatikMod = true;
    ledMode = ACT_AUTO;
    buzzMode = ACT_AUTO;
    manualDoorOverride = false;
    pollOccupancy();
    setFan(gasAlarm || humAlarm || gasADC >= gasDangerAdc || (!isnan(nem) && nem >= humDangerTh));
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-MOD] OTOMATIK");

  } else if (komut == "AC") {
    otomatikMod = false;
    manualUntil = millis() + MANUAL_TIMEOUT_MS;
    setFan(true);
    Serial.println("[BOYA-MOD] MANUEL FAN ACIK");

  } else if (komut == "KAPAT") {
    if (dangerActive()) {
      Serial.println("[BOYA-MOD] Tehlikede fan kapatilamaz");
    } else {
      otomatikMod = false;
      manualUntil = millis() + MANUAL_TIMEOUT_MS;
      setFan(false);
      Serial.println("[BOYA-MOD] MANUEL FAN KAPALI");
    }

  } else if (komut == "LED AC") {
    ledMode = ACT_ON;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-LED] MANUEL ACIK");

  } else if (komut == "LED KAPAT") {
    ledMode = ACT_OFF;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-LED] MANUEL KAPALI");

  } else if (komut == "LED AUTO") {
    ledMode = ACT_AUTO;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-LED] OTOMATIK");

  } else if (komut == "BUZZ AC") {
    buzzMode = ACT_ON;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-BUZZER] MANUEL ACIK");

  } else if (komut == "BUZZ KAPAT") {
    buzzMode = ACT_OFF;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-BUZZER] MANUEL KAPALI");

  } else if (komut == "BUZZ AUTO") {
    buzzMode = ACT_AUTO;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-BUZZER] OTOMATIK");

  } else if (komut == "KAPI ACIK") {
    manualDoorOverride = true;
    paintDoorOpen = true;
    ledMode = ACT_AUTO;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-KAPI] Manuel VAR simule edildi -> LED YANDI");

  } else if (komut == "KAPI KAPALI") {
    manualDoorOverride = true;
    paintDoorOpen = false;
    ledMode = ACT_AUTO;
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-KAPI] Manuel YOK simule edildi -> LED SONDU");

  } else if (komut == "KAPI AUTO") {
    manualDoorOverride = false;
    ledMode = ACT_AUTO;
    pollOccupancy();
    updateAlarmOutputs(millis());
    Serial.println("[BOYA-KAPI] Merkezden okuma moduna donuldu");

  } else if (komut == "DURUM") {
    Serial.printf(
      "[BOYA-DURUM] WiFi=%d Iceride=%d FAN=%d LED=%d BUZZ=%d GazAlarm=%d HumAlarm=%d\n",
      WiFi.status() == WL_CONNECTED,
      paintDoorOpen, fanAcik, alarmLedAcik, buzzerSesAcik, gasAlarm, humAlarm
    );

  } else {
    Serial.println(
      "[KOMUTLAR] AUTO | AC | KAPAT | LED AC/KAPAT/AUTO | BUZZ AC/KAPAT/AUTO | KAPI ACIK/KAPALI/AUTO | DURUM"
    );
  }
}

// --- KURULUM ---

void setup() {
  Serial.begin(115200);
  Serial.setTimeout(50);
  Serial.println("[BOYA-RESET] Boot tamamlandi");
  Serial.printf("[BOYA-RESET] Sebep=%s\n", resetReasonName());

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);

  pinMode(PIN_FAN, OUTPUT);
  digitalWrite(PIN_FAN, LOW);

  pinMode(LED_ALARM_PIN, OUTPUT);
  digitalWrite(LED_ALARM_PIN, LOW);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  analogReadResolution(12);
  dht.begin();

  delay(2000);

  Serial.println("[BOYA-ODASI] Hazir (FAN=15, BUZZER=17, LED=18, GAS=27, DHT=26)");

  WiFi.beginNoBlock(AP_SSID, AP_PASS);
  lastWifiAttempt = millis();
  commandServer.on("/command", HTTP_POST, handleRemoteCommand);
  commandServer.on("/config", HTTP_POST, handleRemoteConfig);
  commandServer.on("/access-state", HTTP_GET, handleAccessState);
  commandServer.begin();
}

// --- ANA DONGU ---

void loop() {
  unsigned long now = millis();

  commandServer.handleClient();
  if (!otomatikMod && manualUntil && (long)(now - manualUntil) >= 0) {
    otomatikMod = true;
    manualUntil = 0;
    setFan(gasAlarm || humAlarm || gasADC >= gasDangerAdc || (!isnan(nem) && nem >= humDangerTh));
    publishState();
  }

  digitalWrite(LED_BUILTIN, HIGH);

  handleSerial();

  if (lastSensor == 0 ||
      now - lastSensor >= SENSOR_INTERVAL_MS) {
    lastSensor = now;
    readSensors();
  }

  ensureWiFi(now);

  if (lastOccTime == 0 ||
      now - lastOccTime >= OCC_INTERVAL_MS) {
    lastOccTime = now;
    pollOccupancy();
  }

  updateAlarmOutputs(now);

  if (now - lastSend >= telemetryIntervalMs) {
    lastSend = now;
    sendTelemetry(now);
    if (WiFi.status() == WL_CONNECTED) publishState();
  }

  if (lastAlive == 0 || now - lastAlive >= 3000) {
    lastAlive = now;
    Serial.printf("[BOYA-ALIVE] ms=%lu WiFi=%d Level=%d\n",
                  (unsigned long)now,
                  WiFi.status() == WL_CONNECTED,
                  alarmLevel);
  }

  if (now - lastStatus >= STATUS_INTERVAL_MS) {
    lastStatus = now;

    Serial.printf(
      "[BOYA-DURUM] WiFi=%d IP=%s FAN=%d ICERIDE=%d LED=%d BUZZ=%d\n",
      WiFi.status() == WL_CONNECTED,
      WiFi.localIP().toString().c_str(),
      fanAcik,
      paintDoorOpen,
      alarmLedAcik,
      buzzerSesAcik
    );
  }

  delay(20);
}

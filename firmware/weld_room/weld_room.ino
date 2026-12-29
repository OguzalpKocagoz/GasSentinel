#include <Arduino.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "secrets.h yok: secrets.example.h dosyasini secrets.h adiyla kopyalayip parolalari yazin."
#endif
#include <WiFi.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <math.h>

// KAYNAK ODASI ESP32 - BULGUR YEREL AGINA BAGLANIP TELEMETRI GONDERIR
const char* AP_SSID = SECRET_AP_SSID;
const char* AP_PASS = SECRET_AP_PASS;

const char* HEALTH_URL    = "http://192.168.4.1/health";
const char* TELEMETRY_URL = "http://192.168.4.1/telemetry";
const char* OCCUPANCY_URL = "http://192.168.4.1/occupancy";

const char* DEV_ID  = "room-esp32-02";
const char* ROOM_ID = "weld-01";

// --- SENSOR VE AKTUATOR PINLERI ---
const uint8_t PIN_GAS_ADC = 34; // ADC1 pin (Wi-Fi aktifken guvenli)
const uint8_t PIN_DHT     = 4;
const uint8_t DHT_TYPE    = DHT22;

const uint8_t PIN_LED    = 21; // Merkezden gelen kisi bilgisine gore yanar (occupants > 0)
const uint8_t PIN_BUZZER = 19; // Kisi icerideyken maruziyet asilirsa oter

// --- PENCERE SERVO AYARLARI (YAVAS VE SINIRLI ACI) ---
const uint8_t  SERVO_WINDOW_PIN  = 18;
const int      WINDOW_CLOSED_DEG = 25;
const int      WINDOW_OPEN_DEG   = 55;
float humOpenTh = 60.0f, humCloseTh = 52.0f, humDangerTh = 80.0f;
const float    GAS_CLOSE_MARGIN  = 5.0f;  // Gaz kapama histerezisi (gasLimit - 5.0)
const uint32_t WINDOW_STEP_MS    = 60;    // Her 1 derece arasi bekleme

// --- MARUZIYET VE ZAMANLAMA AYARLARI ---
float    gasLimit         = 25.0f; // 0-100 ham ADC indeksi (hem pencere acma hem maruziyet esigi)
uint32_t exposureLimitSec = 60;    // Saniye cinsinden maruziyet siniri

const uint32_t SENSOR_INTERVAL_MS  = 3000;
const uint32_t SEND_INTERVAL_MS    = 5000;
const uint32_t OCC_INTERVAL_MS     = 3000;
const uint32_t HEALTH_INTERVAL_MS  = 15000;
const uint32_t RECONNECT_WINDOW_MS = 10000;
const uint32_t BUZZ_TOGGLE_MS      = 350;
const uint32_t WARN_BEEP_MS        = 300;
const uint32_t WARN_GAP_MS         = 300;
const uint32_t WARN_CYCLE_MS       = 10000;
const uint32_t BUZZ_FREQ_HZ        = 2000;

DHT dht(PIN_DHT, DHT_TYPE);
Servo windowServo;
WebServer commandServer(80);

int windowCurrentDeg = WINDOW_CLOSED_DEG;
int windowTargetDeg  = WINDOW_CLOSED_DEG;
unsigned long lastWindowStepTime = 0;

unsigned long lastSensorTime     = 0;
unsigned long lastSendTime       = 0;
unsigned long lastOccTime        = 0;
unsigned long lastHealthTime     = 0;
unsigned long lastConnectAttempt = 0;
hw_timer_t* exposureTimer = nullptr;
portMUX_TYPE exposureMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pendingSeconds = 0;
void IRAM_ATTR onExposureSecond() {
  portENTER_CRITICAL_ISR(&exposureMux);
  if (pendingSeconds < 3600) ++pendingSeconds;
  portEXIT_CRITICAL_ISR(&exposureMux);
}
uint32_t sampleSequence = 0, lastSampleMs = 0;
uint32_t lastHttpRttMs = 0;
unsigned long lastBuzzToggle     = 0;

bool centralHealthy = false;
bool remoteManual = false;
unsigned long remoteManualUntil = 0;
const uint32_t MANUAL_TIMEOUT_MS = 600000;
unsigned long telemetryIntervalMs = SEND_INTERVAL_MS;
uint16_t dangerRaw = 2500;
int cfgVer = 0;

// --- SENSOR & PERSONEL & MARUZIYET DURUMLARI ---
float lastGas  = 0.0f;
uint16_t lastGasRaw = 0;
float lastTemp = NAN;
float lastHum  = NAN;
bool  gasValid = false;

int  occupants       = 0;
unsigned long cardBeepUntil = 0;
bool manualOccupancy = false;

uint32_t exposureMs    = 0;
bool     exposureAlarm = false;

enum ControlMode {
  MODE_AUTO,
  MODE_FORCE_ON,
  MODE_FORCE_OFF
};

ControlMode ledMode    = MODE_AUTO;
ControlMode buzzMode   = MODE_AUTO;
ControlMode windowMode = MODE_AUTO;

bool ledState  = false;
bool buzzState = false;
uint32_t alarmStartedMs = 0, windowDelayMs = 0, windowTriggerMs = 0, windowTriggerSeq = 0, windowCompletedSeq = 0;
int alarmLevel = 0, previousAlarmLevel = -1;

// --- SENSOR OKUMA ---
float readGas() {
  uint32_t sum = 0;
  const int samples = 16;
  for (int i = 0; i < samples; ++i) {
    sum += analogRead(PIN_GAS_ADC);
    delayMicroseconds(200);
  }
  float rawAvg = (float)sum / samples;
  lastGasRaw = (uint16_t)lroundf(rawAvg);
  return (rawAvg / 4095.0f) * 100.0f;
}

float readTemp() {
  float t = dht.readTemperature();
  if (isnan(t)) {
    Serial.println("[SENSOR] Sicaklik okunamadi (NaN)");
    return NAN;
  }
  return t;
}

float readHum() {
  float h = dht.readHumidity();
  if (isnan(h)) {
    Serial.println("[SENSOR] Nem okunamadi (NaN)");
    return NAN;
  }
  return h;
}

float getGasCloseThreshold() {
  float closeTh = gasLimit - GAS_CLOSE_MARGIN;
  return (closeTh < 0.0f) ? 0.0f : closeTh;
}

void updateWindowTargetByEnvironment(float hum, float gas, bool hasGas) {
  bool humValid = (!isnan(hum) && hum >= 0.0f);
  bool humHigh  = humValid && (hum >= humOpenTh);
  bool gasHigh  = (hasGas && (gas >= gasLimit)) || exposureAlarm;

  bool humSafe  = (!humValid) || (hum <= humCloseTh);
  float gasCloseTh = getGasCloseThreshold();
  bool gasSafe  = !exposureAlarm && ((!hasGas) || (gas <= gasCloseTh));

  if ((humHigh || gasHigh) && windowTargetDeg != WINDOW_OPEN_DEG) {
    windowTargetDeg = WINDOW_OPEN_DEG;
    windowTriggerMs = lastSampleMs; windowTriggerSeq = sampleSequence;
    Serial.printf("[PENCERE] Hedef ACILIS (%d deg) | Gaz=%.2f%% (esik %.2f%%) Nem=%.1f%% (esik %.1f%%)\n",
                  windowTargetDeg, gas, gasLimit, humValid ? hum : -1.0f, humOpenTh);
  } else if (humSafe && gasSafe && windowTargetDeg != WINDOW_CLOSED_DEG) {
    windowTargetDeg = WINDOW_CLOSED_DEG;
    windowTriggerMs = lastSampleMs; windowTriggerSeq = sampleSequence;
    Serial.printf("[PENCERE] Hedef KAPANIS (%d deg) | Gaz<=%.2f%% ve Nem<=%.1f%%\n",
                  windowTargetDeg, gasCloseTh, humCloseTh);
  }
}

void sampleSensors(unsigned long now) {
  lastSampleMs = now;
  ++sampleSequence;
  lastGas = readGas();
  gasValid = true;

  float t = readTemp();
  float h = readHum();

  if (!isnan(t)) lastTemp = t;
  if (!isnan(h)) lastHum = h;

  if (windowMode == MODE_AUTO) {
    updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
  }

  Serial.printf("[SENSOR] Gaz=%.2f%% Sicaklik=%.2f Nem=%.2f (t=%lu)\n",
                lastGas, lastTemp, lastHum, (unsigned long)now);
}

// --- MERKEZDEN KISI BILGISI (LED KAYNAGI) ---
bool parseOccupancyResponse(const String& raw, int& outCount) {
  String s = raw;
  s.trim();
  if (s.length() == 0) return false;

  bool allDigits = true;
  for (size_t i = 0; i < s.length(); ++i) {
    if (!isDigit(s[i])) {
      allDigits = false;
      break;
    }
  }
  if (allDigits) {
    outCount = constrain(s.toInt(), 0, 32);
    return true;
  }

  const char* keys[] = {"\"occupants\"", "\"count\""};
  for (int k = 0; k < 2; ++k) {
    int idx = s.indexOf(keys[k]);
    if (idx >= 0) {
      int colon = s.indexOf(':', idx);
      if (colon >= 0) {
        String numPart = s.substring(colon + 1);
        numPart.trim();
        String digits = "";
        for (size_t i = 0; i < numPart.length(); ++i) {
          if (isDigit(numPart[i])) {
            digits += numPart[i];
          } else if (digits.length() > 0) {
            break;
          }
        }
        if (digits.length() > 0) {
          outCount = constrain(digits.toInt(), 0, 32);
          return true;
        }
      }
    }
  }

  return false;
}

void setOccupancy(int newCount, const char* source) {
  int clamped = constrain(newCount, 0, 32);
  if (clamped != occupants) {
    occupants = clamped;
    updateLED();
    Serial.printf("[PERSONEL:%s] Odadaki kisi sayisi=%d -> LED=%s\n",
                  source, occupants, (occupants > 0) ? "ACIK" : "KAPALI");

    if (occupants == 0) {
      exposureMs = 0;
      exposureAlarm = false;
    }
  }
}

void pollOccupancy() {
  if (manualOccupancy) return;
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.setTimeout(900);
  if (!http.begin(OCCUPANCY_URL)) return;

  int code = http.GET();
  if (code == 200) {
    String response = http.getString();
    int parsedCount = 0;
    if (parseOccupancyResponse(response, parsedCount)) {
      setOccupancy(parsedCount, "MERKEZ");
    } else {
      Serial.printf("[PERSONEL] Beklenmeyen yanit: %s\n", response.c_str());
    }
  } else {
    Serial.printf("[PERSONEL] HTTP=%d\n", code);
  }

  http.end();
}

// --- MARUZIYET HESABI ---
void updateExposure(unsigned long now) {
  portENTER_CRITICAL(&exposureMux);
  const uint32_t ticks = pendingSeconds;
  pendingSeconds = 0;
  portEXIT_CRITICAL(&exposureMux);

  if (occupants <= 0) {
    exposureMs = 0;
    exposureAlarm = false;
    return;
  }

  if (ticks && gasValid && lastGas >= gasLimit) {
    const uint32_t dt = ticks > UINT32_MAX / 1000 ? UINT32_MAX : ticks * 1000;
    if (UINT32_MAX - exposureMs < dt) {
      exposureMs = UINT32_MAX;
    } else {
      exposureMs += dt;
    }
  }

  bool wasAlarm = exposureAlarm;
  exposureAlarm = ((uint64_t)exposureMs >= (uint64_t)exposureLimitSec * 1000ULL);

  if (!wasAlarm && exposureAlarm) {
    Serial.println("[ALARM] MARUZIYET SINIRI ASILDI -> BUZZER AKTIF");
  }
}

// --- LED VE BUZZER KONTROLU ---
void updateLED() {
  bool target = alarmLevel == 2 ? ((millis() - alarmStartedMs) / 250) % 2 == 0 : occupants > 0;
  if (alarmLevel != 2 && ledMode == MODE_FORCE_ON)  target = true;
  if (alarmLevel != 2 && ledMode == MODE_FORCE_OFF) target = false;

  if (ledState != target) {
    ledState = target;
    digitalWrite(PIN_LED, ledState ? HIGH : LOW);
    Serial.printf("[LED] %s (kisi=%d)\n", ledState ? "ACIK" : "KAPALI", occupants);
  }
}

void setBuzzerOutput(bool on) {
  if (buzzState == on) return;
  buzzState = on;

  if (on) {
    ledcAttach(PIN_BUZZER, BUZZ_FREQ_HZ, 8);
    ledcWriteTone(PIN_BUZZER, BUZZ_FREQ_HZ);
    Serial.println("[BUZZER] SES ACIK");
  } else {
    ledcWriteTone(PIN_BUZZER, 0);
    ledcDetach(PIN_BUZZER);
    pinMode(PIN_BUZZER, OUTPUT);
    digitalWrite(PIN_BUZZER, LOW);
    Serial.println("[BUZZER] SES KAPALI");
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

void updateBuzzer(unsigned long now) {
  alarmLevel = (lastGasRaw >= dangerRaw || (!isnan(lastHum) && lastHum >= humDangerTh) || exposureAlarm) ? 2 :
               ((gasValid && lastGas >= gasLimit) || (!isnan(lastHum) && lastHum >= humOpenTh) ? 1 : 0);
  if (alarmLevel != previousAlarmLevel) { previousAlarmLevel = alarmLevel; alarmStartedMs = now; }
  if ((long)(cardBeepUntil - now) > 0) {
    setBuzzerOutput(true);
    return;
  }
  if (alarmLevel == 2) {
    setBuzzerOutput(isDangerPattern(now));
    return;
  }
  if (buzzMode == MODE_FORCE_ON) {
    setBuzzerOutput(true);
    return;
  }

  if (buzzMode == MODE_FORCE_OFF) {
    setBuzzerOutput(false);
    return;
  }

  if (alarmLevel == 1) {
    setBuzzerOutput(isThreeBeepPattern(now));
  }
  else setBuzzerOutput(false);
}

// --- PENCERE SERVO ---
void stepWindowServo(unsigned long now) {
  if (windowCurrentDeg == windowTargetDeg) return;
  if (now - lastWindowStepTime < WINDOW_STEP_MS) return;

  lastWindowStepTime = now;
  if (windowCurrentDeg < windowTargetDeg) {
    windowCurrentDeg++;
  } else {
    windowCurrentDeg--;
  }
  windowServo.write(windowCurrentDeg);
  if (windowCurrentDeg == windowTargetDeg) {
    if (windowTriggerSeq) {
      windowDelayMs = now - windowTriggerMs; // servo komutu tamamlama; mekanik konum sensoru yok
      windowCompletedSeq = windowTriggerSeq;
    }
    publishState();
  }
}

// --- WIFI & TELEMETRI ---
void onWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  switch (event) {
    case ARDUINO_EVENT_WIFI_STA_CONNECTED:
      Serial.println("[KAYNAK-WIFI] Bulgur agina baglandi (L2)");
      break;
    case ARDUINO_EVENT_WIFI_STA_GOT_IP:
      Serial.print("[KAYNAK-WIFI] IP alindi: ");
      Serial.println(WiFi.localIP());
      break;
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
      centralHealthy = false;
      Serial.printf("[KAYNAK-WIFI] Baglanti dustu, reason=%u\n", info.wifi_sta_disconnected.reason);
      break;
    default:
      break;
  }
}

void ensureBulgurConnection(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) return;

  if (now - lastConnectAttempt >= RECONNECT_WINDOW_MS || lastConnectAttempt == 0) {
    lastConnectAttempt = now;
    Serial.printf("[KAYNAK-WIFI] '%s' agina baglaniliyor...\n", AP_SSID);
    WiFi.begin(AP_SSID, AP_PASS);
  }
}

void refreshCentralHealth(unsigned long now) {
  if (WiFi.status() != WL_CONNECTED) {
    centralHealthy = false;
    return;
  }

  if (lastHealthTime != 0 && (now - lastHealthTime < HEALTH_INTERVAL_MS)) {
    return;
  }

  lastHealthTime = now;
  HTTPClient http;
  http.setTimeout(1200);
  if (!http.begin(HEALTH_URL)) {
    centralHealthy = false;
    return;
  }

  int code = http.GET();
  http.end();
  centralHealthy = (code == 200);
}

String jsonNumberOrNull(float val) {
  if (isnan(val) || isinf(val)) return "null";
  return String(val, 2);
}

void sendTelemetry(unsigned long now) {
  if (!gasValid) {
    sampleSensors(now);
  }

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[KAYNAK-HTTP] Wi-Fi bagli degil, gonderim atlandi");
    return;
  }

  refreshCentralHealth(now);
  if (!centralHealthy) {
    Serial.println("[KAYNAK-HTTP] Merkez /health yanit vermedi, gonderim atlandi");
    return;
  }

  String tempStr = jsonNumberOrNull(lastTemp);
  String humStr  = jsonNumberOrNull(lastHum);

  char payload[480];
  int len = snprintf(
    payload,
    sizeof(payload),
    "{\"v\":1,\"dev\":\"%s\",\"room\":\"%s\",\"gas\":{\"raw\":%u,\"filt\":%u},\"temp\":%s,\"hum\":%s,\"occupants\":%d,\"exposureSec\":%lu,\"alarm\":%s,\"window\":%d,\"ms\":%lu,\"sample_seq\":%lu,\"sample_ms\":%lu,\"last_http_rtt_ms\":%lu,\"act_delay_ms\":%lu,\"act_sample_seq\":%lu,\"actuator_on\":%s,\"level\":\"%s\"}",
    DEV_ID,
    ROOM_ID,
    (unsigned)lastGasRaw,
    (unsigned)lastGasRaw,
    tempStr.c_str(),
    humStr.c_str(),
    occupants,
    (unsigned long)(exposureMs / 1000),
    exposureAlarm ? "true" : "false",
    windowCurrentDeg,
    (unsigned long)now,
    (unsigned long)sampleSequence,
    (unsigned long)lastSampleMs,
    (unsigned long)lastHttpRttMs,
    (unsigned long)windowDelayMs,
    (unsigned long)windowCompletedSeq,
    windowCurrentDeg == WINDOW_OPEN_DEG ? "true" : "false",
    alarmLevel == 2 ? "danger" : alarmLevel == 1 ? "warn" : "normal"
  );

  if (len <= 0 || len >= (int)sizeof(payload)) {
    Serial.println("[KAYNAK-HTTP] Payload boyutu hatali");
    return;
  }

  HTTPClient http;
  http.setTimeout(1500);
  if (!http.begin(TELEMETRY_URL)) {
    Serial.println("[KAYNAK-HTTP] Baglanti acilamadi");
    return;
  }

  http.addHeader("Content-Type", "application/json");
  const uint32_t txStart = millis();
  int httpCode = http.POST((uint8_t*)payload, strlen(payload));
  const uint32_t rtt = millis() - txStart;
  lastHttpRttMs = rtt;
  String resp = http.getString();
  http.end();

  if (httpCode <= 0) {
    centralHealthy = false;
  }

  Serial.printf("[KAYNAK-HTTP] Kod=%d Yanit=%s | %s\n", httpCode, resp.c_str(), payload);
  Serial.printf("[OLCUM] seq=%lu ornekleme->HTTP=%lu ms HTTP_RTT=%lu ms\n",
    (unsigned long)sampleSequence, (unsigned long)(txStart - lastSampleMs), (unsigned long)rtt);
}

String commandStringField(const String& json, const char* key) {
  String token = "\"" + String(key) + "\"";
  int p = json.indexOf(token), colon = p < 0 ? -1 : json.indexOf(':', p + token.length());
  int q1 = colon < 0 ? -1 : json.indexOf('"', colon + 1), q2 = q1 < 0 ? -1 : json.indexOf('"', q1 + 1);
  return (q1 >= 0 && q2 > q1) ? json.substring(q1 + 1, q2) : "";
}

bool commandIntField(const String& json, const char* key, int& value) {
  int p = json.indexOf("\"" + String(key) + "\"");
  int colon = p < 0 ? -1 : json.indexOf(':', p);
  if (colon < 0) return false;
  String tail = json.substring(colon + 1); tail.trim();
  if (tail.isEmpty()) return false;
  if (!(isDigit(tail[0]) || tail[0] == '-')) return false;
  value = tail.toInt(); return true;
}

bool commandBoolField(const String& json, const char* key, bool& value) {
  int p = json.indexOf("\"" + String(key) + "\"");
  int colon = p < 0 ? -1 : json.indexOf(':', p);
  if (colon < 0) return false;
  String tail = json.substring(colon + 1); tail.trim();
  if (tail.startsWith("true")) { value = true; return true; }
  if (tail.startsWith("false")) { value = false; return true; }
  return false;
}

void publishState() {
  long left = remoteManual ? max(0L, (long)(remoteManualUntil - millis()) / 1000L) : 0;
  String payload = "{\"v\":1,\"dev\":\"weld-01\",\"room\":\"weld-01\",\"level\":\"";
  payload += alarmLevel == 2 ? "danger" : alarmLevel == 1 ? "warn" : "normal";
  payload += "\",\"mode\":\"" + String(remoteManual ? "manual" : "auto") + "\",\"manual_left_s\":";
  payload += remoteManual ? String(left) : "null";
  payload += ",\"window\":{\"deg\":" + String(windowCurrentDeg == WINDOW_OPEN_DEG ? 90 : 0) +
             ",\"actual_deg\":" + String(windowCurrentDeg) + ",\"target_deg\":" + String(windowTargetDeg) +
             ",\"moving\":" + String(windowCurrentDeg != windowTargetDeg ? "true" : "false") +
             "},\"cfg_ver\":" + String(cfgVer) + "}";
  HTTPClient http;
  http.setTimeout(1200);
  if (http.begin("http://192.168.4.1/state")) {
    http.addHeader("Content-Type", "application/json");
    http.POST((uint8_t*)payload.c_str(), payload.length());
    http.end();
  }
}

void handleAccessState() {
  String response = "{\"room\":\"weld-01\",\"level\":\"";
  response += alarmLevel == 2 ? "danger" : alarmLevel == 1 ? "warn" : "normal";
  response += "\",\"mode\":\"";
  response += remoteManual ? "manual" : "auto";
  response += "\"}";
  commandServer.send(200, "application/json", response);
}

void handleCardBeep() {
  cardBeepUntil = millis() + 150;
  commandServer.send(200, "text/plain", "OK");
}

void handleOccupancyUpdate() {
  int count = 0;
  if (!commandIntField(commandServer.arg("plain"), "count", count) || count < 0 || count > 32) {
    commandServer.send(400, "text/plain", "Gecersiz kisi sayisi");
    return;
  }
  setOccupancy(count, "MERKEZ-EVENT");
  updateLED();
  commandServer.send(200, "text/plain", "OK");
}

void handleRemoteCommand() {
  String body = commandServer.arg("plain");
  String cmd = commandStringField(body, "cmd");
  String mode = commandStringField(body, "mode");
  const char* status = "ok";
  const char* reason = nullptr;
  if (cmd == "set_mode" && (mode == "auto" || mode == "manual")) {
    remoteManual = mode == "manual";
    remoteManualUntil = remoteManual ? millis() + MANUAL_TIMEOUT_MS : 0;
    windowMode = remoteManual ? MODE_FORCE_OFF : MODE_AUTO;
    if (!remoteManual) {
      ledMode = MODE_AUTO;
      buzzMode = MODE_AUTO;
      updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
      updateLED();
      updateBuzzer(millis());
    }
  } else if (cmd == "set_window") {
    int deg = -1;
    if (!commandIntField(body, "deg", deg) || (deg != 0 && deg != 90)) { status = "rejected"; reason = "bad_args"; }
    else if (!remoteManual) { status = "rejected"; reason = "auto_mode"; }
    else if (deg == 0 && (exposureAlarm || lastGasRaw >= dangerRaw)) { status = "rejected"; reason = "danger_lock"; }
    else {
      windowMode = deg == 90 ? MODE_FORCE_ON : MODE_FORCE_OFF;
    windowTargetDeg = deg == 90 ? WINDOW_OPEN_DEG : WINDOW_CLOSED_DEG;
      windowTriggerMs = millis(); windowTriggerSeq = 0; windowCompletedSeq = 0;
    }
  } else if (cmd == "set_led" || cmd == "set_buzzer") {
    bool on = false;
    if (!commandBoolField(body, "on", on)) { status = "rejected"; reason = "bad_args"; }
    else if (!remoteManual) { status = "rejected"; reason = "auto_mode"; }
    else if (cmd == "set_led") ledMode = on ? MODE_FORCE_ON : MODE_FORCE_OFF;
    else buzzMode = on ? MODE_FORCE_ON : MODE_FORCE_OFF;
    updateLED();
    updateBuzzer(millis());
  } else { status = "rejected"; reason = "unknown_cmd"; }
  String reply = "{\"status\":\"" + String(status) + "\"";
  if (reason) reply += ",\"reason\":\"" + String(reason) + "\"";
  reply += ",\"room_apply_ms\":" + String(millis()) + "}";
  commandServer.send(200, "application/json", reply);
  publishState();
}

void handleRemoteConfig() {
  String body = commandServer.arg("plain");
  int ver, warn, danger, seconds, humWarn = 60, humClose = 52, humDanger = 80;
  commandIntField(body, "hum_warn", humWarn); commandIntField(body, "hum_close", humClose);
  commandIntField(body, "hum_danger", humDanger);
  if (!commandIntField(body, "ver", ver) || !commandIntField(body, "warn", warn) ||
      !commandIntField(body, "danger", danger) || !commandIntField(body, "telemetry_s", seconds) ||
      warn < 0 || danger <= warn || danger > 4095 || seconds < 1 || seconds > 60 ||
      humClose < 0 || humWarn <= humClose || humDanger <= humWarn || humDanger > 100) {
    commandServer.send(400, "text/plain", "bad_config"); return;
  }
  cfgVer = ver;
  gasLimit = (warn / 4095.0f) * 100.0f;
  dangerRaw = (uint16_t)danger;
  humOpenTh = humWarn; humCloseTh = humClose; humDangerTh = humDanger;
  telemetryIntervalMs = (unsigned long)seconds * 1000UL;
  commandServer.send(200, "text/plain", "OK");
  if (windowMode == MODE_AUTO) updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
  publishState();
}

// --- SERI KOMUTLAR ---
void printStatus() {
  Serial.println("======= KAYNAK DURUM =======");
  Serial.printf("WiFi=%s IP=%s Health=%s\n",
                WiFi.status() == WL_CONNECTED ? "BAGLI" : "YOK",
                WiFi.localIP().toString().c_str(),
                centralHealthy ? "OK" : "YOK");
  Serial.printf("Personel=%d Mod=%s\n",
                occupants,
                manualOccupancy ? "MANUEL" : "MERKEZ");
  Serial.printf("Gaz=%.2f%% AcmaLimiti=%.2f%% Kapama<=%.2f%% | Sicaklik=%.2f Nem=%.2f\n",
                lastGas, gasLimit, getGasCloseThreshold(), lastTemp, lastHum);
  Serial.printf("Maruziyet=%lu/%lu sn | LED=%d BUZZ=%d ALARM=%d\n",
                (unsigned long)(exposureMs / 1000),
                (unsigned long)exposureLimitSec,
                ledState, buzzState, exposureAlarm);
  Serial.printf("Pencere=%d deg Hedef=%d deg (Mod=%d)\n",
                windowCurrentDeg, windowTargetDeg, (int)windowMode);
}

void handleSerial() {
  if (!Serial.available()) return;

  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toUpperCase();

  if (cmd == "GIR") {
    manualOccupancy = true;
    setOccupancy(occupants + 1, "MANUEL-GIR");
  } else if (cmd == "CIK") {
    manualOccupancy = true;
    setOccupancy(occupants - 1, "MANUEL-CIK");
  } else if (cmd == "PERSONEL AUTO") {
    manualOccupancy = false;
    pollOccupancy();
    Serial.println("[TEST] Personel bilgisi merkezden okunacak moda alindi");
  } else if (cmd == "LED AC") {
    ledMode = MODE_FORCE_ON;
  } else if (cmd == "LED KAPAT") {
    ledMode = MODE_FORCE_OFF;
  } else if (cmd == "LED AUTO") {
    ledMode = MODE_AUTO;
  } else if (cmd == "BUZZ AC") {
    buzzMode = MODE_FORCE_ON;
  } else if (cmd == "BUZZ KAPAT") {
    buzzMode = MODE_FORCE_OFF;
  } else if (cmd == "BUZZ AUTO") {
    buzzMode = MODE_AUTO;
  } else if (cmd == "PENCERE AC") {
    windowMode = MODE_FORCE_ON;
    windowTargetDeg = WINDOW_OPEN_DEG;
  } else if (cmd == "PENCERE KAPAT") {
    windowMode = MODE_FORCE_OFF;
    windowTargetDeg = WINDOW_CLOSED_DEG;
  } else if (cmd == "PENCERE AUTO") {
    windowMode = MODE_AUTO;
    updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
  } else if (cmd.startsWith("LIMIT ")) {
    float v = cmd.substring(6).toFloat();
    if (v >= 0.0f && v <= 100.0f) {
      gasLimit = v;
      Serial.printf("[AYAR] Gaz limiti=%.2f%% (kapatma<=%.2f%%)\n", gasLimit, getGasCloseThreshold());
      if (windowMode == MODE_AUTO) {
        updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
      }
    }
  } else if (cmd.startsWith("SURE ")) {
    long v = cmd.substring(5).toInt();
    if (v >= 1 && v <= 86400) {
      exposureLimitSec = (uint32_t)v;
      Serial.printf("[AYAR] Maruziyet suresi=%lu sn\n", (unsigned long)exposureLimitSec);
    }
  } else if (cmd == "SIFIRLA") {
    exposureMs = 0;
    exposureAlarm = false;
    Serial.println("[AYAR] Maruziyet sifirlandi");
  } else if (cmd == "DURUM") {
    printStatus();
  } else if (cmd == "YARDIM") {
    Serial.println(
      "GIR | CIK | PERSONEL AUTO\n"
      "LED AC | LED KAPAT | LED AUTO\n"
      "BUZZ AC | BUZZ KAPAT | BUZZ AUTO\n"
      "PENCERE AC | PENCERE KAPAT | PENCERE AUTO\n"
      "LIMIT <0-100> | SURE <sn> | SIFIRLA | DURUM");
  } else if (cmd.length() > 0) {
    Serial.println("[KOMUT] Bilinmeyen komut. 'YARDIM' yazin.");
  }

  updateLED();
  updateBuzzer(millis());
}

void setup() {
  Serial.begin(115200);
  Serial.setTimeout(50);
  delay(250);

  pinMode(PIN_LED, OUTPUT);
  digitalWrite(PIN_LED, LOW);

  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_GAS_ADC, ADC_11db);
  dht.begin();

  ESP32PWM::allocateTimer(0);
  windowServo.setPeriodHertz(50);
  windowServo.attach(SERVO_WINDOW_PIN, 500, 2400);
  windowServo.write(windowCurrentDeg);

  exposureTimer = timerBegin(1000000);  // ESP32 Arduino core 3.x: 1 MHz
  timerAttachInterrupt(exposureTimer, &onExposureSecond);
  timerAlarm(exposureTimer, 1000000, true, 0);

  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent(onWiFiEvent);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);

  ensureBulgurConnection(millis());
  commandServer.on("/command", HTTP_POST, handleRemoteCommand);
  commandServer.on("/config", HTTP_POST, handleRemoteConfig);
  commandServer.on("/access-state", HTTP_GET, handleAccessState);
  commandServer.on("/card-beep", HTTP_POST, handleCardBeep);
  commandServer.on("/occupancy-update", HTTP_POST, handleOccupancyUpdate);
  commandServer.begin();
  Serial.println("[KAYNAK ODASI] Hazir (LED=21, BUZZER=19, SERVO=18, GAS=34, DHT=4)");
}

void loop() {
  unsigned long now = millis();

  commandServer.handleClient();
  if (remoteManual && remoteManualUntil && (long)(now - remoteManualUntil) >= 0) {
    remoteManual = false;
    remoteManualUntil = 0;
    windowMode = MODE_AUTO;
    ledMode = MODE_AUTO;
    buzzMode = MODE_AUTO;
    updateWindowTargetByEnvironment(lastHum, lastGas, gasValid);
    updateLED();
    updateBuzzer(now);
    publishState();
  }

  handleSerial();
  ensureBulgurConnection(now);

  if (lastSensorTime == 0 || (now - lastSensorTime >= SENSOR_INTERVAL_MS)) {
    lastSensorTime = now;
    sampleSensors(now);
  }

  if (lastOccTime == 0 || (now - lastOccTime >= OCC_INTERVAL_MS)) {
    lastOccTime = now;
    pollOccupancy();
  }

  updateExposure(now);
  updateBuzzer(now);
  updateLED();
  stepWindowServo(now);

  now = millis();
  if (now - lastSendTime >= telemetryIntervalMs) {
    lastSendTime = now;
    sendTelemetry(now);
    if (WiFi.status() == WL_CONNECTED) publishState();
  }

  delay(15);
}

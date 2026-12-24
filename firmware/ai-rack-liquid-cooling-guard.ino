/*
 * ai-rack-liquid-cooling-guard.ino
 * AI 機櫃液冷守護 — ESP32 監控韌體 (MIT)
 * 感測: DS18B20 進/出水溫 x2, 霍爾流量計脈衝, 漏液繩(數位), 壓力類比輸入
 * 輸出: 蜂鳴器 + 告警繼電器乾接點 (只告警, 不自動停 CDU/泵)
 * 通訊: Wi-Fi + MQTT (PubSubClient), 序列埠除錯
 * 函式庫: OneWire, DallasTemperature, PubSubClient
 * 安全: 本韌體不取代原廠監控/安規/緊急停機程序; 門檻依設備規格驗證。
 */
#include <WiFi.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ---- 使用者設定 (勿把真實密碼 commit 到 repo, 改放 secrets.h) ----
const char* WIFI_SSID = "YOUR_SSID";
const char* WIFI_PASS = "YOUR_PASSWORD";
const char* MQTT_HOST = "192.168.1.10";
const int   MQTT_PORT = 1883;
const char* TOPIC = "ai-rack/liquid-cooling";

// ---- 接腳 ----
#define PIN_ONEWIRE   4    // DS18B20 x2 (4.7k 上拉)
#define PIN_FLOW      27   // 霍爾流量計脈衝
#define PIN_LEAK      26   // 漏液繩模組 DO (LOW=漏液, 依模組調整)
#define PIN_PRESSURE  34   // 壓力感測類比 0-3.3V
#define PIN_BUZZER    25
#define PIN_RELAY     33   // 告警乾接點
#define PIN_LED       2

// ---- 門檻 (依 CDU/冷板規格調整) ----
const float TEMP_SUPPLY_MAX = 35.0;  // 進水溫上限 C
const float DELTA_T_MAX     = 12.0;  // 進出水溫差上限 C
const float FLOW_MIN_LPM    = 1.0;   // 最低流量 L/min
const float PULSES_PER_LITRE = 450.0; // 依流量計校正

OneWire oneWire(PIN_ONEWIRE);
DallasTemperature sensors(&oneWire);
WiFiClient net; PubSubClient mqtt(net);
volatile unsigned long flowPulses = 0;
void IRAM_ATTR onFlow() { flowPulses++; }
unsigned long lastReport = 0, lastPulses = 0;
bool alarmLatched = false;

void connectNet() {
  if (WiFi.status() != WL_CONNECTED) { WiFi.begin(WIFI_SSID, WIFI_PASS); }
  if (WiFi.status() == WL_CONNECTED && !mqtt.connected())
    mqtt.connect("ai-rack-guard");
}
void setAlarm(bool on) {
  digitalWrite(PIN_RELAY, on ? HIGH : LOW);
  digitalWrite(PIN_BUZZER, on ? HIGH : LOW);
  digitalWrite(PIN_LED, on ? HIGH : LOW);
}
void setup() {
  Serial.begin(115200);
  pinMode(PIN_LEAK, INPUT_PULLUP);
  pinMode(PIN_FLOW, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT); pinMode(PIN_RELAY, OUTPUT); pinMode(PIN_LED, OUTPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlow, FALLING);
  sensors.begin();
  WiFi.mode(WIFI_STA); mqtt.setServer(MQTT_HOST, MQTT_PORT);
  Serial.println("ai-rack-liquid-cooling-guard boot");
}
void loop() {
  connectNet(); mqtt.loop();
  if (millis() - lastReport < 5000) return;
  unsigned long now = millis();
  float dtMin = (now - lastReport) / 60000.0; lastReport = now;
  unsigned long p = flowPulses; float flowLpm = (p - lastPulses) / PULSES_PER_LITRE / dtMin;
  lastPulses = p;
  sensors.requestTemperatures();
  float tSupply = sensors.getTempCByIndex(0);
  float tReturn = sensors.getTempCByIndex(1);
  float pressureKpa = analogRead(PIN_PRESSURE) / 4095.0 * 1000.0; // 依感測器量程校正
  bool leak = digitalRead(PIN_LEAK) == LOW;
  bool sensorFault = (tSupply < -50 || tReturn < -50);
  bool alarm = leak || sensorFault || tSupply > TEMP_SUPPLY_MAX ||
               (tReturn - tSupply) > DELTA_T_MAX || flowLpm < FLOW_MIN_LPM;
  if (alarm) alarmLatched = true;          // 漏液/異常鎖存, 人工檢查後重開機解除
  setAlarm(alarmLatched);
  char msg[256];
  snprintf(msg, sizeof(msg),
    "{\"t_supply\":%.1f,\"t_return\":%.1f,\"flow_lpm\":%.2f,\"pressure_kpa\":%.0f,\"leak\":%s,\"alarm\":%s}",
    tSupply, tReturn, flowLpm, pressureKpa, leak ? "true" : "false", alarm ? "true" : "false");
  Serial.println(msg);
  if (mqtt.connected()) mqtt.publish(TOPIC, msg);
}

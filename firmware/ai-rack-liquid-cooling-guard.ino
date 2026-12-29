/*
 * 液冷哨兵 LiquidGuard — ESP32 液冷迴路監測節點韌體 v1.0.0
 * 作者：曾默 / tsengmo（MIT License）
 *
 * 功能：
 *   - DS18B20 ×2 進/出水溫（OneWire）
 *   - 脈衝流量計（中斷計數，可校正脈衝常數）
 *   - 導電式漏液繩（LM393 比較器類比輸入）
 *   - 壓力傳感器類比輸入（選配，0.5–4.5V 經分壓）
 *   - 泵浦轉速脈衝（選配）、液位浮球開關（選配）
 *   - 繼電器乾接點 fail-safe 輸出 + 蜂鳴器分級警報
 *   - Wi-Fi AP 配網（首次開機或長按 BOOT 3 秒），設定存 NVS
 *   - MQTT 發布 liquidguard/<櫃號>/state（JSON），LWT 離線標記
 *   - 配對碼 topic 模式（公用 broker 驗證用）
 *   - ArduinoOTA 區網更新
 *
 * 函式庫：OneWire、DallasTemperature、PubSubClient（Arduino IDE 函式庫管理員安裝）
 *
 * ⚠️ 驗證狀態：本韌體尚未完成實機長時間驗證。部署前請在測試迴路完成
 *    感測器校正、漏液觸發、斷網/斷電 fail-safe 測試。
 * ⚠️ 安全：本節點為監測警報輔助，非認證保護裝置。繼電器串入停泵/斷電
 *    迴路須由合格電工依規範施工。
 */
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ArduinoOTA.h>

// ---------- 腳位 ----------
#define PIN_ONEWIRE   4    // DS18B20 資料（4.7k 上拉 3.3V）
#define PIN_FLOW      27   // 流量計脈衝（中斷）
#define PIN_LEAK      34   // 漏液比較器類比（僅輸入）
#define PIN_PRESSURE  35   // 壓力傳感器類比（分壓後，僅輸入）
#define PIN_PUMP_TACH 32   // 泵浦轉速脈衝（選配）
#define PIN_LEVEL     33   // 液位浮球（選配，低液位導通）
#define PIN_RELAY     26   // 繼電器模組 IN
#define PIN_BUZZER    25   // 蜂鳴器
#define PIN_BOOT      0    // BOOT 鍵：長按 3 秒重新配網

// ---------- 校正參數（用工具頁校正後填入） ----------
#define PULSES_PER_LITER 450.0f   // YF-S201 標稱約 450，依實際校正
#define T_IN_OFFSET      0.0f
#define T_OUT_OFFSET     0.0f
#define LEAK_ADC_THRESHOLD 1500   // 漏液繩導通時類比值低於此值（依比較器調整）
#define PRESSURE_MAX_KPA 1000.0f  // 傳感器滿量程 1.0 MPa
#define PRESSURE_DIVIDER 0.6667f  // 10k/20k 分壓比：Vadc = Vsensor * 20/(10+20)

// ---------- 警報門檻（與儀表板預設一致） ----------
#define FLOW_BAD_LPM    20.0f   // 低於此流量視為嚴重不足（依單櫃需求調整）
#define FLOW_WARN_LPM   60.0f
#define T_OUT_WARN      50.0f
#define T_OUT_BAD       58.0f
#define T_IN_WARN       38.0f
#define T_IN_BAD        45.0f
#define DP_WARN_KPA     220.0f
#define DP_BAD_KPA      320.0f

// ---------- 預填佔位（正式部署請用 AP 配網，勿把真實密碼提交公開 repo） ----------
const char* DEFAULT_SSID = "YOUR_WIFI_SSID";
const char* DEFAULT_PASS = "YOUR_WIFI_PASSWORD";
const char* DEFAULT_BROKER = "broker.emqx.io";  // 驗證用；正式環境請自架 broker
const int   DEFAULT_MQTT_PORT = 1883;

struct Config {
  String ssid, pass, broker, rack, pairCode, mqttUser, mqttPass;
  int mqttPort;
} cfg;

Preferences prefs;
WiFiClient net;
PubSubClient mqtt(net);
WebServer portal(80);
OneWire oneWire(PIN_ONEWIRE);
DallasTemperature sensors(&oneWire);
DeviceAddress addrIn, addrOut;
bool hasTempSensors = false;

volatile unsigned long flowPulses = 0;
volatile unsigned long tachPulses = 0;
void IRAM_ATTR onFlowPulse() { flowPulses++; }
void IRAM_ATTR onTachPulse() { tachPulses++; }

bool alarmActive = false;
bool warnActive = false;
bool silenced = false;
unsigned long lastPublish = 0;
unsigned long bootPressStart = 0;
float lastFlowLpm = 0, lastTIn = NAN, lastTOut = NAN, lastDpKpa = NAN;

String topicPrefix() {
  if (cfg.pairCode.length() > 0) return "liquidguard/" + cfg.pairCode + "/" + cfg.rack;
  return "liquidguard/" + cfg.rack;
}

void loadConfig() {
  prefs.begin("liquidguard", true);
  cfg.ssid = prefs.getString("ssid", DEFAULT_SSID);
  cfg.pass = prefs.getString("pass", DEFAULT_PASS);
  cfg.broker = prefs.getString("broker", DEFAULT_BROKER);
  cfg.mqttPort = prefs.getInt("port", DEFAULT_MQTT_PORT);
  cfg.rack = prefs.getString("rack", "RACK-01");
  cfg.pairCode = prefs.getString("pair", "");
  cfg.mqttUser = prefs.getString("muser", "");
  cfg.mqttPass = prefs.getString("mpass", "");
  prefs.end();
}

void saveConfig() {
  prefs.begin("liquidguard", false);
  prefs.putString("ssid", cfg.ssid);
  prefs.putString("pass", cfg.pass);
  prefs.putString("broker", cfg.broker);
  prefs.putInt("port", cfg.mqttPort);
  prefs.putString("rack", cfg.rack);
  prefs.putString("pair", cfg.pairCode);
  prefs.putString("muser", cfg.mqttUser);
  prefs.putString("mpass", cfg.mqttPass);
  prefs.end();
}

// ---------- AP 配網 ----------
bool needsProvisioning() {
  return cfg.ssid == DEFAULT_SSID || cfg.ssid.length() == 0;
}

void startPortal() {
  Serial.println("[配網] 開啟 AP: LiquidGuard-Setup，瀏覽 http://192.168.4.1");
  WiFi.mode(WIFI_AP);
  WiFi.softAP("LiquidGuard-Setup");
  portal.on("/", HTTP_GET, []() {
    String html = "<!doctype html><html lang='zh-Hant'><head><meta charset='utf-8'>"
      "<meta name='viewport' content='width=device-width,initial-scale=1'>"
      "<title>液冷哨兵配網</title><style>body{font-family:sans-serif;max-width:480px;"
      "margin:24px auto;padding:0 16px;background:#081120;color:#e8f1fb}"
      "label{display:block;margin:14px 0 4px;color:#93a9c4}input{width:100%;padding:10px;"
      "border-radius:8px;border:1px solid #1e3357;background:#0a1626;color:#e8f1fb}"
      "button{margin-top:20px;width:100%;padding:13px;border:0;border-radius:10px;"
      "background:#22d3ee;font-weight:700;font-size:16px}</style></head><body>"
      "<h2>💧 液冷哨兵節點配網</h2><form method='POST' action='/save'>"
      "<label>機房 Wi-Fi SSID</label><input name='ssid' required>"
      "<label>Wi-Fi 密碼</label><input name='pass' type='password'>"
      "<label>MQTT Broker 位址</label><input name='broker' value='" + cfg.broker + "'>"
      "<label>MQTT Port</label><input name='port' type='number' value='" + String(cfg.mqttPort) + "'>"
      "<label>Broker 帳號（選填）</label><input name='muser'>"
      "<label>Broker 密碼（選填）</label><input name='mpass' type='password'>"
      "<label>機櫃編號</label><input name='rack' value='" + cfg.rack + "' required>"
      "<label>配對碼（選填，公用 broker 驗證用）</label><input name='pair' value='" + cfg.pairCode + "'>"
      "<button type='submit'>儲存並重新開機</button></form></body></html>";
    portal.send(200, "text/html; charset=utf-8", html);
  });
  portal.on("/save", HTTP_POST, []() {
    cfg.ssid = portal.arg("ssid");
    cfg.pass = portal.arg("pass");
    cfg.broker = portal.arg("broker");
    cfg.mqttPort = portal.arg("port").toInt();
    if (cfg.mqttPort <= 0) cfg.mqttPort = DEFAULT_MQTT_PORT;
    cfg.mqttUser = portal.arg("muser");
    cfg.mqttPass = portal.arg("mpass");
    cfg.rack = portal.arg("rack");
    cfg.pairCode = portal.arg("pair");
    saveConfig();
    portal.send(200, "text/html; charset=utf-8",
      "<meta charset='utf-8'><p>已儲存，節點重新開機中…</p>");
    delay(800);
    ESP.restart();
  });
  portal.begin();
  // 配網模式下仍維持本機警報判斷（漏液/蜂鳴器/繼電器）
  while (true) {
    portal.handleClient();
    updateLocalAlarm(readLeak(), 0, NAN, NAN, NAN);
    delay(50);
  }
}

// ---------- 感測讀取 ----------
bool readLeak() {
  return analogRead(PIN_LEAK) < LEAK_ADC_THRESHOLD;
}

float readPressureKpa() {
  int raw = analogRead(PIN_PRESSURE);            // 0..4095 對應 0..3.3V
  float vAdc = raw / 4095.0f * 3.3f;
  float vSensor = vAdc / PRESSURE_DIVIDER;       // 還原傳感器輸出電壓
  if (vSensor < 0.25f) return NAN;               // 未接感測器
  float kpa = (vSensor - 0.5f) / 4.0f * PRESSURE_MAX_KPA;  // 0.5V=0, 4.5V=滿量程
  return constrain(kpa, 0.0f, PRESSURE_MAX_KPA);
}

// ---------- 本機警報（fail-safe） ----------
// 繼電器接法：正常狀態勵磁（COM-NO 導通表示正常），警報或節點斷電時釋放，
// 外部迴路以「接點斷開 = 警報」判讀，斷線/斷電都會被發現。
void updateLocalAlarm(bool leak, float flowLpm, float tIn, float tOut, float dpKpa) {
  alarmActive = leak
    || (flowLpm > 0 && flowLpm < FLOW_BAD_LPM)
    || (!isnan(tOut) && tOut >= T_OUT_BAD)
    || (!isnan(tIn) && tIn >= T_IN_BAD)
    || (!isnan(dpKpa) && dpKpa >= DP_BAD_KPA);
  warnActive = !alarmActive && (
    (flowLpm > 0 && flowLpm < FLOW_WARN_LPM)
    || (!isnan(tOut) && tOut >= T_OUT_WARN)
    || (!isnan(tIn) && tIn >= T_IN_WARN)
    || (!isnan(dpKpa) && dpKpa >= DP_WARN_KPA));

  digitalWrite(PIN_RELAY, alarmActive ? LOW : HIGH);  // 警報釋放（fail-safe）
  if (silenced && !leak) {
    digitalWrite(PIN_BUZZER, LOW);
  } else if (alarmActive) {
    digitalWrite(PIN_BUZZER, (millis() / 250) % 2 ? HIGH : LOW);   // 急促間歇
  } else if (warnActive) {
    digitalWrite(PIN_BUZZER, (millis() / 1000) % 4 == 0 ? HIGH : LOW);  // 緩慢提示
  } else {
    digitalWrite(PIN_BUZZER, LOW);
  }
}

// ---------- MQTT ----------
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.printf("[MQTT] %s => %s\n", topic, msg.c_str());
  if (msg.indexOf("silence") >= 0) silenced = true;          // 消音（漏液除外）
  if (msg.indexOf("unsilence") >= 0) silenced = false;
  if (msg.indexOf("relay_test") >= 0) {                      // 繼電器測試：釋放 2 秒
    digitalWrite(PIN_RELAY, LOW);
    delay(2000);
  }
}

bool connectMqtt() {
  String clientId = "liquidguard-" + cfg.rack + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String statusTopic = topicPrefix() + "/status";
  bool ok;
  if (cfg.mqttUser.length() > 0) {
    ok = mqtt.connect(clientId.c_str(), cfg.mqttUser.c_str(), cfg.mqttPass.c_str(),
                      statusTopic.c_str(), 0, true, "offline");
  } else {
    ok = mqtt.connect(clientId.c_str(), statusTopic.c_str(), 0, true, "offline");
  }
  if (ok) {
    mqtt.publish(statusTopic.c_str(), "online", true);
    mqtt.subscribe((topicPrefix() + "/cmd").c_str());
    Serial.println("[MQTT] 已連線 " + cfg.broker);
  }
  return ok;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLOW, INPUT_PULLUP);
  pinMode(PIN_PUMP_TACH, INPUT_PULLUP);
  pinMode(PIN_LEVEL, INPUT_PULLUP);
  pinMode(PIN_LEAK, INPUT);
  pinMode(PIN_PRESSURE, INPUT);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BOOT, INPUT_PULLUP);
  digitalWrite(PIN_RELAY, LOW);   // 開機先釋放，確認正常後才勵磁
  digitalWrite(PIN_BUZZER, LOW);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, RISING);
  attachInterrupt(digitalPinToInterrupt(PIN_PUMP_TACH), onTachPulse, RISING);

  sensors.begin();
  hasTempSensors = sensors.getDeviceCount() >= 2
    && sensors.getAddress(addrIn, 0) && sensors.getAddress(addrOut, 1);
  Serial.printf("[感測] DS18B20 數量 %d\n", sensors.getDeviceCount());

  loadConfig();
  if (needsProvisioning()) startPortal();   // 不會返回，配網後重開機

  WiFi.mode(WIFI_STA);
  WiFi.begin(cfg.ssid.c_str(), cfg.pass.c_str());
  Serial.print("[Wi-Fi] 連線中");
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 30000) {
    delay(300); Serial.print(".");
    updateLocalAlarm(readLeak(), 0, NAN, NAN, NAN);
  }
  Serial.println(WiFi.status() == WL_CONNECTED
    ? "\n[Wi-Fi] 已連線 " + WiFi.localIP().toString()
    : "\n[Wi-Fi] 連線失敗，本機警報持續運作，背景重試");

  mqtt.setServer(cfg.broker.c_str(), cfg.mqttPort);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(512);

  ArduinoOTA.setHostname(("liquidguard-" + cfg.rack).c_str());
  ArduinoOTA.begin();
}

void loop() {
  ArduinoOTA.handle();

  // 長按 BOOT 3 秒重新配網
  if (digitalRead(PIN_BOOT) == LOW) {
    if (bootPressStart == 0) bootPressStart = millis();
    if (millis() - bootPressStart > 3000) {
      prefs.begin("liquidguard", false);
      prefs.remove("ssid");
      prefs.end();
      ESP.restart();
    }
  } else {
    bootPressStart = 0;
  }

  // Wi-Fi / MQTT 背景重連（不阻塞本機警報）
  static unsigned long lastRetry = 0;
  if (WiFi.status() != WL_CONNECTED && millis() - lastRetry > 10000) {
    lastRetry = millis();
    WiFi.reconnect();
  }
  if (WiFi.status() == WL_CONNECTED && !mqtt.connected() && millis() - lastRetry > 5000) {
    lastRetry = millis();
    connectMqtt();
  }
  mqtt.loop();

  if (millis() - lastPublish < 2000) {
    // 發布間隔內仍更新蜂鳴器節奏
    updateLocalAlarm(readLeak(), lastFlowLpm, lastTIn, lastTOut, lastDpKpa);
    return;
  }
  float intervalS = (millis() - lastPublish) / 1000.0f;
  lastPublish = millis();

  noInterrupts();
  unsigned long fp = flowPulses; flowPulses = 0;
  unsigned long tp = tachPulses; tachPulses = 0;
  interrupts();
  float flowLpm = (fp / PULSES_PER_LITER) / intervalS * 60.0f;
  float pumpRpm = (tp / intervalS) * 60.0f / 2.0f;  // 假設每轉 2 脈衝，依泵浦調整

  float tIn = NAN, tOut = NAN;
  if (hasTempSensors) {
    sensors.requestTemperatures();
    tIn = sensors.getTempC(addrIn) + T_IN_OFFSET;
    tOut = sensors.getTempC(addrOut) + T_OUT_OFFSET;
    if (tIn < -50) tIn = NAN;    // -127 表示探頭離線
    if (tOut < -50) tOut = NAN;
  }
  bool leak = readLeak();
  float dpKpa = readPressureKpa();
  bool levelLow = digitalRead(PIN_LEVEL) == LOW;

  lastFlowLpm = flowLpm; lastTIn = tIn; lastTOut = tOut; lastDpKpa = dpKpa;
  updateLocalAlarm(leak, flowLpm, tIn, tOut, dpKpa);

  char buf[384];
  int n = snprintf(buf, sizeof(buf),
    "{\"rack\":\"%s\",\"flow_lpm\":%.1f,\"t_in\":%.1f,\"t_out\":%.1f,"
    "\"leak\":%s,\"alarm\":%s,\"pump_rpm\":%.0f,\"level_pct\":%d,\"uptime_s\":%lu",
    cfg.rack.c_str(), flowLpm,
    isnan(tIn) ? 0 : tIn, isnan(tOut) ? 0 : tOut,
    leak ? "true" : "false", alarmActive ? "true" : "false",
    pumpRpm, levelLow ? 10 : 80, millis() / 1000);
  if (!isnan(dpKpa) && n > 0 && n < (int)sizeof(buf) - 24) {
    n += snprintf(buf + n, sizeof(buf) - n, ",\"dp_kpa\":%.0f", dpKpa);
  }
  if (n > 0 && n < (int)sizeof(buf) - 2) snprintf(buf + n, sizeof(buf) - n, "}");

  Serial.println(buf);
  if (mqtt.connected()) mqtt.publish((topicPrefix() + "/state").c_str(), buf);
}

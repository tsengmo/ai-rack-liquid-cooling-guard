# 液冷哨兵 LiquidGuard

**AI 機櫃液冷監測與警報系統** — ESP32 節點 + MQTT 即時儀表板 + 工程計算器 + 巡檢報告

[![Release](https://img.shields.io/github/v/release/tsengmo/ai-rack-liquid-cooling-guard)](https://github.com/tsengmo/ai-rack-liquid-cooling-guard/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-cyan.svg)](LICENSE)

![液冷哨兵 Logo](assets/logo.svg)

## ⬇️ 下載

| 平台 | 下載 | 說明 |
|---|---|---|
| 🌐 網頁版 | [線上開啟](https://tsengmo.github.io/ai-rack-liquid-cooling-guard/) | 免安裝，瀏覽器直接監控與計算 |
| 📱 Android | [Releases 下載 APK](https://github.com/tsengmo/ai-rack-liquid-cooling-guard/releases) | 巡檢隨身看多櫃狀態 |
| 🖥️ Windows | [Releases 下載 EXE](https://github.com/tsengmo/ai-rack-liquid-cooling-guard/releases) | 值班室常駐監控，免安裝可攜版 |

每個 Release 附 `SHA256SUMS.txt`，下載後校驗：

```powershell
Get-FileHash .\ai-rack-liquid-cooling-guard-1.0.0.exe -Algorithm SHA256
```

程式啟動時會檢查 GitHub 是否有新版本並提示，不會自動下載或執行。

## 功能

- **即時監控（真實模式預設）**：MQTT over WebSocket 連你的 broker，`liquidguard/<櫃號>/state` 自動分櫃；
  流量、進/出水溫、ΔT、壓差、漏液、泵浦轉速、液位、電導率、結露裕度，趨勢圖 + CSV 匯出。
  沒有數據就顯示等待狀態，不造假；模擬模式為明確標示的開關，灌入同一組欄位供預覽。
- **分級警報**：漏液 / 流量 / 水溫 / 壓差 / 結露 / 液位 / 電導率，門檻可調（本機儲存），
  警報上升時可 POST Webhook 或 LINE Messaging API 推播（金鑰只存本機）。
- **工程計算器**：熱平衡 ΔT、所需流量、CDU 選型（含 N+1）、乙二醇/丙二醇濃度冰點與比熱、
  露點結露風險、PUE 估算、泵浦功率。
- **巡檢紀錄與報告**：逐櫃巡檢登錄，匯出 `{地點}液冷巡檢報告` DOCX / PDF / CSV，敘述依紀錄自動生成。
- **部署指南與工具**：台灣採購 BOM、接線表、MQTT schema、流量計/溫度校正、配對碼產生器。
- **ESP32 節點韌體**：DS18B20×2、脈衝流量、漏液繩、壓力、繼電器 fail-safe 乾接點、蜂鳴器、
  AP 配網、MQTT + LWT、OTA；斷網時本機警報照常動作。

## 介面預覽

- 首頁：產品介紹、系統架構、硬體套件定位
- 即時監控：多櫃卡片 + 分級警報 + 雙趨勢圖（溫度 / 流量壓差）
- 工程計算：六組計算器即時換算
- 警報規則：分級表 + 門檻設定 + 即時試算
- 巡檢紀錄：登錄表 + 報告匯出
- 部署指南 / 工具：BOM、接線、校正與測試訊息產生器

深色機房風介面，手機與桌機自適應；無任何外部 CDN，APK/EXE 離線可用。

## 硬體（每櫃一節點）

ESP32 DevKit、DS18B20 防水探頭 ×2、流量計（YF-S201 / 黃銅渦輪）、漏液繩 + LM393 比較器、
繼電器模組、蜂鳴器、12V→5V 降壓、IP65 防水盒；選配壓力傳感器、液位開關、電導率探頭。
單櫃材料約 NT$1,200–2,500，台灣電子材料行與電商可購，詳見 [`hardware/bom.csv`](hardware/bom.csv)
與 [`hardware/netlist.md`](hardware/netlist.md)。

## MQTT 資料格式

```json
// Topic: liquidguard/<櫃號>/state
{"rack":"RACK-01","flow_lpm":108.5,"t_in":28.1,"t_out":37.6,"dp_kpa":142,
 "leak":false,"alarm":false,"pump_rpm":3250,"level_pct":78,"conductivity_us":12}
```

## 驗證狀態（誠實揭露）

- ✅ 計算核心單元測試（`node tools/test_calc.js`）、www 打包引用完整性驗證（`tools/verify_www.js`）
- ✅ 儀表板 / MQTT 客戶端 / 報告匯出經模擬驗證
- ⚠️ ESP32 韌體與硬體接線**尚未完成實機長時間驗證**，部署前請在測試迴路完成校正與
  漏液/斷網/斷電 fail-safe 測試（清單見部署指南）
- ⚠️ 本系統為監測警報輔助，**非資料中心認證保護迴路**，不取代 CDU 原廠保護；
  繼電器串入停泵/斷電迴路須由合格電工依規範施工

## 開發

```bash
node tools/test_calc.js        # 計算核心測試
mkdir www && cp *.html www/ && cp -r assets www/
node tools/verify_www.js www   # 打包引用驗證
```

APK（Capacitor）與 EXE（Electron）由 GitHub Actions `release.yml` 建置，
圖示由 `assets/logo.svg` 產生，Release 附 SHA256SUMS。

## 授權

MIT License © 曾默 / tsengmo

## 液冷哨兵 LiquidGuard v1.0.0

AI 機櫃液冷監測與警報系統首個正式版。

### 下載
- **Android**：`ai-rack-liquid-cooling-guard-1.0.0.apk`
- **Windows**：`ai-rack-liquid-cooling-guard-1.0.0.exe`（免安裝可攜版）
- **網頁版**：https://tsengmo.github.io/ai-rack-liquid-cooling-guard/
- 校驗：`SHA256SUMS.txt`（PowerShell `Get-FileHash` 比對）

### 功能
- 即時監控：MQTT over WebSocket 多櫃監控（真實模式預設，模擬模式明確標示）、趨勢圖、CSV 匯出
- 分級警報：漏液 / 流量 / 水溫 / 壓差 / 結露 / 液位 / 電導率，門檻可調，Webhook / LINE 推播
- 工程計算：熱平衡、所需流量、CDU 選型、乙二醇濃度、露點結露、PUE、泵浦功率
- 巡檢紀錄：匯出 `{地點}液冷巡檢報告` DOCX / PDF / CSV
- ESP32 節點韌體：感測、fail-safe 繼電器、AP 配網、MQTT + LWT、OTA（見 repo `firmware/`）

### 注意
- ESP32 韌體與硬體尚未完成實機長時間驗證，部署前請完成測試迴路驗證
- 本系統為監測警報輔助，不取代 CDU 原廠保護；停泵/斷電接法須由電工施工

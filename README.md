# ai-rack-liquid-cooling-guard

AI 機櫃液冷守護：溫度、流量、漏液與告警監控的開源專案骨架。

Guardrails for AI rack liquid cooling: thermal, flow, leak and alert monitoring.

- Website: https://tsengmo.github.io/ai-rack-liquid-cooling-guard/
- Repository: https://github.com/tsengmo/ai-rack-liquid-cooling-guard
- License: MIT

## 目標

為高密度 AI / GPU 機櫃建立液冷監控骨架，把關鍵訊號集中檢視，及早發現異常，降低過熱、漏液與停機風險。

## 監控面向

- 溫度：進／出水溫、晶片與機櫃熱點趨勢
- 流量與壓力：泵、歧管（manifold）與冷板迴路狀態
- 漏液偵測：漏液感測、告警分級與處置紀錄
- 告警：門檻設定、通知與事件追蹤
- 維護：冷卻液品質、濾芯與接頭檢查紀錄

## 專案結構

- `index.html`：GitHub Pages 首頁
- `README.md`：本說明文件
- `LICENSE`：MIT License

## 使用方式

直接開啟 GitHub Pages 首頁即可瀏覽專案概覽；後續可在此骨架上接入感測器資料來源、儀表板與告警管道（例如 MQTT、Prometheus、Grafana 或廠商 API）。

## 注意事項

本專案目前為開源骨架與文件起點，不取代原廠監控、安規認證或現場維護程序。部署前請依設備規格與場域規範驗證所有門檻值，並保留人工巡檢與緊急停機流程。

## License

MIT License，詳見 [LICENSE](LICENSE)。

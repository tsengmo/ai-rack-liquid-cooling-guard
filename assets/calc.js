/* 液冷哨兵 LiquidGuard — 計算核心（純函式，瀏覽器與 Node 共用）
 * 熱平衡：P(kW) = 流量(L/min)/60 × ρ(kg/L) × cp(kJ/kg·K) × ΔT(K)
 * 水 ρ≈1.0、cp≈4.18；乙二醇溶液依濃度查表內插（近似值，僅供工程估算）。
 */
(function (root) {
  'use strict';

  // 乙二醇 EG / 丙二醇 PG 濃度表：[濃度%, 冰點°C, cp kJ/kgK, 密度 kg/L]（20°C 附近近似）
  var EG = [
    [0, 0, 4.18, 1.000], [10, -3.4, 4.05, 1.013], [20, -7.9, 3.90, 1.026],
    [30, -14.1, 3.72, 1.041], [40, -23.5, 3.53, 1.056], [50, -35.6, 3.33, 1.069],
    [60, -48.3, 3.12, 1.082]
  ];
  var PG = [
    [0, 0, 4.18, 1.000], [10, -3.3, 4.03, 1.008], [20, -7.8, 3.86, 1.016],
    [30, -13.6, 3.67, 1.025], [40, -21.6, 3.48, 1.034], [50, -33.8, 3.29, 1.043],
    [60, -48.9, 3.09, 1.052]
  ];

  function interp(table, x, col) {
    if (x <= table[0][0]) return table[0][col];
    for (var i = 1; i < table.length; i++) {
      if (x <= table[i][0]) {
        var a = table[i - 1], b = table[i];
        var f = (x - a[0]) / (b[0] - a[0]);
        return a[col] + f * (b[col] - a[col]);
      }
    }
    return table[table.length - 1][col];
  }

  /** 冷卻液物性：type 'water'|'eg'|'pg'，concPct 體積濃度 % */
  function coolantProps(type, concPct) {
    if (type === 'water' || !concPct) {
      return { freezeC: 0, cp: 4.18, rho: 1.0, volHeat: 4.18 };
    }
    var t = type === 'pg' ? PG : EG;
    var c = Math.max(0, Math.min(60, concPct));
    var cp = interp(t, c, 2), rho = interp(t, c, 3);
    return { freezeC: interp(t, c, 1), cp: cp, rho: rho, volHeat: cp * rho };
  }

  /** 熱平衡溫差 ΔT(K)。flow<=0 回傳 Infinity。volHeat = ρ×cp，預設水 4.18 */
  function deltaT(loadKw, flowLpm, volHeat) {
    var vh = volHeat || 4.18;
    if (!(flowLpm > 0)) return Infinity;
    return loadKw * 60 / (flowLpm * vh);
  }

  /** 達成目標 ΔT 所需流量 L/min */
  function requiredFlow(loadKw, targetDt, volHeat) {
    var vh = volHeat || 4.18;
    if (!(targetDt > 0)) return Infinity;
    return loadKw * 60 / (targetDt * vh);
  }

  /** 由流量與 ΔT 反推帶走的熱量 kW */
  function heatRemovedKw(flowLpm, dt, volHeat) {
    return flowLpm / 60 * (volHeat || 4.18) * dt;
  }

  /**
   * CDU 選型估算：racks 櫃 × 每櫃 kW，marginPct 安全餘裕 %，
   * unitKw 單台 CDU 額定 kW，redundant=true 採 N+1。
   */
  function cduSizing(racks, kwPerRack, marginPct, unitKw, redundant) {
    var load = racks * kwPerRack;
    var design = load * (1 + (marginPct || 0) / 100);
    var units = unitKw > 0 ? Math.ceil(design / unitKw) : 0;
    var total = units + (redundant && units > 0 ? 1 : 0);
    return {
      loadKw: load, designKw: design, unitsNeeded: units,
      unitsTotal: total, installedKw: total * unitKw,
      utilizationPct: total * unitKw > 0 ? design / (total * unitKw) * 100 : 0,
      flowAtDt10: requiredFlow(design, 10)
    };
  }

  /** 露點溫度（Magnus 公式），tempC 環境溫度，rhPct 相對濕度 % */
  function dewPoint(tempC, rhPct) {
    var rh = Math.max(1, Math.min(100, rhPct)) / 100;
    var a = 17.27, b = 237.7;
    var alpha = Math.log(rh) + a * tempC / (b + tempC);
    return b * alpha / (a - alpha);
  }

  /**
   * 結露風險：surfaceC 最冷表面（通常進水管壁）溫度，margin = 表面 - 露點。
   * level: ok(>=3K) / watch(1.5~3K) / warn(0~1.5K) / bad(<0 已結露)
   */
  function condensationRisk(surfaceC, ambientC, rhPct) {
    var dp = dewPoint(ambientC, rhPct);
    var margin = surfaceC - dp;
    var level = margin < 0 ? 'bad' : margin < 1.5 ? 'warn' : margin < 3 ? 'watch' : 'ok';
    return { dewPointC: dp, marginK: margin, level: level };
  }

  /** PUE = 總功率 / IT 功率 */
  function pue(itKw, auxKw) {
    if (!(itKw > 0)) return Infinity;
    return (itKw + auxKw) / itKw;
  }

  /** 輔助功率粗估：CDU 泵浦+風扇約為 IT 負載比例 + 固定值（經驗估算） */
  function pueEstimate(itKw, auxRatioPct, fixedKw) {
    var aux = itKw * (auxRatioPct || 0) / 100 + (fixedKw || 0);
    return { auxKw: aux, pue: pue(itKw, aux) };
  }

  /** 泵浦水力功率 kW：flow L/min、dp kPa、eff 效率 0~1 */
  function pumpPowerKw(flowLpm, dpKpa, eff) {
    var e = eff > 0 ? eff : 0.6;
    return (flowLpm / 60000) * (dpKpa * 1000) / e / 1000;
  }

  /** 管路壓差經驗估算（模擬/粗估用）：dp ≈ k × flow²，k 依迴路調整 */
  function pressureDropEstimate(flowLpm, k) {
    var kk = k || 0.004;
    return 8 + flowLpm * flowLpm * kk;
  }

  var DEFAULT_THRESHOLDS = {
    flowWarnRatio: 0.85,   // 流量 < 需求 × 此比例 → 警告
    flowBadRatio: 0.6,     // 流量 < 需求 × 此比例 → 警報
    tOutWarn: 50, tOutBad: 58,
    tInWarn: 38, tInBad: 45,
    dpWarnKpa: 220, dpBadKpa: 320,
    dewMarginWarnK: 1.5, dewMarginBadK: 0,
    levelLowPct: 20,
    conductivityWarnUs: 50, conductivityBadUs: 200
  };

  /**
   * 警報分級。state: {flow_lpm,t_in,t_out,dp_kpa,leak,alarm,pump_rpm,
   *   level_pct,conductivity_us,dew_margin_k,need_flow_lpm}
   * 回傳 {level:'ok'|'warn'|'bad', reasons:[{level,text}]}
   */
  function gradeAlarm(state, th) {
    th = Object.assign({}, DEFAULT_THRESHOLDS, th || {});
    var reasons = [];
    function add(level, text) { reasons.push({ level: level, text: text }); }
    if (state.leak) add('bad', '漏液繩偵測到液體');
    if (state.alarm && !state.leak) add('bad', '節點回報 alarm 旗標');
    var need = state.need_flow_lpm;
    if (need > 0 && isFinite(state.flow_lpm)) {
      if (state.flow_lpm < need * th.flowBadRatio) add('bad', '流量嚴重不足（' + state.flow_lpm.toFixed(1) + ' / 需求 ' + need.toFixed(1) + ' L/min）');
      else if (state.flow_lpm < need * th.flowWarnRatio) add('warn', '流量偏低（' + state.flow_lpm.toFixed(1) + ' / 需求 ' + need.toFixed(1) + ' L/min）');
    } else if (isFinite(state.flow_lpm) && state.flow_lpm <= 0.5) {
      add('bad', '流量近乎為零，泵浦可能停轉');
    }
    if (isFinite(state.t_out)) {
      if (state.t_out >= th.tOutBad) add('bad', '出水溫過高 ' + state.t_out.toFixed(1) + ' °C');
      else if (state.t_out >= th.tOutWarn) add('warn', '出水溫偏高 ' + state.t_out.toFixed(1) + ' °C');
    }
    if (isFinite(state.t_in)) {
      if (state.t_in >= th.tInBad) add('bad', '進水溫過高 ' + state.t_in.toFixed(1) + ' °C（CDU/冷卻塔異常）');
      else if (state.t_in >= th.tInWarn) add('warn', '進水溫偏高 ' + state.t_in.toFixed(1) + ' °C');
    }
    if (isFinite(state.dp_kpa)) {
      if (state.dp_kpa >= th.dpBadKpa) add('bad', '壓差過高 ' + state.dp_kpa.toFixed(0) + ' kPa（疑似堵塞）');
      else if (state.dp_kpa >= th.dpWarnKpa) add('warn', '壓差偏高 ' + state.dp_kpa.toFixed(0) + ' kPa');
    }
    if (isFinite(state.dew_margin_k)) {
      if (state.dew_margin_k < th.dewMarginBadK) add('bad', '管壁低於露點，結露中（裕度 ' + state.dew_margin_k.toFixed(1) + ' K）');
      else if (state.dew_margin_k < th.dewMarginWarnK) add('warn', '結露裕度不足（' + state.dew_margin_k.toFixed(1) + ' K）');
    }
    if (isFinite(state.level_pct) && state.level_pct < th.levelLowPct) {
      add('warn', '冷卻液液位偏低 ' + state.level_pct.toFixed(0) + '%');
    }
    if (isFinite(state.conductivity_us)) {
      if (state.conductivity_us >= th.conductivityBadUs) add('bad', '電導率過高 ' + state.conductivity_us.toFixed(0) + ' µS/cm（水質劣化/污染）');
      else if (state.conductivity_us >= th.conductivityWarnUs) add('warn', '電導率偏高 ' + state.conductivity_us.toFixed(0) + ' µS/cm');
    }
    if (isFinite(state.pump_rpm) && state.pump_rpm <= 0 && isFinite(state.flow_lpm) && state.flow_lpm > 1) {
      add('warn', '泵浦轉速回報為 0 但仍有流量（感測異常？）');
    }
    var level = reasons.some(function (r) { return r.level === 'bad'; }) ? 'bad'
      : reasons.length ? 'warn' : 'ok';
    return { level: level, reasons: reasons };
  }

  var api = {
    coolantProps: coolantProps, deltaT: deltaT, requiredFlow: requiredFlow,
    heatRemovedKw: heatRemovedKw, cduSizing: cduSizing, dewPoint: dewPoint,
    condensationRisk: condensationRisk, pue: pue, pueEstimate: pueEstimate,
    pumpPowerKw: pumpPowerKw, pressureDropEstimate: pressureDropEstimate,
    gradeAlarm: gradeAlarm, DEFAULT_THRESHOLDS: DEFAULT_THRESHOLDS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LGCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);

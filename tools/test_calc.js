/* 液冷哨兵計算核心單元測試：node tools/test_calc.js */
const assert = require('assert');
const C = require('../assets/calc.js');

let n = 0;
function ok(cond, msg) { assert(cond, msg); n++; }
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + ' got=' + a + ' want~' + b); }

// 熱平衡（沿用種子測試數值）
near(C.deltaT(72, 110), 9.4, 0.2, 'deltaT 72kW/110Lmin');
near(C.deltaT(41.8, 10), 60, 0.1, 'deltaT 41.8kW/10Lmin');
ok(!isFinite(C.deltaT(100, 0)), 'deltaT flow=0 -> Infinity');
ok(C.requiredFlow(72, 10) > 100 && C.requiredFlow(72, 10) < 106, 'requiredFlow 72kW dt10');
near(C.heatRemovedKw(110, C.deltaT(72, 110)), 72, 0.01, 'heatRemoved roundtrip');
// 乙二醇流量需求高於水
ok(C.requiredFlow(72, 10, C.coolantProps('eg', 30).volHeat) > C.requiredFlow(72, 10), 'EG needs more flow');

// 冷卻液物性
near(C.coolantProps('water', 0).cp, 4.18, 0.001, 'water cp');
near(C.coolantProps('eg', 30).freezeC, -14.1, 0.1, 'EG30 freeze');
near(C.coolantProps('pg', 40).freezeC, -21.6, 0.1, 'PG40 freeze');
ok(C.coolantProps('eg', 50).cp < C.coolantProps('eg', 20).cp, 'EG cp drops with conc');
near(C.coolantProps('eg', 25).freezeC, (-7.9 + -14.1) / 2, 0.2, 'EG25 freeze interp');

// CDU 選型
let cdu = C.cduSizing(10, 72, 15, 500, true);
near(cdu.loadKw, 720, 0.01, 'cdu load');
near(cdu.designKw, 828, 0.01, 'cdu design');
ok(cdu.unitsNeeded === 2 && cdu.unitsTotal === 3, 'cdu N+1 units');
ok(C.cduSizing(10, 72, 15, 500, false).unitsTotal === 2, 'cdu no redundancy');
ok(cdu.flowAtDt10 > 1100 && cdu.flowAtDt10 < 1250, 'cdu flow dt10');

// 露點與結露
near(C.dewPoint(24, 55), 14.4, 0.6, 'dewPoint 24C/55%');
near(C.dewPoint(30, 100), 30, 0.2, 'dewPoint saturated');
ok(C.condensationRisk(28, 24, 55).level === 'ok', 'condensation ok');
ok(C.condensationRisk(13, 24, 55).level === 'bad', 'condensation bad below dewpoint');
ok(C.condensationRisk(15.5, 24, 55).level === 'warn', 'condensation warn margin<1.5');
ok(C.condensationRisk(16.8, 24, 55).level === 'watch', 'condensation watch margin<3');

// PUE 與泵浦
near(C.pue(720, 72), 1.1, 0.001, 'pue');
near(C.pueEstimate(720, 8, 10).auxKw, 67.6, 0.01, 'pueEstimate aux');
near(C.pumpPowerKw(110, 150, 0.6), 0.458, 0.01, 'pump power');
ok(C.pressureDropEstimate(110) > C.pressureDropEstimate(50), 'dp rises with flow');

// 警報分級
const need = C.requiredFlow(72, 10);
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, t_in: 28, t_out: 37.4, dp_kpa: 140, leak: false }).level === 'ok', 'grade ok');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, leak: true }).level === 'bad', 'grade leak bad');
ok(C.gradeAlarm({ flow_lpm: 45, need_flow_lpm: need, t_in: 28, t_out: 51 }).level === 'bad', 'grade low flow bad');
ok(C.gradeAlarm({ flow_lpm: 85, need_flow_lpm: need, t_in: 28, t_out: 42 }).level === 'warn', 'grade flow warn');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, t_in: 41, t_out: 50.4 }).level === 'warn', 'grade hot inlet warn');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, t_in: 28, t_out: 37, dp_kpa: 350 }).level === 'bad', 'grade dp bad');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, dew_margin_k: -0.5 }).level === 'bad', 'grade dew bad');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, level_pct: 10 }).level === 'warn', 'grade level warn');
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, conductivity_us: 250 }).level === 'bad', 'grade conductivity bad');
ok(C.gradeAlarm({ flow_lpm: 0, t_in: 28, t_out: 60 }).level === 'bad', 'grade zero flow bad');
// 自訂門檻生效
ok(C.gradeAlarm({ flow_lpm: 110, need_flow_lpm: need, t_out: 52 }, { tOutWarn: 55 }).level === 'ok', 'custom threshold');

console.log('calc tests ' + n + '/' + n + ' pass');

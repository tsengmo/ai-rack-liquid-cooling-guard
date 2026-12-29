/* 液冷哨兵 LiquidGuard — 共用前端邏輯：導覽、設定、更新檢查、圖表 */
(function () {
  'use strict';
  var VERSION = '1.0.0';
  var REPO = 'tsengmo/ai-rack-liquid-cooling-guard';

  var PAGES = [
    ['index.html', '首頁'],
    ['dashboard.html', '即時監控'],
    ['calc.html', '工程計算'],
    ['alarms.html', '警報規則'],
    ['log.html', '巡檢紀錄'],
    ['guide.html', '部署指南'],
    ['tools.html', '工具']
  ];

  function currentPage() {
    var p = location.pathname.split('/').pop();
    return p === '' ? 'index.html' : p;
  }

  function buildNav() {
    var nav = document.getElementById('topnav');
    if (!nav) return;
    var cur = currentPage();
    var links = PAGES.map(function (p) {
      return '<a href="' + p[0] + '"' + (p[0] === cur ? ' class="on"' : '') + '>' + p[1] + '</a>';
    }).join('');
    nav.innerHTML =
      '<div class="inner">' +
      '<a class="brand" href="index.html"><img src="assets/logo.svg" alt="液冷哨兵 Logo">' +
      '<span>液冷哨兵<small>LIQUIDGUARD</small></span></a>' +
      '<div class="links">' + links + '</div></div>';
    var bar = document.createElement('div');
    bar.id = 'updateBar';
    nav.parentNode.insertBefore(bar, nav.nextSibling);
  }

  /* ---- 設定（localStorage） ---- */
  var SETTINGS_KEY = 'liquidguard.settings.v1';
  var DEFAULTS = {
    brokerUrl: 'wss://broker.emqx.io:8084/mqtt',
    topic: 'liquidguard/+/state',
    username: '',
    password: '',
    siteName: '',
    loadKw: 72,
    ambientC: 24,
    ambientRh: 55,
    webhookUrl: '',
    lineToken: '',
    lineTarget: '',
    thresholds: {}
  };
  function loadSettings() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      return Object.assign({}, DEFAULTS, raw ? JSON.parse(raw) : {});
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function saveSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) { /* 忽略 */ }
  }

  /* ---- 更新檢查：只提示，不自動下載/執行 ---- */
  function checkUpdate() {
    if (!/^https?:$/.test(location.protocol)) return;
    fetch('https://api.github.com/repos/' + REPO + '/releases/latest', {
      headers: { 'Accept': 'application/vnd.github+json' }
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (rel) {
      if (!rel || !rel.tag_name) return;
      var latest = rel.tag_name.replace(/^v/, '');
      if (compareVer(latest, VERSION) > 0) {
        var bar = document.getElementById('updateBar');
        if (bar) {
          bar.innerHTML = '🔔 有新版本 v' + latest + '（目前 v' + VERSION + '）— ' +
            '<a href="' + rel.html_url + '" target="_blank" rel="noopener" style="color:#fff;font-weight:700">前往 GitHub 下載</a>';
          bar.style.display = 'block';
        }
      }
    }).catch(function () { /* 離線時靜默 */ });
  }
  function compareVer(a, b) {
    var pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  }

  /* ---- 簡易折線圖（canvas，無外部函式庫） ---- */
  function drawChart(canvas, series, opts) {
    opts = opts || {};
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = w * dpr; canvas.height = h * dpr;
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    var padL = 44, padR = 10, padT = 12, padB = 22;
    var all = [];
    series.forEach(function (s) { s.data.forEach(function (v) { if (isFinite(v)) all.push(v); }); });
    if (!all.length) {
      ctx.fillStyle = '#93a9c4'; ctx.font = '14px system-ui';
      ctx.fillText('尚無資料', padL, h / 2);
      return;
    }
    var min = opts.min !== undefined ? opts.min : Math.min.apply(null, all);
    var max = opts.max !== undefined ? opts.max : Math.max.apply(null, all);
    if (max - min < 1) { max += 0.5; min -= 0.5; }
    var span = max - min; min -= span * 0.08; max += span * 0.08;
    function X(i, n) { return padL + (w - padL - padR) * (n <= 1 ? 0 : i / (n - 1)); }
    function Y(v) { return padT + (h - padT - padB) * (1 - (v - min) / (max - min)); }
    ctx.strokeStyle = '#1e3357'; ctx.fillStyle = '#93a9c4'; ctx.font = '11px system-ui'; ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var v = min + (max - min) * g / 4, y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(v.toFixed(opts.decimals !== undefined ? opts.decimals : 0), 6, y + 4);
    }
    if (opts.unit) ctx.fillText(opts.unit, 6, padT);
    series.forEach(function (s) {
      ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
      var started = false;
      s.data.forEach(function (v, i) {
        if (!isFinite(v)) { started = false; return; }
        var x = X(i, s.data.length), y = Y(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });
    // 圖例
    var lx = padL + 4;
    ctx.font = '12px system-ui';
    series.forEach(function (s) {
      ctx.fillStyle = s.color; ctx.fillRect(lx, 4, 14, 4);
      ctx.fillStyle = '#c9d8ec'; ctx.fillText(s.label, lx + 18, 10);
      lx += 24 + ctx.measureText(s.label).width + 14;
    });
  }

  function fmt(v, digits) {
    return isFinite(v) ? Number(v).toFixed(digits === undefined ? 1 : digits) : '—';
  }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  window.LG = {
    VERSION: VERSION, REPO: REPO,
    loadSettings: loadSettings, saveSettings: saveSettings,
    drawChart: drawChart, fmt: fmt, esc: esc, checkUpdate: checkUpdate
  };

  document.addEventListener('DOMContentLoaded', function () {
    buildNav();
    var y = document.getElementById('verFoot');
    if (y) y.textContent = 'v' + VERSION;
    checkUpdate();
  });
})();

/* 驗證 www 打包完整性：每個 HTML 的 href/src 本地引用都必須存在於 www 內。
 * 用法：node tools/verify_www.js [www目錄]（預設 www）
 * 這是為了避免「APK 白畫面/缺資產」類事故：打包前先證明所有引用可解析。
 */
const fs = require('fs');
const path = require('path');

const root = process.argv[2] || 'www';
const REQUIRED = [
  'index.html', 'dashboard.html', 'calc.html', 'alarms.html',
  'log.html', 'guide.html', 'tools.html',
  'assets/style.css', 'assets/app.js', 'assets/calc.js',
  'assets/mqtt.js', 'assets/logo.svg', 'assets/splash.svg'
];

let failures = 0;
for (const rel of REQUIRED) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error('MISSING required file: ' + rel);
    failures++;
  }
}

const htmlFiles = fs.existsSync(root)
  ? fs.readdirSync(root).filter((f) => f.endsWith('.html'))
  : [];
let checked = 0;
for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    if (/^(https?:|mailto:|#|data:|javascript:)/.test(ref)) continue;
    const clean = ref.split('#')[0].split('?')[0];
    if (!clean) continue;
    checked++;
    const target = path.join(root, path.dirname(file), clean);
    if (!fs.existsSync(target)) {
      console.error('BROKEN ref in ' + file + ': ' + ref);
      failures++;
    }
  }
  if (!html.includes('assets/logo.svg')) {
    console.error('NO LOGO in ' + file);
    failures++;
  }
  if (!html.includes('assets/style.css')) {
    console.error('NO CSS in ' + file);
    failures++;
  }
}

if (failures > 0) {
  console.error('verify_www FAILED: ' + failures + ' problem(s), ' + checked + ' refs checked');
  process.exit(1);
}
console.log('verify_www OK: ' + htmlFiles.length + ' pages, ' + checked + ' local refs all resolve in ' + root);

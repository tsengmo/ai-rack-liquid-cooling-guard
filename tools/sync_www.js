/* 將根目錄 HTML 與 assets 同步到 www（Capacitor / Electron 使用）。 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const www = path.join(root, 'www');

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });

let count = 0;
for (const name of fs.readdirSync(root)) {
  if (name.endsWith('.html')) {
    fs.copyFileSync(path.join(root, name), path.join(www, name));
    count++;
  }
}

const assets = path.join(root, 'assets');
if (fs.existsSync(assets)) {
  fs.cpSync(assets, path.join(www, 'assets'), { recursive: true });
}

if (!fs.existsSync(path.join(www, 'index.html'))) {
  console.error('sync_www: www/index.html missing');
  process.exit(1);
}
console.log('sync_www done:', count, 'html files -> www/');

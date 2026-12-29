/* 由 assets/logo.svg / splash.svg 產生各平台圖示（CI 使用，需 sharp）。
 * 用法：node tools/make_icons.js
 * 產出：build/icon.png(1024)、build/icon-512.png，
 *       android mipmap 各密度 ic_launcher 圖示（若 android 專案存在），
 *       android drawable/splash.png
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

async function png(svgPath, size, outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await sharp(svgPath, { density: 300 }).resize(size, size).png().toFile(outPath);
  console.log('icon', outPath, size + 'x' + size);
}

(async () => {
  const logo = 'assets/logo.svg';
  const splash = 'assets/splash.svg';
  await png(logo, 1024, 'build/icon.png');
  await png(logo, 512, 'build/icon-512.png');

  const res = 'android/app/src/main/res';
  if (fs.existsSync(res)) {
    const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [d, size] of Object.entries(densities)) {
      await png(logo, size, path.join(res, 'mipmap-' + d, 'ic_launcher.png'));
      await png(logo, size, path.join(res, 'mipmap-' + d, 'ic_launcher_round.png'));
      await png(logo, size, path.join(res, 'mipmap-' + d, 'ic_launcher_foreground.png'));
    }
    // 移除 adaptive icon XML，讓啟動器直接使用產生的 PNG
    const anydpi = path.join(res, 'mipmap-anydpi-v26');
    if (fs.existsSync(anydpi)) fs.rmSync(anydpi, { recursive: true, force: true });
    await png(splash, 1024, path.join(res, 'drawable', 'splash.png'));
    for (const d of fs.readdirSync(res)) {
      if (d.startsWith('drawable') && fs.existsSync(path.join(res, d, 'splash.png'))) {
        await png(splash, 1024, path.join(res, d, 'splash.png'));
      }
    }
  }
  console.log('make_icons done');
})().catch((e) => { console.error(e); process.exit(1); });

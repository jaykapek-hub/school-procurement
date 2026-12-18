/** desktop/stage.js — เตรียมโฟลเดอร์ที่ใช้แพ็ก/ทดสอบแอป Electron: out/app (main.js, preload.js, package.json, index.html) */
'use strict';
const fs = require('fs'), path = require('path');
const { build } = require('./build');
const root = path.join(__dirname, '..');
function stage(dir) {
  dir = dir || path.join(root, 'out', 'app');
  build();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  ['main.js', 'preload.js', 'drive-adapter.js', 'package.json'].forEach((f) => fs.copyFileSync(path.join(root, 'electron', f), path.join(dir, f)));
  fs.copyFileSync(path.join(root, 'dist', 'index.html'), path.join(dir, 'index.html'));
  fs.copyFileSync(path.join(root, 'desktop', 'envelope.js'), path.join(dir, 'envelope.js'));
  return dir;
}
if (require.main === module) console.log('เตรียมแล้วที่ ' + stage(process.argv[2]));
module.exports = { stage };

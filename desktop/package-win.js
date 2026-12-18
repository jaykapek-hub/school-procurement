/**
 * desktop/package-win.js — แพ็กเป็นโปรแกรม Windows (โฟลเดอร์ + .exe ไม่ต้องติดตั้ง ไม่ต้องใช้สิทธิ์ Admin)
 * รัน: node desktop/package-win.js <โฟลเดอร์ที่ติดตั้ง @electron/packager> [โฟลเดอร์ผลลัพธ์]
 */
'use strict';
const path = require('path');
const { stage } = require('./stage');
const nm = process.argv[2];
const outDir = path.resolve(process.argv[3] || path.join(__dirname, '..', 'out'));
if (!nm) { console.error('ระบุโฟลเดอร์ที่ติดตั้ง @electron/packager'); process.exit(1); }
const packager = require(path.join(path.resolve(nm), 'node_modules', '@electron', 'packager'));
(async () => {
  const dir = stage(path.join(outDir, 'app'));
  const res = await packager({
    dir, out: path.join(outDir, 'win'), name: 'SchoolProcurement', platform: 'win32', arch: 'x64',
    electronVersion: '33.4.11', overwrite: true, prune: false, asar: true, quiet: true,
    appVersion: '4.3.0', executableName: 'SchoolProcurement'
  });
  console.log('แพ็กแล้ว:', res.join(', '));
})().catch((e) => { console.error('แพ็กไม่สำเร็จ:', e.message); process.exit(1); });

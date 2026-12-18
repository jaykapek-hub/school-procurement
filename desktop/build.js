/**
 * desktop/build.js — สร้างโปรแกรมออฟไลน์เป็นไฟล์ HTML ไฟล์เดียว (dist/index.html)
 * รัน: node desktop/build.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const SERVER = ['Util', 'Schema', 'SeedData', 'DbLite', 'Sequence', 'Db', 'SyncMeta', 'Sync', 'Setup', 'Authz', 'Auth', 'Budget', 'Files', 'Cases', 'CaseWork', 'Thai', 'Template', 'DocContext', 'DefaultTemplates', 'Docs', 'Receiving', 'Inventory', 'Reports', 'Resources', 'Dashboard', 'Api', 'Code'];

function workerSource() {
  const parts = [read('desktop/gas-shim.js'), 'var GasShim = (typeof GasShim !== "undefined") ? GasShim : self.GasShim;', read('desktop/worker-prelude.js')];
  SERVER.forEach((f) => parts.push('// ===== ' + f + '.gs =====\n' + read('server/' + f + '.gs')));
  parts.push(read('desktop/LocalMode.js'), read('desktop/envelope.js'), read('desktop/worker-main.js'));
  return parts.join('\n;\n');
}

function build() {
  const worker = workerSource().replace(/<\/script/gi, '<\\/script');
  let html = read('client/index.html');
  const bridge = read('desktop/local-bridge.js').replace(/<\/script/gi, '<\\/script');
  // ฟอนต์ TH Sarabun New ฝังในไฟล์ เพื่อให้เอกสารพิมพ์ออกเหมือนกันทุกเครื่อง แม้ไม่ได้ติดตั้งฟอนต์
  const face = (file, weight, style) => '@font-face{font-family:"TH Sarabun New";font-weight:' + weight + ';font-style:' + style + ';src:url(data:font/woff;base64,' + fs.readFileSync(path.join(root, 'desktop', 'fonts', file)).toString('base64') + ') format("woff")}';
  const fontCss = [face('THSarabunNew-Regular.woff', 400, 'normal'), face('THSarabunNew-Bold.woff', 700, 'normal'), face('THSarabunNew-Italic.woff', 400, 'italic')].join('\n');
  const fontScript = '<script>window.DOC_FONT_CSS = ' + JSON.stringify(fontCss) + ';</script>\n';
  const inject = fontScript + '<script type="text/plain" id="worker-src">\n' + worker + '\n</script>\n<script>\n' + bridge + '\n</script>\n';
  if (html.indexOf('<script>') < 0) throw new Error('ไม่พบ <script> ใน client/index.html');
  html = html.replace('<script>', () => inject + '<script>');
  // โปรแกรมออฟไลน์ต้องไม่เรียกอินเทอร์เน็ต: ตัดลิงก์ฟอนต์ออนไลน์ (ใช้ฟอนต์ที่มีในเครื่อง; ฟอนต์ TH Sarabun New ฝังในเฟส 5)
  html = html.replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, '');
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist', 'index.html'), html, 'utf8');
  return html.length;
}

if (require.main === module) {
  const n = build();
  console.log('สร้าง dist/index.html แล้ว ขนาด ' + Math.round(n / 1024) + ' KB');
}
module.exports = { build, workerSource };

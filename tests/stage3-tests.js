/** tests/stage3-tests.js — ตัวเชื่อมโฟลเดอร์ Google Drive (electron/drive-adapter.js): Node ล้วน ไม่ต้องใช้ Electron */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const Drive = require('../electron/drive-adapter.js');
let pass = 0, fail = 0;
function test(name, fn) { try { fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e && e.message)); } }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 's3-'));
const mk = (o) => JSON.stringify(Object.assign({ format: 'school-procurement-local', version: 2, dataset_id: 'DS-AAAAAAAA-1111', schema_version: 8, app_version: 't',
  sync: { backup_id: crypto.randomUUID(), device_id: 'DEV-A-0000', parent_backup_id: '' }, integrity: { records: { Cases: 1 }, hash: 'h' }, sheets: [{ name: 'X', data: [['a'], [1]] }] }, o || {}));
const withSync = (o, sync) => mk(Object.assign({}, o, { sync: Object.assign({ backup_id: crypto.randomUUID(), device_id: 'DEV-A-0000', parent_backup_id: '' }, sync) }));
const chk = (t) => { try { const j = JSON.parse(t); return j.sheets ? { ok: true } : { ok: false, message: 'bad' }; } catch (e) { return { ok: false, message: 'json' }; } };
const base = (d) => ({ driveDir: d, deviceId: 'DEV-A-0000', seen: [], checkData: chk });
const P = (d) => path.join(d, 'SchoolProcurement_Backup');
const count = (dir) => { try { return fs.readdirSync(dir).length; } catch (e) { return 0; } };

console.log('Stage 3 — Drive adapter');

test('สำรองครั้งแรก: สร้างโครงสร้าง + current + manifest ไม่มี history', () => {
  const d = tmp(), t = mk();
  const r = Drive.backup(Object.assign(base(d), { text: t }));
  assert.strictEqual(r.mode, 'current'); assert.strictEqual(r.historyFile, '');
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t);
  const man = JSON.parse(fs.readFileSync(path.join(P(d), 'manifest.json'), 'utf8'));
  assert.strictEqual(man.backup_id, r.backup_id); assert.strictEqual(man.dataset_id, 'DS-AAAAAAAA-1111'); assert.strictEqual(man.status, 'OK'); assert.strictEqual(man.records.Cases, 1);
  assert.ok(fs.existsSync(path.join(P(d), '_History')) && fs.existsSync(path.join(P(d), '_Branches')));
  assert.strictEqual(count(path.join(P(d), '_History')), 0);
});
test('สำรองครั้งที่สอง: ฉบับเดิมไปอยู่ _History ตรงทุกไบต์ แล้วไฟล์หลักเป็นฉบับใหม่', () => {
  const d = tmp(), t1 = mk(), t2 = mk();
  Drive.backup(Object.assign(base(d), { text: t1 }));
  const r = Drive.backup(Object.assign(base(d), { text: t2 }));
  assert.ok(r.historyFile);
  assert.strictEqual(fs.readFileSync(path.join(P(d), '_History', r.historyFile), 'utf8'), t1);
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t2);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(P(d), 'manifest.json'), 'utf8')).history_file, r.historyFile);
});
test('สำรองหลายครั้ง: ประวัติสะสมครบ ไม่มีอะไรถูกลบ (35 ครั้ง > 30)', () => {
  const d = tmp();
  for (let i = 0; i < 35; i++) Drive.backup(Object.assign(base(d), { text: mk() }));
  assert.strictEqual(count(path.join(P(d), '_History')), 34);
});
test('ข้อมูลคนละสายใน Drive: ไม่ทับ เก็บฉบับนี้ใน _Branches', () => {
  const d = tmp(), other = mk({ dataset_id: 'DS-BBBBBBBB-2222' }), mine = mk();
  Drive.backup(Object.assign(base(d), { text: other }));
  const r = Drive.backup(Object.assign(base(d), { text: mine }));
  assert.strictEqual(r.mode, 'branch');
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), other);
  assert.strictEqual(fs.readFileSync(path.join(d, r.file), 'utf8'), mine);
  assert.strictEqual(count(path.join(P(d), '_History')), 0);
});
test('สายเดียวกันแต่อีกเครื่องเขียนไว้และเครื่องนี้ยังไม่เคยตรวจ: ไม่ทับ; หลังรวม (seen) จึงทับได้', () => {
  const d = tmp(), fromB = withSync({}, { device_id: 'DEV-B-9999' }), mine = mk();
  Drive.backup(Object.assign(base(d), { text: fromB, deviceId: 'DEV-B-9999' }));
  const r1 = Drive.backup(Object.assign(base(d), { text: mine }));
  assert.strictEqual(r1.mode, 'branch'); assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), fromB);
  const seenId = JSON.parse(fromB).sync.backup_id;
  const r2 = Drive.backup(Object.assign(base(d), { text: mk(), seen: [seenId] }));
  assert.strictEqual(r2.mode, 'current'); assert.ok(r2.historyFile);
  assert.strictEqual(fs.readFileSync(path.join(P(d), '_History', r2.historyFile), 'utf8'), fromB);   // ฉบับของ B ยังอยู่ในประวัติ
});
test('สำเนา _History ล้มเหลว: ไม่เขียนทับไฟล์หลัก', () => {
  const d = tmp(), t1 = mk();
  Drive.backup(Object.assign(base(d), { text: t1 }));
  const orig = fs.copyFileSync; fs.copyFileSync = () => { throw new Error('disk full'); };
  try { assert.throws(() => Drive.backup(Object.assign(base(d), { text: mk() })), /disk full/); } finally { fs.copyFileSync = orig; }
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t1);
});
test('สำเนา _History ไม่ตรงต้นฉบับ: ไม่เขียนทับไฟล์หลัก', () => {
  const d = tmp(), t1 = mk();
  Drive.backup(Object.assign(base(d), { text: t1 }));
  const orig = fs.copyFileSync;
  fs.copyFileSync = (a, b, f) => { orig(a, b, f); fs.writeFileSync(b, 'ตัดท้าย'); };
  try { assert.throws(() => Drive.backup(Object.assign(base(d), { text: mk() })), /ไม่ตรงกับต้นฉบับ/); } finally { fs.copyFileSync = orig; }
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t1);
});
test('ตรวจหลังเขียนไม่ผ่าน: ย้อนกลับเป็นฉบับเดิม และฉบับเดิมยังอยู่ใน _History', () => {
  const d = tmp(), t1 = mk();
  Drive.backup(Object.assign(base(d), { text: t1 }));
  assert.throws(() => Drive.backup(Object.assign(base(d), { text: mk(), checkData: () => ({ ok: false, message: 'ผิด' }) })), /ย้อนกลับ/);
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t1);
  assert.strictEqual(count(path.join(P(d), '_History')), 1);
});
test('ไฟล์หลักบน Drive เสีย: เก็บฉบับเสียไว้ใน _History แล้วเขียนฉบับดี (ไม่หายเงียบ)', () => {
  const d = tmp(); fs.mkdirSync(P(d), { recursive: true });
  fs.writeFileSync(path.join(P(d), 'current_data.json'), '{ไฟล์เสีย');
  const t = mk(), r = Drive.backup(Object.assign(base(d), { text: t }));
  assert.strictEqual(r.mode, 'current');
  assert.strictEqual(fs.readFileSync(path.join(P(d), '_History', r.historyFile), 'utf8'), '{ไฟล์เสีย');
  assert.strictEqual(fs.readFileSync(path.join(P(d), 'current_data.json'), 'utf8'), t);
});
test('ไม่พบโฟลเดอร์ Drive: แจ้งเป็นภาษาไทย ไม่สร้างโฟลเดอร์ผี', () => {
  const d = path.join(tmp(), 'ไม่มี');
  assert.throws(() => Drive.backup(Object.assign(base(d), { text: mk() })), /ไม่พบโฟลเดอร์/);
  assert.ok(!fs.existsSync(d));
});
test('list/read: เห็นฉบับล่าสุด + ประวัติ + branches + ไฟล์รุ่นเก่า; อ่านได้เฉพาะเส้นทางที่ถูกต้อง', () => {
  const d = tmp();
  Drive.backup(Object.assign(base(d), { text: mk() })); Drive.backup(Object.assign(base(d), { text: mk() }));
  Drive.backup(Object.assign(base(d), { text: mk({ dataset_id: 'DS-CCCCCCCC-3333' }) }));
  fs.writeFileSync(path.join(d, 'backup-20261201-101010-manual.json'), mk());
  const rows = Drive.list(d), kinds = rows.map((r) => r.kind).sort();
  assert.deepStrictEqual(kinds, ['branch', 'current', 'history', 'legacy']);
  rows.forEach((r) => assert.ok(Drive.read(d, r.rel).length > 10));
  ['../x.json', 'SchoolProcurement_Backup/../../etc/passwd', 'SchoolProcurement_Backup/_History/../current_data.json', '/abs.json', 'SchoolProcurement_Backup/_History/x.txt', ''].forEach((bad) =>
    assert.throws(() => Drive.read(d, bad), /ไม่ถูกต้อง/));
});
test('ซอร์สไม่มีคำสั่งลบไฟล์สำรองเลย (ไม่ลบอัตโนมัติ)', () => {
  const a = fs.readFileSync(path.join(__dirname, '../electron/drive-adapter.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const m = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/unlink|rmSync|rmdir/.test(a), 'adapter');
  const lines = m.split('\n').filter((l) => /unlink|rmSync|rmdir/.test(l));
  assert.ok(lines.every((l) => /probe/.test(l)), 'main.js ลบได้เฉพาะไฟล์ทดสอบการเขียน: ' + lines.join('|'));
  assert.ok(!/AUTO_BACKUP|rotate\(/.test(m), 'ไม่มีสำรอง/หมุนเวียนอัตโนมัติ');
});

console.log('\nผ่าน ' + pass + ' | ไม่ผ่าน ' + fail);
process.exit(fail ? 1 : 0);

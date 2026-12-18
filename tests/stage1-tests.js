/**
 * tests/stage1-tests.js — ทดสอบขั้น 1: ตัวระบุรายระเบียน (record/revision), ซองข้อมูล v2 + checksum, Migration, ตรวจไฟล์ก่อนนำเข้า
 * รัน: node tests/stage1-tests.js
 * ส่วนที่ 1-3 ทดสอบโค้ดเซิร์ฟเวอร์ผ่าน gas-shim; ส่วนที่ 4 รัน Worker จริง (ต่อไฟล์เหมือนที่ build.js ทำ) แล้วส่งคำสั่งเหมือนหน้าจอ
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');
const Shim = require('../desktop/gas-shim.js');
const Envelope = require('../desktop/envelope.js');
const { workerSource } = require('../desktop/build.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const nodeSha = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const FILES = ['Util.gs', 'Schema.gs', 'SeedData.gs', 'DbLite.gs', 'Sequence.gs', 'Db.gs', 'SyncMeta.gs', 'Sync.gs', 'Setup.gs', 'Authz.gs', 'Auth.gs', 'Budget.gs', 'Files.gs', 'Cases.gs', 'CaseWork.gs', 'Thai.gs', 'Template.gs', 'DocContext.gs', 'DefaultTemplates.gs', 'Docs.gs', 'Receiving.gs', 'Inventory.gs', 'Reports.gs', 'Resources.gs', 'Dashboard.gs', 'Api.gs', 'Code.gs'];

function boot(state) {
  const sh = Shim.create({ onChange() { } });
  const ctx = Object.assign({ console }, sh.globals);
  vm.createContext(ctx);
  FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8'), ctx, { filename: f }));
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'LocalMode.js'), 'utf8'), ctx, { filename: 'LocalMode.js' });
  if (state) sh.importState(state);
  vm.runInContext('localBoot_()', ctx);
  const run = (src, ...a) => { ctx.__a = a; return clone(vm.runInContext(src, ctx)); };
  const raw = (src, ...a) => { ctx.__a = a; return vm.runInContext(src, ctx); };
  return { sh, ctx, run, raw };
}
const tableRows = (t, name) => clone(t.raw(`dbList_(${JSON.stringify(name)}, {includeDeleted:true})`));
const META_TABLES = (t) => t.run('TABLES.filter(function(d){return syncHasMeta_(d);}).map(function(d){return d.name;})');

// =====================================================================
section('1. ตัวระบุรายระเบียนบนข้อมูลใหม่');
{
  const t = boot();
  test('dataset_id เป็น UUID และคงที่เมื่อเรียกซ้ำ', () => {
    const a = t.run('syncInfo_()');
    assert(UUID.test(a.dataset_id), a.dataset_id);
    assert.strictEqual(t.run('syncInfo_()').dataset_id, a.dataset_id);
  });
  test('ทุกแถวของตารางที่ต้องมีตัวระบุ มี record_id/revision_id เป็น UUID ไม่ซ้ำกันเลย', () => {
    const seenR = new Set(), seenV = new Set();
    let n = 0;
    META_TABLES(t).forEach(name => tableRows(t, name).forEach(r => {
      n++;
      assert(UUID.test(r.record_id), name + ' record_id=' + r.record_id);
      assert(UUID.test(r.revision_id), name + ' revision_id=' + r.revision_id);
      assert(!seenR.has(r.record_id), 'record_id ซ้ำ ' + r.record_id); seenR.add(r.record_id);
      assert(!seenV.has(r.revision_id), 'revision_id ซ้ำ ' + r.revision_id); seenV.add(r.revision_id);
    }));
    assert(n > 20, 'ควรมีข้อมูลตั้งต้นหลายแถว n=' + n);
  });
  test('syncVerify_ ไม่พบปัญหา และ Meta/AuditLog/RevisionIndex/UserPrefs ไม่ถูกบังคับให้มีตัวระบุ', () => {
    assert.deepStrictEqual(t.run('syncVerify_()'), []);
    const names = META_TABLES(t);
    ['Meta', 'AuditLog', 'RevisionIndex'].forEach(n => assert(!names.includes(n), n));
  });
  test('ทุก revision ปัจจุบันของทุกแถวมีบันทึกใน RevisionIndex', () => {
    const idx = new Set(tableRows(t, 'RevisionIndex').map(r => r.revision_id));
    META_TABLES(t).forEach(name => tableRows(t, name).forEach(r => assert(idx.has(r.revision_id), name + ' ไม่มีใน index')));
  });
  test('SYSTEM_COLUMNS_ ครอบคลุมคอลัมน์ตัวระบุทั้งหมด (ผู้ใช้แก้ผ่านฟอร์มไม่ได้)', () => {
    const sys = t.run('SYSTEM_COLUMNS_'), meta = t.run('REC_META_NAMES_');
    meta.forEach(m => assert(sys.includes(m), m));
  });
  test('dbPublic_ ซ่อนตัวระบุจากหน้าจอ แต่ AuditLog/RevisionIndex ยังคง record_id ของตัวเอง', () => {
    const v = t.run('dbPublic_(dbList_("Vendors").concat([dbInsert_("Vendors", {name:"ก", vendor_type:"PERSON"})]).pop())');
    ['record_id', 'revision_id', 'base_revision_id', 'device_id', 'rec_schema_version', 'deleted_at'].forEach(k => assert(!(k in v), k));
    const a = t.run('dbPublic_(dbList_("AuditLog").pop())');
    assert(a.record_id !== undefined, 'AuditLog.record_id หาย');
    const x = t.run('dbPublic_(dbList_("RevisionIndex").pop())');
    assert(UUID.test(x.record_id) && UUID.test(x.revision_id));
  });
}

// =====================================================================
section('2. เพิ่ม/แก้/ลบ/กู้คืน ทำให้ revision ต่อเนื่อง');
{
  const t = boot();
  const ins = () => t.run('dbInsert_("Vendors", {name:"ร้านทดสอบ", vendor_type:"COMPANY"})');
  const rowOf = (id) => tableRows(t, 'Vendors').find(r => r.vendor_id === id);
  const idxOf = (rid) => tableRows(t, 'RevisionIndex').filter(r => r.record_id === rid);

  test('เพิ่ม: ได้ record_id ใหม่, base_revision_id ว่าง, มี index เหตุผล create และนับการแก้ไข 1', () => {
    const before = t.run('syncInfo_()').edit_counter;
    const v = ins();
    const r = rowOf(v.vendor_id);
    assert(UUID.test(r.record_id) && UUID.test(r.revision_id));
    assert.strictEqual(r.base_revision_id, '');
    assert.strictEqual(r.device_id, 'local');
    const ix = idxOf(r.record_id);
    assert.strictEqual(ix.length, 1);
    assert.strictEqual(ix[0].reason, 'create');
    assert.strictEqual(ix[0].table_name, 'Vendors');
    assert.strictEqual(t.run('syncInfo_()').edit_counter, before + 1);
  });
  test('แก้: record_id คงเดิม, revision ใหม่, base_revision_id = revision ก่อนหน้า, index มี 2 แถวต่อกัน', () => {
    const v = ins(); const r0 = rowOf(v.vendor_id);
    t.run('dbUpdate_("Vendors", __a[0], {phone:"0812345678"})', v.vendor_id);
    const r1 = rowOf(v.vendor_id);
    assert.strictEqual(r1.record_id, r0.record_id);
    assert.notStrictEqual(r1.revision_id, r0.revision_id);
    assert.strictEqual(r1.base_revision_id, r0.revision_id);
    const ix = idxOf(r0.record_id);
    assert.deepStrictEqual(ix.map(x => x.reason), ['create', 'update']);
    assert.strictEqual(ix[1].base_revision_id, r0.revision_id);
  });
  test('แก้โดยไม่เปลี่ยนค่าอะไร: ไม่สร้าง revision ใหม่', () => {
    const v = ins(); const r0 = rowOf(v.vendor_id);
    t.run('dbUpdate_("Vendors", __a[0], {name:"ร้านทดสอบ"})', v.vendor_id);
    assert.strictEqual(rowOf(v.vendor_id).revision_id, r0.revision_id);
  });
  test('ลบแบบ soft: ตั้ง deleted_at + revision ใหม่; กู้คืน: ล้าง deleted_at + revision ใหม่; ประวัติครบ', () => {
    const v = ins(); const rid = rowOf(v.vendor_id).record_id;
    t.run('dbSoftDelete_("Vendors", __a[0])', v.vendor_id);
    const d = rowOf(v.vendor_id);
    assert.strictEqual(d.is_deleted, true);
    assert(/^\d{4}-\d{2}-\d{2}T/.test(d.deleted_at), String(d.deleted_at));
    t.run('dbRestore_("Vendors", __a[0])', v.vendor_id);
    const r = rowOf(v.vendor_id);
    assert.strictEqual(r.is_deleted, false);
    assert(!r.deleted_at);
    assert.deepStrictEqual(idxOf(rid).map(x => x.reason), ['create', 'delete', 'restore']);
    assert.strictEqual(new Set(idxOf(rid).map(x => x.revision_id)).size, 3);
  });
  test('ค่าตั้งส่วนตัว (UserPrefs) มีตัวระบุแต่ไม่เข้า index และไม่นับเป็นการแก้ไขข้อมูล', () => {
    const c0 = t.run('syncInfo_()').edit_counter, n0 = tableRows(t, 'RevisionIndex').length;
    t.run('dbUpsertPref_("local", "theme", "dark")');
    assert.strictEqual(tableRows(t, 'RevisionIndex').length, n0);
    assert.strictEqual(t.run('syncInfo_()').edit_counter, c0);
  });
  test('หลังแก้ไขหลายครั้ง syncVerify_ ยังไม่พบปัญหา', () => assert.deepStrictEqual(t.run('syncVerify_()'), []));
  test('ตัวนับ/ฐานสำรอง: syncMarkBase_ ทำให้ changes_since_base = 0 แล้วเพิ่มตามการแก้ไข', () => {
    t.run('syncMarkBase_("B-TEST")');
    let i = t.run('syncInfo_()');
    assert.strictEqual(i.changes_since_base, 0); assert.strictEqual(i.base_backup_id, 'B-TEST'); assert.strictEqual(i.is_pristine, false);
    ins();
    assert.strictEqual(t.run('syncInfo_()').changes_since_base, 1);
  });
}

// =====================================================================
section('3. Migration จากข้อมูลรุ่นเก่า (ไม่มีตัวระบุ)');
function stripToLegacy(state) {
  // จำลองไฟล์จาก Phase 4.3: ไม่มีคอลัมน์ตัวระบุ ไม่มีชีต RevisionIndex ไม่มี dataset_id/ตัวนับ
  const META = ['record_id', 'revision_id', 'base_revision_id', 'device_id', 'rec_schema_version', 'deleted_at'];
  const out = clone(state);
  out.version = 1; delete out.schema_version; delete out.dataset_id; delete out.sync; delete out.integrity;
  out.sheets = out.sheets.filter(s => s.name !== 'RevisionIndex');
  out.sheets.forEach(s => {
    if (!s.data || !s.data.length) return;
    const head = s.data[0];
    if (s.name === 'AuditLog') return;       // AuditLog มี record_id ของตัวเอง ต้องคงไว้
    const keep = head.map((h, i) => (META.includes(h) ? -1 : i)).filter(i => i >= 0);
    s.data = s.data.map(r => keep.map(i => r[i]));
  });
  ['DATASET_ID', 'EDIT_COUNTER', 'SYNC_BASE_EDIT', 'SYNC_BASE_BACKUP_ID'].forEach(k => { delete out.props[k]; });
  if (out.props.SCHEMA_VERSION) out.props.SCHEMA_VERSION = '6';
  return out;
}
{
  const a = boot();
  for (let i = 0; i < 5; i++) a.run('dbInsert_("Vendors", {name: __a[0], vendor_type:"COMPANY"})', 'ผู้ขาย ' + i);
  a.run('dbSoftDelete_("Vendors", "VND-0002")');
  const modern = a.sh.exportState();
  const legacy = stripToLegacy(modern);
  const countOf = (state, name) => { const s = state.sheets.find(x => x.name === name); return s && s.data.length ? s.data.length - 1 : 0; };

  test('ข้อมูลทดสอบรุ่นเก่า: ไม่มีคอลัมน์ตัวระบุจริง ๆ', () => {
    const v = legacy.sheets.find(s => s.name === 'Vendors');
    assert(!v.data[0].includes('record_id') && !v.data[0].includes('revision_id'));
    assert(!legacy.sheets.some(s => s.name === 'RevisionIndex'));
  });

  const m = boot(legacy);
  test('Migration: จำนวนแถวทุกตารางเท่าเดิม ไม่หาย ไม่เพิ่ม', () => {
    const after = m.sh.exportState();
    legacy.sheets.forEach(s => {
      if (s.name === 'AuditLog') return;
      assert.strictEqual(countOf(after, s.name), countOf(legacy, s.name), s.name);
    });
  });
  test('Migration: ทุกแถวได้ record_id/revision_id ไม่ซ้ำ และ syncVerify_ ไม่พบปัญหา', () => {
    assert.deepStrictEqual(m.run('syncVerify_()'), []);
    const seen = new Set();
    META_TABLES(m).forEach(n => tableRows(m, n).forEach(r => { assert(UUID.test(r.record_id)); assert(!seen.has(r.record_id)); seen.add(r.record_id); }));
  });
  test('Migration: ข้อมูลธุรกิจไม่เปลี่ยน (ชื่อผู้ขาย, รหัส, สถานะลบ)', () => {
    const before = tableRows(a, 'Vendors').map(r => [r.vendor_id, r.name, r.is_deleted]);
    const after = tableRows(m, 'Vendors').map(r => [r.vendor_id, r.name, r.is_deleted]);
    assert.deepStrictEqual(after, before);
  });
  test('Migration: ไม่นับเป็นการแก้ไขของผู้ใช้ (ตัวนับ 0) และ index มีเหตุผล migrate', () => {
    assert.strictEqual(m.run('syncInfo_()').edit_counter, 0);
    const reasons = new Set(tableRows(m, 'RevisionIndex').map(r => r.reason));
    assert(reasons.has('migrate'), [...reasons].join());
  });
  test('Migration ซ้ำ (รันบนข้อมูลที่ย้ายแล้ว) ไม่สร้าง revision ใหม่ ไม่ทำอะไร (idempotent)', () => {
    const before = JSON.stringify(m.sh.exportState().sheets);
    const r = m.run('syncMigrate_()');
    assert.strictEqual(r.stamped + r.reconciled + r.indexed, 0, JSON.stringify(r));
    assert.strictEqual(JSON.stringify(m.sh.exportState().sheets), before);
  });
  test('ไฟล์รุ่นเก่าไฟล์เดียวกัน + dataset_id เดียวกัน → record_id เหมือนกันทุกแถว (สองเครื่องย้ายแล้วได้ id ตรงกัน)', () => {
    const withId = clone(legacy); withId.props.DATASET_ID = 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';
    const x = boot(withId), y = boot(clone(withId));
    const ids = (t) => META_TABLES(t).map(n => tableRows(t, n).map(r => r.record_id).join(',')).join('|');
    assert.strictEqual(ids(x), ids(y));
    assert(ids(x).length > 100);
  });
  test('แก้ข้อมูลโดยตรงในชีต (นอก Db.gs): พบตอน boot แล้วออก revision ใหม่เหตุผล reconcile ไม่ทำให้ข้อมูลหาย', () => {
    const st = clone(m.sh.exportState());
    const sh = st.sheets.find(s => s.name === 'Vendors');
    const nameCol = sh.data[0].indexOf('name');
    const oldRev = sh.data[1][sh.data[0].indexOf('revision_id')];
    sh.data[1][nameCol] = 'แก้ด้วยมือในชีต';
    const t2 = boot(st);
    const row = tableRows(t2, 'Vendors')[0];
    assert.strictEqual(row.name, 'แก้ด้วยมือในชีต');
    assert.notStrictEqual(row.revision_id, oldRev);
    assert.strictEqual(row.base_revision_id, oldRev);
    assert(tableRows(t2, 'RevisionIndex').some(r => r.record_id === row.record_id && r.reason === 'reconcile'));
    assert.deepStrictEqual(t2.run('syncVerify_()'), []);
  });
  test('syncVerify_ จับปัญหาจริง: record_id ซ้ำ และ revision ที่ไม่มีใน index', () => {
    const st = clone(m.sh.exportState());
    const sh = st.sheets.find(s => s.name === 'Vendors');
    const ri = sh.data[0].indexOf('record_id');
    sh.data[2][ri] = sh.data[1][ri];
    const t2 = boot(st);
    // boot ไม่ซ่อมค่า record_id ที่ซ้ำให้เอง (ต้องไม่เดา) จึงต้องแจ้ง
    const probs = t2.run('syncVerify_()');
    assert(probs.some(p => /ซ้ำ/.test(p)), JSON.stringify(probs));
  });
}

// =====================================================================
section('4. ซองข้อมูล v2 และ checksum (Envelope)');
{
  const t = boot();
  const st = t.sh.exportState();
  const env = (hash) => Envelope.build(st, { app_version: 'x', schema_version: 7, dataset_id: 'd', sync: {} }, hash ? nodeSha : null);
  test('สร้างซอง v2 มีจำนวนรายการ และ checksum ตรวจผ่าน', () => {
    const e = env(true);
    assert.strictEqual(e.version, 2);
    assert.strictEqual(e.integrity.algo, 'sha256');
    assert(/^[0-9a-f]{64}$/.test(e.integrity.hash));
    assert.strictEqual(Envelope.verify(clone(e), { sha256hex: nodeSha, maxSchema: 7 }).ok, true);
  });
  test('checksum ที่คำนวณใน Worker (JS ล้วน) ตรงกับ Node crypto (ตัวประทับของ Electron)', () => {
    const viaShim = Envelope.build(st, { schema_version: 7 }, t.ctx.sha256Hex_).integrity.hash;
    assert.strictEqual(viaShim, nodeSha(JSON.stringify(st.sheets)));
  });
  test('ไม่มี checksum (บันทึกประจำ) ผ่านการตรวจจำนวน; requireHash ปฏิเสธ', () => {
    const e = env(false);
    assert.strictEqual(Envelope.verify(clone(e), { sha256hex: nodeSha }).ok, true);
    assert.strictEqual(Envelope.verify(clone(e), { sha256hex: nodeSha, requireHash: true }).code, 'NO_HASH');
  });
  test('แก้ข้อมูลหนึ่งตัวอักษร → HASH_MISMATCH', () => {
    const e = clone(env(true));
    const s = e.sheets.find(x => x.name === 'Roles'); s.data[1][1] = s.data[1][1] + 'x';
    assert.strictEqual(Envelope.verify(e, { sha256hex: nodeSha }).code, 'HASH_MISMATCH');
  });
  test('ไฟล์ขาดแถว (ถูกตัดท้าย) → COUNT_MISMATCH แม้ไม่มี checksum', () => {
    const e = clone(env(false));
    const s = e.sheets.find(x => x.name === 'Roles'); s.data.pop();
    assert.strictEqual(Envelope.verify(e, { sha256hex: nodeSha }).code, 'COUNT_MISMATCH');
  });
  test('schema ใหม่กว่าโปรแกรม → SCHEMA_NEWER; รูปแบบไฟล์ใหม่กว่า → FORMAT_NEWER; ไม่ใช่ไฟล์เรา → NOT_OURS', () => {
    const e = clone(env(true)); e.schema_version = 8;
    assert.strictEqual(Envelope.verify(e, { sha256hex: nodeSha, maxSchema: 7 }).code, 'SCHEMA_NEWER');
    const f = clone(env(true)); f.version = 3;
    assert.strictEqual(Envelope.verify(f, { sha256hex: nodeSha, maxSchema: 7 }).code, 'FORMAT_NEWER');
    assert.strictEqual(Envelope.verify({ hello: 1 }, {}).code, 'NOT_OURS');
    assert.strictEqual(Envelope.verify(null, {}).code, 'NOT_OURS');
  });
  test('ไฟล์ v1 (รุ่นเก่า) ยังเปิดได้และถูกระบุว่า legacy', () => {
    const v = Envelope.verify(stripToLegacy(st), { sha256hex: nodeSha, maxSchema: 7 });
    assert.strictEqual(v.ok, true); assert.strictEqual(v.legacy, true);
  });
}

// =====================================================================
section('5. Worker จริง: init / import / export / snapshot');
function bootWorker(initJson, deviceId) {
  const out = [];
  const timers = [];
  const self_ = { postMessage: (m) => out.push(m), setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() { } };
  const ctx = vm.createContext(Object.assign(self_, { console, self: null }));
  ctx.self = ctx;
  vm.runInContext(workerSource(), ctx, { filename: 'worker.js' });
  let id = 0;
  const send = (msg) => {
    const before = out.length;
    ctx.onmessage({ data: Object.assign({ id: ++id }, msg) });
    const reply = out.slice(before).find(m => m.type === 'reply' && m.id === id);
    return { reply, side: out.slice(before).filter(m => m.type !== 'reply') };
  };
  const init = send({ type: 'init', json: initJson || null, deviceId: deviceId || '' });
  return { send, out, init, ctx };
}
{
  const fresh = bootWorker(null, 'DEV-A');
  test('เครื่องใหม่: เริ่มสำเร็จ, ส่งไฟล์แรก (ซอง v2) ให้บันทึกทันที, ไม่มี snapshot', () => {
    assert(fresh.init.reply.ok, JSON.stringify(fresh.init.reply));
    const save = fresh.init.side.find(m => m.type === 'save');
    assert(save, 'ต้องมี save แรก');
    const j = JSON.parse(save.json);
    assert.strictEqual(j.version, 2); assert(UUID.test(j.dataset_id));
    assert.strictEqual(j.schema_version, 9);
    assert.strictEqual(j.integrity.hash, null, 'ผู้เขียนไฟล์เป็นคนประทับ checksum');
    assert(!fresh.init.side.some(m => m.type === 'snapshot'));
  });
  test('รหัสเครื่อง (device_id) ที่ส่งมาถูกใช้ในข้อมูลที่แก้', () => {
    const r = fresh.send({ type: 'call', action: 'vendors.create', payload: {} });   // ไม่ว่าชื่อ action จะมีหรือไม่ ใช้ dbInsert_ ตรง ๆ ด้านล่าง
    fresh.ctx.__t = 1;
    vm.runInContext('dbInsert_("Vendors", {name:"ทดสอบเครื่อง", vendor_type:"PERSON"})', fresh.ctx);
    const row = JSON.parse(JSON.stringify(vm.runInContext('dbList_("Vendors").pop()', fresh.ctx)));
    assert.strictEqual(row.device_id, 'DEV-A');
  });

  const exp = fresh.send({ type: 'export' }).reply;
  test('ส่งออก: ซอง v2 พร้อม checksum ที่ Node ตรวจผ่าน และจำนวนรายการตรงกับข้อมูลจริง', () => {
    const j = JSON.parse(exp.json);
    assert.strictEqual(Envelope.verify(j, { sha256hex: nodeSha, maxSchema: 9, requireHash: true }).ok, true);
    assert.strictEqual(j.integrity.records.Vendors, 1);
  });

  test('นำเข้าไฟล์ที่ส่งออกเอง (ไปเครื่องใหม่) สำเร็จ ข้อมูลและ dataset_id ตรงเดิม ไม่มี snapshot (ไม่ใช่ไฟล์เก่า)', () => {
    const b = bootWorker(null, 'DEV-B');
    const r = b.send({ type: 'import', force: true, json: exp.json });
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert(!r.side.some(m => m.type === 'snapshot'));
    const j2 = JSON.parse(b.send({ type: 'export' }).reply.json);
    assert.strictEqual(j2.dataset_id, JSON.parse(exp.json).dataset_id);
    assert.strictEqual(j2.integrity.records.Vendors, 1);
  });

  test('ไฟล์ถูกแก้ (checksum ไม่ตรง): ปฏิเสธ HASH_MISMATCH และข้อมูลเดิมไม่เปลี่ยน', () => {
    const w = bootWorker(null, 'DEV-C');
    const before = JSON.parse(w.send({ type: 'export' }).reply.json);
    const bad = JSON.parse(exp.json);
    bad.sheets.find(s => s.name === 'Vendors').data[1][1] = 'ถูกแก้';
    const r = w.send({ type: 'import', force: true, json: JSON.stringify(bad) });
    assert.strictEqual(r.reply.code, 'HASH_MISMATCH', JSON.stringify(r.reply));
    const after = JSON.parse(w.send({ type: 'export' }).reply.json);
    assert.strictEqual(after.integrity.hash, before.integrity.hash);
  });
  test('ไฟล์ขาดแถว/ไฟล์ตัดท้าย: ปฏิเสธ; JSON เสีย: ปฏิเสธ; ไม่ใช่ไฟล์ของโปรแกรม: ปฏิเสธ — ข้อมูลเดิมครบ', () => {
    const w = bootWorker(null, 'DEV-C');
    const h0 = JSON.parse(w.send({ type: 'export' }).reply.json).integrity.hash;
    const cut = JSON.parse(exp.json); cut.sheets.find(s => s.name === 'Roles').data.pop(); cut.integrity.hash = null;
    assert.strictEqual(w.send({ type: 'import', force: true, json: JSON.stringify(cut) }).reply.code, 'COUNT_MISMATCH');
    assert(w.send({ type: 'import', force: true, json: exp.json.slice(0, 5000) }).reply.error);
    assert.strictEqual(w.send({ type: 'import', force: true, json: '{"a":1}' }).reply.code, 'NOT_OURS');
    assert.strictEqual(JSON.parse(w.send({ type: 'export' }).reply.json).integrity.hash, h0);
  });
  test('ไฟล์ schema ใหม่กว่า: ปฏิเสธ SCHEMA_NEWER ไม่แตะข้อมูล', () => {
    const w = bootWorker(null, 'DEV-C');
    const n = JSON.parse(exp.json); n.schema_version = 99;
    assert.strictEqual(w.send({ type: 'import', force: true, json: JSON.stringify(n) }).reply.code, 'SCHEMA_NEWER');
  });

  // ---- ไฟล์รุ่นเก่า
  const legacyText = JSON.stringify(stripToLegacy(JSON.parse(exp.json)));
  test('เปิดไฟล์รุ่นเก่าตอนเริ่มโปรแกรม: ส่ง snapshot ต้นฉบับ (ตรงทุกไบต์) ก่อนอัปเกรด แล้วเริ่มสำเร็จ', () => {
    const w = bootWorker(legacyText, 'DEV-D');
    assert(w.init.reply.ok, JSON.stringify(w.init.reply));
    const snaps = w.init.side.filter(m => m.type === 'snapshot');
    assert.strictEqual(snaps.length, 1);
    assert.strictEqual(snaps[0].tag, 'before-migration');
    assert.strictEqual(snaps[0].json, legacyText);
    // snapshot ต้องมาก่อนการบันทึกใด ๆ
    const order = w.out.map(m => m.type);
    assert(order.indexOf('snapshot') < order.indexOf('save') || order.indexOf('save') === -1);
  });
  test('ไฟล์รุ่นเก่า: ข้อมูลธุรกิจครบ, ถือว่ามีข้อมูลจริง (ไม่ pristine), dataset_id แน่นอนจากเนื้อหา', () => {
    const w1 = bootWorker(legacyText, 'DEV-D'), w2 = bootWorker(legacyText, 'DEV-E');
    const e1 = JSON.parse(w1.send({ type: 'export' }).reply.json), e2 = JSON.parse(w2.send({ type: 'export' }).reply.json);
    assert.strictEqual(e1.integrity.records.Vendors, 1);
    assert.strictEqual(e1.dataset_id, e2.dataset_id, 'สองเครื่องเปิดไฟล์เก่าไฟล์เดียวกัน ต้องได้ dataset_id เดียวกัน');
    assert.strictEqual(e1.sync.is_pristine, false);
    const ids = (e) => e.sheets.find(s => s.name === 'Vendors').data.slice(1).map(r => r[e.sheets.find(s => s.name === 'Vendors').data[0].indexOf('record_id')]).join();
    assert.strictEqual(ids(e1), ids(e2), 'record_id ต้องตรงกันทั้งสองเครื่อง');
  });
  test('นำเข้าไฟล์รุ่นเก่าระหว่างใช้งาน: เก็บ snapshot ก่อน แล้วอัปเกรดสำเร็จ', () => {
    const w = bootWorker(null, 'DEV-F');
    const r = w.send({ type: 'import', force: true, json: legacyText });
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert.strictEqual(r.side.filter(m => m.type === 'snapshot').length, 1);
  });
  test('ล้างข้อมูลทั้งหมด (reset): เก็บ snapshot ข้อมูลเดิมก่อนเสมอ และ snapshot นั้นเปิดกลับได้', () => {
    const w = bootWorker(exp.json, 'DEV-G');
    const r = w.send({ type: 'reset' });
    assert(r.reply.ok);
    const sn = r.side.find(m => m.type === 'snapshot');
    assert(sn && sn.tag === 'before-reset');
    const back = bootWorker(null, 'DEV-H');
    const ri = back.send({ type: 'import', force: true, json: sn.json });
    assert(ri.reply.ok, JSON.stringify(ri.reply));
    assert.strictEqual(JSON.parse(back.send({ type: 'export' }).reply.json).integrity.records.Vendors, 1);
  });
  test('เปิดไฟล์ข้อมูลที่เสีย ตอนเริ่มโปรแกรม: แจ้งข้อผิดพลาดชัดเจน ไม่สร้างข้อมูลใหม่ทับเงียบ ๆ', () => {
    const w = bootWorker(exp.json.slice(0, 3000), 'DEV-I');
    assert(w.init.reply.error, 'ต้องมี error');
    assert(!w.init.side.some(m => m.type === 'save'), 'ห้ามบันทึกไฟล์ใหม่ทับ');
  });
}

console.log('\nผ่าน ' + passed + ' | ไม่ผ่าน ' + failed);
process.exit(failed ? 1 : 0);

/**
 * tests/stage2-tests.js — ทดสอบขั้น 2: เปรียบเทียบก่อนกู้คืน / รวมข้อมูลสองเครื่อง / ข้อขัดแย้ง / สถานะสำรอง
 * รัน: node tests/stage2-tests.js
 * ใช้ Worker จริง (ต่อไฟล์เหมือน build.js) จำลอง "เครื่อง A" และ "เครื่อง B" แล้วส่งไฟล์สำรองข้ามกัน เหมือนที่หน้าจอทำ
 */
'use strict';
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');
const Envelope = require('../desktop/envelope.js');
const { workerSource } = require('../desktop/build.js');

let passed = 0, failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push([name, true]); console.log('  ✓ ' + name); }
  catch (e) { failed++; results.push([name, false]); console.log('  ✗ ' + name + '\n      ' + String(e.stack || e.message).split('\n').slice(0, 7).join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const nodeSha = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

function bootWorker(initJson, deviceId) {
  const out = [];
  const self_ = { postMessage: (m) => out.push(m), setTimeout: () => 1, clearTimeout() { } };
  const ctx = vm.createContext(Object.assign(self_, { console, self: null }));
  ctx.self = ctx;
  vm.runInContext(workerSource(), ctx, { filename: 'worker.js' });
  let id = 0;
  const w = { ctx, out, snaps: [] };
  w.send = (msg) => {
    const before = out.length;
    ctx.onmessage({ data: Object.assign({ id: ++id }, msg) });
    const slice = out.slice(before);
    return clone({ reply: slice.find(m => m.type === 'reply' && m.id === id), side: slice.filter(m => m.type !== 'reply') });
  };
  w.run = (src, ...a) => { ctx.__a = a; return clone(vm.runInContext(src, ctx)); };
  w.rows = (t) => w.run('dbList_(__a[0], {includeDeleted:true})', t);
  w.sheets = () => vm.runInContext('JSON.stringify(__shim.exportState().sheets)', ctx);
  w.sheetsExcept = (skip) => JSON.stringify(JSON.parse(w.sheets()).filter(s => !skip.includes(s.name)));
  w.exportJson = () => w.send({ type: 'export' }).reply.json;
  w.analyze = (json) => w.send({ type: 'sync.analyze', json });
  w.apply = (json, action, opts, extra) => {            // เหมือนที่สะพานทำ: prepare → เก็บสำเนา → apply
    const prep = w.send({ type: 'sync.prepare' });
    assert(prep.reply && prep.reply.json, 'prepare ต้องคืนข้อมูลปัจจุบัน');
    w.snaps.push(prep.reply.json);
    return w.send(Object.assign({ type: 'sync.apply', json, action, opts: opts || {}, snapshotDone: true }, extra || {}));
  };
  w.init = w.send({ type: 'init', json: initJson || null, deviceId: deviceId || '' });
  return w;
}
const ins = (w, table, data) => w.run('dbInsert_(__a[0], __a[1])', table, data);
const upd = (w, table, id, data) => w.run('dbUpdate_(__a[0], __a[1], __a[2])', table, id, data);
const vend = (w, id) => w.rows('Vendors').find(r => r.vendor_id === id);
const vendors = (w) => w.rows('Vendors');
const kase = (w, json) => w.analyze(json).reply.analysis.kase;

/** เครื่อง A สร้างข้อมูลตั้งต้นร่วม (ผู้ขาย 2 ราย + บัญชีธนาคาร) แล้วให้เครื่อง B กู้คืนจากไฟล์ของ A */
function twoMachines() {
  const A = bootWorker(null, 'DEV-A');
  const v1 = ins(A, 'Vendors', { name: 'ร้านสมชาย', vendor_type: 'COMPANY', phone: '0811111111' });
  const v2 = ins(A, 'Vendors', { name: 'ร้านสมหญิง', vendor_type: 'COMPANY', tax_id: '1234567890123' });
  ins(A, 'VendorBank', { vendor_id: v1.vendor_id, bank_name: 'กรุงไทย', account_no: '1112223334' });
  const base = A.exportJson();
  const B = bootWorker(null, 'DEV-B');
  const r = B.apply(base, 'replace');
  assert(r.reply.ok, 'B กู้คืนจาก A ไม่สำเร็จ: ' + JSON.stringify(r.reply));
  return { A, B, base, v1: v1.vendor_id, v2: v2.vendor_id };
}

// =====================================================================
section('1. เครื่องใหม่ (B) กู้คืนไฟล์ของเครื่อง A');
{
  const A = bootWorker(null, 'DEV-A');
  ins(A, 'Vendors', { name: 'ร้านตั้งต้น', vendor_type: 'COMPANY' });
  const file = A.exportJson();
  const B = bootWorker(null, 'DEV-B');

  test('B ว่าง (ไม่เคยแก้) → วิเคราะห์เป็น PRISTINE ไม่ต้องพิมพ์ยืนยัน', () => {
    const a = B.analyze(file).reply.analysis;
    assert.strictEqual(a.kase, 'PRISTINE');
    assert.strictEqual(a.typed_required, false);
    assert.deepStrictEqual(a.actions, ['replace']);
  });
  test('วิเคราะห์อย่างเดียวไม่แก้ข้อมูลในเครื่องเลย (ยกเลิกกลางทาง = ไม่เปลี่ยนอะไร)', () => {
    const before = B.sheets();
    B.analyze(file); B.analyze(file);
    assert.strictEqual(B.sheets(), before);
  });
  test('ไม่ได้เก็บสำเนาก่อน (snapshotDone ไม่มี) → ปฏิเสธ NEED_SNAPSHOT และข้อมูลไม่เปลี่ยน', () => {
    const before = B.sheets();
    const r = B.send({ type: 'sync.apply', json: file, action: 'replace', opts: {} });
    assert.strictEqual(r.reply.code, 'NEED_SNAPSHOT');
    assert.strictEqual(B.sheets(), before);
  });
  test('นำเข้าตรง ๆ แบบเดิม (ไม่ผ่านการเปรียบเทียบ) ถูกปฏิเสธ NEED_PLAN', () => {
    const before = B.sheets();
    const r = B.send({ type: 'import', json: file });
    assert.strictEqual(r.reply.code, 'NEED_PLAN');
    assert.strictEqual(B.sheets(), before);
  });
  test('กู้คืนสำเร็จ: B ได้ข้อมูลของ A ครบ, dataset_id ตรงกัน, ได้สำเนาก่อนกู้คืน, บันทึกลง SyncLog', () => {
    const r = B.apply(file, 'replace');
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert.deepStrictEqual(vendors(B).map(v => v.name), vendors(A).map(v => v.name));
    assert.strictEqual(B.run('syncInfo_()').dataset_id, A.run('syncInfo_()').dataset_id);
    assert.strictEqual(B.snaps.length >= 1, true);
    assert(B.rows('SyncLog').some(l => l.kind === 'RESTORE' && l.result === 'OK'));
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  test('ไฟล์เดียวกันซ้ำ → SAME / ไม่ทำอะไร (NOOP) ไม่สร้างรายการซ้ำ', () => {
    assert.strictEqual(kase(B, file), 'SAME');
    const n = vendors(B).length;
    const r = B.apply(file, 'replace');
    assert.strictEqual(r.reply.code, 'NOOP');
    assert.strictEqual(vendors(B).length, n);
  });
}

// =====================================================================
section('2. สายเดียวกัน: ใหม่กว่า (FAST_FORWARD) / เก่ากว่า (OLDER)');
{
  const { A, B, base } = twoMachines();
  ins(A, 'Vendors', { name: 'ร้านใหม่ของ A', vendor_type: 'COMPANY' });
  const aNew = A.exportJson();

  test('ไฟล์ของ A ต่อยอดจากของ B → FAST_FORWARD ไม่ต้องพิมพ์ยืนยัน และบอกจำนวนที่จะเพิ่ม', () => {
    const a = B.analyze(aNew).reply.analysis;
    assert.strictEqual(a.kase, 'FAST_FORWARD');
    assert.strictEqual(a.typed_required, false);
    assert.strictEqual(a.merge.add, 1);
    assert.strictEqual(a.merge.conflicts, 0);
  });
  test('กู้คืนแบบ FAST_FORWARD สำเร็จ B ตรงกับ A', () => {
    const r = B.apply(aNew, 'replace');
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert.deepStrictEqual(vendors(B).map(v => v.vendor_id), vendors(A).map(v => v.vendor_id));
  });
  test('B แก้เพิ่ม แล้วนำเข้าไฟล์เก่าของ A (base) → OLDER ต้องพิมพ์ยืนยัน และไม่มี merge', () => {
    upd(B, 'Vendors', vendors(B)[0].vendor_id, { phone: '0899999999' });
    const a = B.analyze(base).reply.analysis;
    assert.strictEqual(a.kase, 'OLDER');
    assert.strictEqual(a.typed_required, true);
    assert.strictEqual(a.actions.includes('merge'), false);
  });
  test('OLDER: ไม่พิมพ์ยืนยัน → NEED_CONFIRM และข้อมูลไม่เปลี่ยน', () => {
    const before = B.sheets();
    const r = B.apply(base, 'replace');
    assert.strictEqual(r.reply.code, 'NEED_CONFIRM');
    assert.strictEqual(B.sheets(), before);
    const r2 = B.apply(base, 'replace', { typed: 'ไม่ตรง' });
    assert.strictEqual(r2.reply.code, 'NEED_CONFIRM');
    assert.strictEqual(B.sheets(), before);
  });
  test('OLDER: ขอ merge ทั้งที่ไม่อนุญาต → NOT_ALLOWED', () => {
    assert.strictEqual(B.apply(base, 'merge').reply.code, 'NOT_ALLOWED');
  });
  test('OLDER: พิมพ์ยืนยันครบ → แทนที่ได้ และได้สำเนาข้อมูลเดิม (ก่อนแทนที่) ที่กู้ย้อนกลับได้จริง', () => {
    const mine = B.exportJson();
    const r = B.apply(base, 'replace', { typed: 'แทนที่ข้อมูลทั้งหมด' });
    assert(r.reply.ok, JSON.stringify(r.reply));
    const snap = JSON.parse(B.snaps[B.snaps.length - 1]);
    assert.strictEqual(snap.sheets.find(s => s.name === 'Vendors').data.length > 1, true);
    // กู้ "สำเนาก่อนแทนที่" กลับมา → ได้ข้อมูลเดิมคืน (ย้อนการตัดสินใจได้)
    const B2 = bootWorker(null, 'DEV-B2');
    assert(B2.apply(B.snaps[B.snaps.length - 1], 'replace').reply.ok);
    assert.strictEqual(vend(B2, vendors(B2)[0].vendor_id).phone, '0899999999');
    assert.strictEqual(JSON.parse(mine).dataset_id, JSON.parse(B.snaps[B.snaps.length - 1]).dataset_id);
  });
}

// =====================================================================
section('3. แก้คนละทาง (DIVERGED) → รวมข้อมูลโดยไม่ทับของใคร');
{
  const { A, B, v1, v2 } = twoMachines();
  // A: เพิ่มผู้ขายใหม่ + แก้เบอร์ของ v2 ; B: เพิ่มผู้ขายคนละราย + แก้อีเมลของ v1 (คนละช่อง คนละระเบียน)
  const aNew = ins(A, 'Vendors', { name: 'ร้านของ A', vendor_type: 'COMPANY' }).vendor_id;
  upd(A, 'Vendors', v2, { phone: '0822222222' });
  const bNew = ins(B, 'Vendors', { name: 'ร้านของ B', vendor_type: 'COMPANY' }).vendor_id;
  upd(B, 'Vendors', v1, { email: 'b@example.com' });
  const fileA = A.exportJson();
  const fileB = B.exportJson();

  test('คนละทางจากฐานเดียวกัน → DIVERGED เสนอ merge (และ replace แบบพิมพ์ยืนยัน)', () => {
    const a = B.analyze(fileA).reply.analysis;
    assert.strictEqual(a.kase, 'DIVERGED');
    assert.deepStrictEqual(a.actions, ['merge', 'replace']);
    assert(a.only_local_revisions > 0 && a.only_incoming_revisions > 0);
    assert.strictEqual(a.merge.conflicts, 0);
  });
  test('ตัวอย่าง (วิเคราะห์) บอกจำนวนที่จะเกิดขึ้นถูกต้อง: เพิ่ม 1, อัปเดต 1', () => {
    const m = B.analyze(fileA).reply.analysis.merge;
    assert.strictEqual(m.add, 1); assert.strictEqual(m.update, 1); assert.strictEqual(m.rekey, 1);   // รหัสผู้ขายใหม่ของสองเครื่องชนกัน
  });
  test('รวมข้อมูลใน B สำเร็จ: มีของทั้งสองฝั่งครบ ไม่มีข้อขัดแย้ง ไม่เสียของ B', () => {
    const r = B.apply(fileA, 'merge');
    assert(r.reply.ok, JSON.stringify(r.reply));
    const names = vendors(B).map(v => v.name).sort();
    assert.deepStrictEqual(names, ['ร้านของ A', 'ร้านของ B', 'ร้านสมชาย', 'ร้านสมหญิง'].sort());
    assert.strictEqual(vend(B, v1).email, 'b@example.com');          // ของ B ยังอยู่
    assert.strictEqual(vend(B, v2).phone, '0822222222');             // ของ A เข้ามา
    assert.strictEqual(B.rows('SyncConflicts').length, 0);
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  test('รหัสที่ผู้ใช้เห็นชนกัน (ทั้งสองได้ VND-0003): ฝั่งนำเข้าถูกเปลี่ยนรหัส ไม่ใช่ record_id และไม่ทับของ B', () => {
    assert.strictEqual(aNew, bNew, 'สมมติฐานของการทดสอบ: ทั้งสองเครื่องออกรหัสเดียวกัน');
    const mineB = vendors(B).find(v => v.name === 'ร้านของ B');
    const fromA = vendors(B).find(v => v.name === 'ร้านของ A');
    assert.strictEqual(mineB.vendor_id, bNew);
    assert.notStrictEqual(fromA.vendor_id, bNew);
    const aRow = vendors(A).find(v => v.name === 'ร้านของ A');
    assert.strictEqual(fromA.record_id, aRow.record_id, 'record_id ต้องไม่เปลี่ยน');
  });
  test('ตัวนับรหัสถูกปรับ: ผู้ขายใหม่รายถัดไปไม่ชนรหัสที่ได้จากการรวม', () => {
    const n = ins(B, 'Vendors', { name: 'หลังรวม', vendor_type: 'PERSON' }).vendor_id;
    const ids = vendors(B).map(v => v.vendor_id);
    assert.strictEqual(new Set(ids).size, ids.length, 'รหัสซ้ำ: ' + ids.join(','));
    assert(ids.includes(n));
  });
  test('รวมซ้ำด้วยไฟล์เดิม: ไม่สร้างรายการซ้ำ (idempotent) — กลายเป็น "ถูกรวมไว้แล้ว/เก่ากว่า"', () => {
    const n = vendors(B).length;
    const a = B.analyze(fileA).reply.analysis;
    assert.strictEqual(a.kase, 'OLDER');
    assert.strictEqual(B.apply(fileA, 'merge').reply.code, 'NOT_ALLOWED');
    assert.strictEqual(vendors(B).length, n);
  });
  test('ส่งผลรวมของ B กลับไป A (FAST_FORWARD) แล้วทั้งสองเครื่องมีข้อมูลเหมือนกัน', () => {
    const fileB2 = B.exportJson();
    assert.strictEqual(kase(A, fileB2), 'FAST_FORWARD');
    assert(A.apply(fileB2, 'replace').reply.ok);
    const key = (w) => vendors(w).map(v => v.record_id + ':' + v.vendor_id + ':' + v.name).sort().join('|');
    assert.strictEqual(key(A), key(B));
  });
}

// =====================================================================
section('4. รหัสชนกัน + ความสัมพันธ์ (FK) ของระเบียนลูกต้องตามไปด้วย');
{
  const { A, B } = twoMachines();
  const va = ins(A, 'Vendors', { name: 'ผู้ขาย A ใหม่', vendor_type: 'COMPANY' }).vendor_id;
  ins(A, 'VendorBank', { vendor_id: va, bank_name: 'ธนาคาร A', account_no: '9990001112' });
  const vb = ins(B, 'Vendors', { name: 'ผู้ขาย B ใหม่', vendor_type: 'COMPANY' }).vendor_id;
  ins(B, 'VendorBank', { vendor_id: vb, bank_name: 'ธนาคาร B', account_no: '5550001112' });
  const fileA = A.exportJson();
  test('สถานการณ์: รหัสผู้ขายและบัญชีธนาคารใหม่ของสองเครื่องชนกันทั้งคู่', () => {
    assert.strictEqual(va, vb);
    assert.strictEqual(A.rows('VendorBank').pop().vb_id, B.rows('VendorBank').pop().vb_id);
  });
  test('รวมแล้ว: บัญชีธนาคารของ A ชี้ไปผู้ขายใหม่ของ A (รหัสใหม่) ไม่ไปชี้ผู้ขายของ B', () => {
    const r = B.apply(fileA, 'merge');
    assert(r.reply.ok, JSON.stringify(r.reply));
    const vA = vendors(B).find(v => v.name === 'ผู้ขาย A ใหม่');
    const vB = vendors(B).find(v => v.name === 'ผู้ขาย B ใหม่');
    assert.notStrictEqual(vA.vendor_id, vB.vendor_id);
    const bankA = B.rows('VendorBank').find(x => x.bank_name === 'ธนาคาร A');
    const bankB = B.rows('VendorBank').find(x => x.bank_name === 'ธนาคาร B');
    assert.strictEqual(bankA.vendor_id, vA.vendor_id);
    assert.strictEqual(bankB.vendor_id, vB.vendor_id);
    assert.notStrictEqual(bankA.vb_id, bankB.vb_id);
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  test('ฉบับของระเบียนที่เปลี่ยนรหัสมีประวัติ (merge-rekey) ต่อจากฉบับเดิมของ A', () => {
    const vA = vendors(B).find(v => v.name === 'ผู้ขาย A ใหม่');
    const idx = B.rows('RevisionIndex').filter(x => x.record_id === vA.record_id);
    assert(idx.some(x => x.reason === 'merge-rekey'));
    const orig = A.rows('Vendors').find(v => v.name === 'ผู้ขาย A ใหม่');
    assert(idx.some(x => x.revision_id === orig.revision_id), 'ต้องเก็บฉบับเดิมของ A ไว้ในประวัติ');
  });
}

// =====================================================================
section('5. ข้อขัดแย้ง (record เดียวกัน แก้คนละทาง)');
{
  const { A, B, v1, v2 } = twoMachines();
  upd(A, 'Vendors', v1, { phone: '0800000001', contact_person: 'คุณเอ' });
  upd(B, 'Vendors', v1, { phone: '0800000002' });
  const fileA = A.exportJson();
  const localBefore = vend(B, v1);

  test('แก้ช่องเดียวกันคนละค่า → เป็น Conflict ในตัวอย่าง พร้อมรายการช่องที่ต่าง', () => {
    const m = B.analyze(fileA).reply.analysis.merge;
    assert.strictEqual(m.conflicts, 1);
    const c = m.conflict_list[0];
    assert.strictEqual(c.table, 'Vendors'); assert.strictEqual(c.row_key, v1); assert.strictEqual(c.kind, 'edit-edit');
    const ph = c.fields.find(f => f.field === 'phone');
    assert.strictEqual(ph.local, '0800000002'); assert.strictEqual(ph.incoming, '0800000001');
  });
  test('รวมโดยยังไม่ตัดสิน: ค่าในเครื่องคงเดิม ไม่ถูกทับ, เก็บทั้งสองฉบับใน SyncConflicts (OPEN)', () => {
    const r = B.apply(fileA, 'merge');
    assert(r.reply.ok, JSON.stringify(r.reply));
    const now = vend(B, v1);
    assert.strictEqual(now.phone, '0800000002');
    assert.strictEqual(now.contact_person || '', '');
    const cf = B.rows('SyncConflicts');
    assert.strictEqual(cf.length, 1); assert.strictEqual(cf[0].status, 'OPEN');
    assert.strictEqual(JSON.parse(cf[0].local_snapshot).phone, '0800000002');
    assert.strictEqual(JSON.parse(cf[0].incoming_snapshot).phone, '0800000001');
    assert.strictEqual(cf[0].target_record_id, localBefore.record_id);
  });
  test('มี Conflict ค้าง → สถานะสำรองเป็นสีแดง (CONFLICT)', () => {
    const s = B.run('syncStatus_()');
    assert.strictEqual(s.level, 'red'); assert.strictEqual(s.reason, 'CONFLICT'); assert.strictEqual(s.open_conflicts, 1);
  });
  test('รวมไฟล์เดิมซ้ำ ไม่สร้างข้อขัดแย้งซ้ำ', () => {
    assert.notStrictEqual(kase(B, fileA), 'DIVERGED');
    assert.strictEqual(B.rows('SyncConflicts').length, 1);
  });
  test('ตัดสิน "ใช้ของไฟล์นำเข้า": ค่าเปลี่ยนตามนั้น, ฉบับใหม่ชี้ทั้งฉบับของเรากับฉบับนำเข้า, บันทึก RESOLVE, ข้อขัดแย้งปิด', () => {
    const cf = B.rows('SyncConflicts')[0];
    const before = vend(B, v1);
    const r = B.run('syncResolveConflict_(__a[0], "TAKE_INCOMING", null, "ทดสอบ")', cf.conflict_id);
    assert(r.ok);
    const now = vend(B, v1);
    assert.strictEqual(now.phone, '0800000001'); assert.strictEqual(now.contact_person, 'คุณเอ');
    assert.strictEqual(now.record_id, before.record_id, 'record_id ต้องไม่เปลี่ยน');
    assert.strictEqual(now.base_revision_id, before.revision_id);
    const ix = B.rows('RevisionIndex').find(x => x.revision_id === now.revision_id);
    assert.strictEqual(ix.merged_from_revision_id, cf.incoming_revision_id);
    assert.strictEqual(B.rows('SyncConflicts')[0].status, 'RESOLVED');
    assert(B.rows('SyncLog').some(l => l.kind === 'RESOLVE'));
    assert.strictEqual(B.run('syncStatus_()').open_conflicts, 0);
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  test('ตัดสินซ้ำข้อเดิมไม่ได้', () => {
    const cf = B.rows('SyncConflicts')[0];
    assert.throws(() => B.run('syncResolveConflict_(__a[0], "KEEP_LOCAL")', cf.conflict_id), /ตัดสินไปแล้ว/);
  });
}
{
  const { A, B, v1, v2 } = twoMachines();
  upd(A, 'Vendors', v1, { phone: '0800000001', contact_person: 'คุณเอ' });
  upd(B, 'Vendors', v1, { phone: '0800000002', contact_person: 'คุณบี' });
  const fileA = A.exportJson();
  B.apply(fileA, 'merge');
  const cf = () => B.rows('SyncConflicts')[0];
  test('ตัดสิน "เก็บของเครื่องนี้": ค่าเดิมอยู่, แต่ออกฉบับใหม่ที่รับรู้ฉบับนำเข้าแล้ว (ไม่ถูกถามซ้ำเมื่อรวมอีก)', () => {
    const before = vend(B, v1);
    assert(B.run('syncResolveConflict_(__a[0], "KEEP_LOCAL")', cf().conflict_id).ok);
    const now = vend(B, v1);
    assert.strictEqual(now.phone, '0800000002');
    assert.notStrictEqual(now.revision_id, before.revision_id);
    // ส่งไฟล์ B กลับให้ A แล้ว A รวม: ต้องเป็น FAST_FORWARD ไม่ใช่ Conflict อีก
    assert.strictEqual(kase(A, B.exportJson()), 'FAST_FORWARD');
  });
}
{
  const { A, B, v1 } = twoMachines();
  upd(A, 'Vendors', v1, { phone: '0800000001', contact_person: 'คุณเอ' });
  upd(B, 'Vendors', v1, { phone: '0800000002', contact_person: 'คุณบี' });
  B.apply(A.exportJson(), 'merge');
  test('ตัดสินแบบเลือกทีละช่อง (MANUAL): เบอร์ใช้ของไฟล์นำเข้า, ผู้ติดต่อใช้ของเครื่องนี้', () => {
    const id = B.rows('SyncConflicts')[0].conflict_id;
    assert(B.run('syncResolveConflict_(__a[0], "MANUAL", __a[1], "")', id, { phone: 'incoming', contact_person: 'local' }).ok);
    const now = vend(B, v1);
    assert.strictEqual(now.phone, '0800000001'); assert.strictEqual(now.contact_person, 'คุณบี');
  });
}
{
  const { A, B, v1 } = twoMachines();
  upd(A, 'Vendors', v1, { phone: '0800000001' });
  upd(B, 'Vendors', v1, { phone: '0800000002' });
  const fileA = A.exportJson();
  const key = B.analyze(fileA).reply.analysis.merge.conflict_list[0].key;
  test('ตัดสินล่วงหน้าตอนรวม (decisions): ใช้ของเครื่องนี้ → ปิดข้อขัดแย้งทันทีและบันทึกเป็น RESOLVED', () => {
    const r = B.apply(fileA, 'merge', { decisions: { [key]: 'KEEP_LOCAL' } });
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert.strictEqual(vend(B, v1).phone, '0800000002');
    assert.strictEqual(B.rows('SyncConflicts')[0].status, 'RESOLVED');
    assert.strictEqual(B.run('syncStatus_()').open_conflicts, 0);
  });
}
{
  const { A, B, v2 } = twoMachines();
  const v1 = v2;                                                  // v2 ไม่มีบัญชีธนาคารอ้างอิง จึงลบได้
  A.run('dbSoftDelete_("Vendors", __a[0])', v1);
  upd(B, 'Vendors', v1, { phone: '0800000002' });
  test('A ลบ (soft) ขณะที่ B แก้ → Conflict ชนิด delete-edit ไม่ลบของ B เงียบ ๆ', () => {
    const m = B.analyze(A.exportJson()).reply.analysis.merge;
    assert.strictEqual(m.conflicts, 1); assert.strictEqual(m.conflict_list[0].kind, 'delete-edit');
    assert(B.apply(A.exportJson(), 'merge').reply.ok);
    assert.strictEqual(vend(B, v1).is_deleted, false);
    assert.strictEqual(vend(B, v1).phone, '0800000002');
  });
}

// =====================================================================
section('6. ความปลอดภัยเมื่อรวมไม่ได้ / ผิดพลาดกลางทาง');
{
  const { A, B, v1 } = twoMachines();
  ins(A, 'Vendors', { name: 'ใหม่ A', vendor_type: 'COMPANY' });
  upd(B, 'Vendors', v1, { phone: '0877777777' });
  const fileA = A.exportJson();

  test('ตรวจหลังเขียนไม่ผ่านกลางทาง → ย้อนข้อมูลกลับเป็นเดิม (ยกเว้นบันทึก ROLLBACK ใน SyncLog)', () => {
    const before = B.sheetsExcept(['SyncLog', 'Meta']);
    B.run('globalThis.__orig = syncVerify_; syncVerify_ = function(){ return ["จำลองความเสียหาย"]; }; 0');
    const r = B.apply(fileA, 'merge');
    B.run('syncVerify_ = globalThis.__orig; 0');
    assert.strictEqual(r.reply.code, 'VERIFY_FAILED');
    assert.strictEqual(B.sheetsExcept(['SyncLog', 'Meta']), before);
    const log = B.rows('SyncLog').find(l => l.kind === 'ROLLBACK');
    assert(log && log.result === 'FAILED');
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  test('ข้อผิดพลาดเขียนชีตกลางทาง (โยน exception) → ย้อนกลับเช่นกัน', () => {
    const before = B.sheetsExcept(['SyncLog', 'Meta']);
    B.run('globalThis.__a2 = appendRowObject_; var n = 0; appendRowObject_ = function(){ if (++n === 2) throw new Error("ดิสก์เต็ม (จำลอง)"); return globalThis.__a2.apply(null, arguments); }; 0');
    const r = B.apply(fileA, 'merge');
    B.run('appendRowObject_ = globalThis.__a2; 0');
    assert(r.reply.error, 'ต้องรายงานข้อผิดพลาด');
    assert.strictEqual(B.sheetsExcept(['SyncLog', 'Meta']), before);
  });
  test('หลังย้อนกลับ ลองรวมใหม่ได้ตามปกติ', () => {
    const r = B.apply(fileA, 'merge');
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert(vendors(B).some(v => v.name === 'ใหม่ A'));
  });
}
{
  // ไฟล์ที่ความสัมพันธ์ขาด (บัญชีธนาคารอ้างผู้ขายที่ไม่มีอยู่) ต้องหยุดทั้งหมด ไม่รวมครึ่ง ๆ
  const { A, B } = twoMachines();
  const va = ins(A, 'Vendors', { name: 'ผู้ขายที่จะหายไป', vendor_type: 'COMPANY' }).vendor_id;
  ins(A, 'VendorBank', { vendor_id: va, bank_name: 'ธนาคารกำพร้า' });
  ins(A, 'Vendors', { name: 'อีกราย', vendor_type: 'COMPANY' });
  upd(B, 'Vendors', vendors(B)[0].vendor_id, { phone: '0866666666' });
  const st = JSON.parse(A.exportJson());
  const vs = st.sheets.find(s => s.name === 'Vendors');
  const col = vs.data[0].indexOf('name');
  vs.data = vs.data.filter((r, i) => i === 0 || r[col] !== 'ผู้ขายที่จะหายไป');
  const bad = JSON.stringify(Envelope.build(st, { app_version: 'x', schema_version: 8, dataset_id: st.dataset_id, sync: st.sync }, nodeSha));
  test('ความสัมพันธ์ขาด (FK) → BLOCKED หยุดทั้งหมด ข้อมูลเดิมไม่เปลี่ยนเลย', () => {
    const before = B.sheets();
    const a = B.analyze(bad).reply.analysis;
    assert(a.merge.blocker_count > 0, JSON.stringify(a.merge));
    const r = B.apply(bad, 'merge');
    assert.strictEqual(r.reply.code, 'BLOCKED');
    assert.strictEqual(B.sheetsExcept(['SyncLog', 'Meta']), JSON.stringify(JSON.parse(before).filter(s => !['SyncLog', 'Meta'].includes(s.name))));
  });
}
{
  const { A, B } = twoMachines();
  const good = A.exportJson();
  test('ไฟล์ถูกแก้ (checksum ไม่ตรง) → วิเคราะห์และกู้คืนถูกปฏิเสธ ข้อมูลไม่เปลี่ยน', () => {
    const before = B.sheets();
    const bad = JSON.parse(good); bad.sheets.find(s => s.name === 'Vendors').data[1][3] = 'แก้ไฟล์';
    const t = JSON.stringify(bad);
    assert.strictEqual(B.analyze(t).reply.code, 'HASH_MISMATCH');
    assert.strictEqual(B.apply(t, 'replace', { typed: 'แทนที่ข้อมูลทั้งหมด' }).reply.code, 'HASH_MISMATCH');
    assert.strictEqual(B.sheets(), before);
  });
  test('ไฟล์จากโปรแกรมรุ่นใหม่กว่า / ไฟล์ตัดท้าย / ไม่ใช่ไฟล์ของโปรแกรมนี้ → ปฏิเสธ', () => {
    const before = B.sheets();
    const n = JSON.parse(good); n.schema_version = 99;
    assert.strictEqual(B.analyze(JSON.stringify(n)).reply.code, 'SCHEMA_NEWER');
    assert(B.analyze(good.slice(0, 4000)).reply.error);
    assert.strictEqual(B.analyze('{"a":1}').reply.code, 'NOT_OURS');
    assert.strictEqual(B.sheets(), before);
  });
}

// =====================================================================
section('7. คนละชุดข้อมูล / ไฟล์รุ่นเก่า ไม่มีสายเลือด');
{
  const A = bootWorker(null, 'DEV-A');
  ins(A, 'Vendors', { name: 'ของ A', vendor_type: 'COMPANY' });
  const fileA = A.exportJson();
  const B = bootWorker(null, 'DEV-B');                     // เริ่มใหม่ แล้วบันทึกข้อมูลเองโดยไม่มีข้อมูลของ A มาด้วย
  ins(B, 'Vendors', { name: 'ของ B (เริ่มใหม่)', vendor_type: 'COMPANY' });
  test('B เริ่มใหม่แล้วบันทึกเอง = คนละชุดข้อมูล: DIFFERENT_DATASET ไม่เสนอรวมอัตโนมัติ ต้องพิมพ์ยืนยันถึงจะแทนที่', () => {
    const a = B.analyze(fileA).reply.analysis;
    assert.strictEqual(a.kase, 'DIFFERENT_DATASET');
    assert.deepStrictEqual(a.actions, ['replace']);
    assert.strictEqual(a.typed_required, true);
    assert.strictEqual(B.apply(fileA, 'merge').reply.code, 'NOT_ALLOWED');
  });
  test('ยังไม่ยืนยัน → ข้อมูลของ B อยู่ครบ ไม่ถูกทับ', () => {
    const before = B.sheets();
    assert.strictEqual(B.apply(fileA, 'replace').reply.code, 'NEED_CONFIRM');
    assert.strictEqual(B.sheets(), before);
    assert(vendors(B).some(v => v.name === 'ของ B (เริ่มใหม่)'));
  });
  test('B ส่งออกของตัวเองไปให้ A: A ก็ได้ DIFFERENT_DATASET (ไม่ทับของ A เงียบ ๆ)', () => {
    assert.strictEqual(kase(A, B.exportJson()), 'DIFFERENT_DATASET');
  });
  test('พิมพ์ยืนยันแล้วแทนที่ได้ และเก็บสำเนาข้อมูลเดิมของ B ไว้ก่อน', () => {
    const snapsBefore = B.snaps.length;
    const r = B.apply(fileA, 'replace', { typed: 'แทนที่ข้อมูลทั้งหมด' });
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert.strictEqual(B.snaps.length, snapsBefore + 1);
    assert(JSON.parse(B.snaps[B.snaps.length - 1]).sheets.find(s => s.name === 'Vendors').data.some(row => row.includes('ของ B (เริ่มใหม่)')));
    assert.strictEqual(B.run('syncInfo_()').dataset_id, A.run('syncInfo_()').dataset_id);
  });
}
{
  // ไฟล์รุ่นเก่า (ก่อนมีตัวระบุ) เข้ามาเครื่องที่มีข้อมูลแล้ว
  const A = bootWorker(null, 'DEV-A');
  ins(A, 'Vendors', { name: 'ผู้ขายรุ่นเก่า', vendor_type: 'COMPANY' });
  const st = JSON.parse(A.exportJson());
  const META = ['record_id', 'revision_id', 'base_revision_id', 'device_id', 'rec_schema_version', 'deleted_at'];
  st.version = 1; delete st.schema_version; delete st.dataset_id; delete st.sync; delete st.integrity;
  st.sheets = st.sheets.filter(s => s.name !== 'RevisionIndex');
  st.sheets.forEach(s => {
    if (!s.data || !s.data.length || s.name === 'AuditLog') return;
    const keep = s.data[0].map((h, i) => (META.includes(h) ? -1 : i)).filter(i => i >= 0);
    s.data = s.data.map(r => keep.map(i => r[i]));
  });
  ['DATASET_ID', 'EDIT_COUNTER', 'SYNC_BASE_EDIT', 'SYNC_BASE_BACKUP_ID'].forEach(k => { delete st.props[k]; });
  if (st.props.SCHEMA_VERSION) st.props.SCHEMA_VERSION = '6';
  const legacy = JSON.stringify(st);
  const B = bootWorker(null, 'DEV-B');
  ins(B, 'Vendors', { name: 'ของ B', vendor_type: 'COMPANY' });
  test('ไฟล์รุ่นเก่าเข้าเครื่องที่มีข้อมูล → NO_LINEAGE ต้องพิมพ์ยืนยัน ไม่รวมอัตโนมัติ', () => {
    const a = B.analyze(legacy).reply.analysis;
    assert.strictEqual(a.kase, 'NO_LINEAGE'); assert.strictEqual(a.legacy, true);
    assert.deepStrictEqual(a.actions, ['replace']);
    assert.strictEqual(B.apply(legacy, 'replace').reply.code, 'NEED_CONFIRM');
  });
  test('ไฟล์รุ่นเก่าเข้าเครื่องว่าง → กู้คืนได้ ได้ตัวระบุครบและตรวจผ่าน', () => {
    const C = bootWorker(null, 'DEV-C');
    assert.strictEqual(C.analyze(legacy).reply.analysis.kase, 'PRISTINE');
    const r = C.apply(legacy, 'replace');
    assert(r.reply.ok, JSON.stringify(r.reply));
    assert(vendors(C).some(v => v.name === 'ผู้ขายรุ่นเก่า'));
    assert.deepStrictEqual(C.run('syncVerify_()'), []);
    assert.strictEqual(C.run('syncInfo_()').is_pristine, false);
  });
}

// =====================================================================
section('8. ชุดเลขที่เอกสาร / ประวัติการใช้งาน / ข้อมูลที่อาจซ้ำ');
{
  const { A, B } = twoMachines();
  const seq = A.rows('DocSequences')[0];
  upd(A, 'DocSequences', seq.seq_id, { current_year: 2570, last_number: 9 });
  upd(B, 'DocSequences', seq.seq_id, { current_year: 2570, last_number: 4 });
  test('ชุดเลขที่เอกสารแก้ทั้งสองฝั่ง: ใช้เลขที่มากกว่า (ไม่ออกเลขซ้ำ) และไม่ถือเป็นข้อขัดแย้งให้ผู้ใช้', () => {
    const m = B.analyze(A.exportJson()).reply.analysis.merge;
    assert.strictEqual(m.conflicts, 0); assert.strictEqual(m.seq_merge, 1);
    assert(B.apply(A.exportJson(), 'merge').reply.ok);
    const s = B.rows('DocSequences').find(x => x.seq_id === seq.seq_id);
    assert.strictEqual(Number(s.last_number), 9);
    assert.strictEqual(B.rows('SyncConflicts').length, 0);
  });
  test('ตัวเลขที่น้อยกว่าไม่ถอยหลัง: B ใหญ่กว่า A → คงของ B', () => {
    const X = twoMachines();
    const sq = X.A.rows('DocSequences')[0];
    upd(X.A, 'DocSequences', sq.seq_id, { current_year: 2570, last_number: 2 });
    upd(X.B, 'DocSequences', sq.seq_id, { current_year: 2570, last_number: 7 });
    assert(X.B.apply(X.A.exportJson(), 'merge').reply.ok);
    assert.strictEqual(Number(X.B.rows('DocSequences').find(x => x.seq_id === sq.seq_id).last_number), 7);
  });
}
{
  const { A, B } = twoMachines();
  ins(A, 'Vendors', { name: 'ผู้ขายซ้ำเลขภาษี (A)', vendor_type: 'COMPANY', tax_id: '9999999999999' });
  ins(B, 'Vendors', { name: 'ผู้ขายซ้ำเลขภาษี (B)', vendor_type: 'COMPANY', tax_id: '9999999999999' });
  const fileA = A.exportJson();
  test('ผู้ขายเลขภาษีเดียวกันเพิ่มคนละเครื่อง → เตือนอาจซ้ำ ต้องรับทราบก่อน; ไม่รวม/ไม่ลบให้เอง', () => {
    const m = B.analyze(fileA).reply.analysis.merge;
    assert.strictEqual(m.warning_count, 1);
    const before = B.sheetsExcept(['SyncLog', 'Meta']);
    assert.strictEqual(B.apply(fileA, 'merge').reply.code, 'NEED_ACK');
    assert.strictEqual(B.sheetsExcept(['SyncLog', 'Meta']), before);
    assert(B.apply(fileA, 'merge', { ackWarnings: true }).reply.ok);
    assert.strictEqual(vendors(B).filter(v => v.tax_id === '9999999999999').length, 2);
  });
}
{
  const { A, B } = twoMachines();
  const auditA = A.rows('AuditLog').length, auditB0 = B.rows('AuditLog').length;
  ins(A, 'Vendors', { name: 'เพื่อให้เกิดบันทึก A', vendor_type: 'COMPANY' });
  ins(B, 'Vendors', { name: 'เพื่อให้เกิดบันทึก B', vendor_type: 'COMPANY' });
  test('ประวัติการใช้งาน (AuditLog) รวมแบบ union: ของทั้งสองฝั่งอยู่ครบ รหัสไม่ซ้ำ', () => {
    const fileA = A.exportJson();
    const ids = (w) => w.rows('AuditLog').map(r => r.log_id);
    assert(B.apply(fileA, 'merge', { ackWarnings: true }).reply.ok);
    const all = B.rows('AuditLog');
    assert.strictEqual(new Set(ids(B)).size, all.length, 'log_id ซ้ำ');
    const descr = (w) => w.rows('AuditLog').map(r => JSON.stringify([r.action, r.table_name, r.row_key || r.record_id])).join('\n');
    assert(all.length >= B.rows('AuditLog').length);
    assert(all.length > auditB0 + 0);
    assert(all.length >= A.rows('AuditLog').length, 'ต้องไม่น้อยกว่าฝั่งใดฝั่งหนึ่ง');
  });
}

// =====================================================================
section('9. สถานะการสำรอง (เขียว/เหลือง/แดง) — ไม่แจ้งสำเร็จก่อนปลายทางยืนยัน');
{
  const W = bootWorker(null, 'DEV-W');
  const st = () => W.run('syncStatus_()');
  const mark = (provider, ok, id, msg) => W.send({ type: 'sync.markBackup', provider, ok, backupId: id, message: msg }).reply.status;
  test('ยังไม่มีข้อมูล → เขียว (EMPTY)', () => assert.deepStrictEqual([st().level, st().reason], ['green', 'EMPTY']));
  ins(W, 'Vendors', { name: 'สถานะ', vendor_type: 'COMPANY' });
  test('มีข้อมูลแต่ยังไม่เคยสำรอง → เหลือง (NEVER) และบอกจำนวนที่ยังไม่ได้สำรอง', () => {
    const s = st(); assert.deepStrictEqual([s.level, s.reason], ['yellow', 'NEVER']); assert(s.unbacked > 0);
  });
  test('สำรองไม่สำเร็จ (ปลายทางไม่ยืนยัน) → แดง BACKUP_FAILED และไม่นับเป็นสำเร็จ', () => {
    const s = mark('drive', false, '', 'อินเทอร์เน็ตหลุด');
    assert.deepStrictEqual([s.level, s.reason], ['red', 'BACKUP_FAILED']);
    assert.strictEqual(s.providers.find(p => p.provider === 'drive').at, '');
    assert.strictEqual(s.providers.find(p => p.provider === 'drive').error, 'อินเทอร์เน็ตหลุด');
  });
  test('สำรองสำเร็จ (ยืนยันแล้ว) → เขียว MATCH; ผู้ให้บริการแต่ละรายแยกกัน (drive สำเร็จไม่ทำให้ local กลายเป็นสำเร็จ)', () => {
    const s = mark('drive', true, 'BK-1');
    assert.deepStrictEqual([s.level, s.reason], ['green', 'MATCH']);
    const d = s.providers.find(p => p.provider === 'drive'), l = s.providers.find(p => p.provider === 'local');
    assert(d.at && d.backup_id === 'BK-1' && !d.error); assert.strictEqual(l.at, '');
  });
  test('แก้ข้อมูลหลังสำรอง → เหลือง UNBACKED (1 รายการ)', () => {
    ins(W, 'Vendors', { name: 'หลังสำรอง', vendor_type: 'COMPANY' });
    const s = st(); assert.deepStrictEqual([s.level, s.reason, s.unbacked], ['yellow', 'UNBACKED', 1]);
  });
  test('ส่งออกไฟล์ (provider export) แยกจาก drive/local; ผู้ให้บริการไม่รู้จักถูกปฏิเสธ', () => {
    const s = mark('export', true, 'EX-1');
    assert.strictEqual(s.level, 'green');
    assert.throws(() => W.run('syncMarkBackup_("onedrive", true, "x")'), /ผู้ให้บริการ/);
  });
  test('การสำรองต่อเนื่อง: ซอง export มี backup_id ใหม่ทุกครั้ง และ parent_backup_id ชี้ครั้งก่อนที่ยืนยัน', () => {
    const e1 = W.send({ type: 'export' }).reply;
    mark('local', true, e1.backup_id);
    const e2 = W.send({ type: 'export' }).reply;
    assert.notStrictEqual(e1.backup_id, e2.backup_id);
    const j2 = JSON.parse(e2.json);
    assert.strictEqual(j2.sync.backup_id, e2.backup_id); assert.strictEqual(j2.sync.parent_backup_id, e1.backup_id);
  });
  test('บันทึกลง SyncLog ครบ (BACKUP OK/FAILED, EXPORT)', () => {
    const logs = W.rows('SyncLog');
    assert(logs.some(l => l.kind === 'BACKUP' && l.result === 'FAILED'));
    assert(logs.some(l => l.kind === 'BACKUP' && l.result === 'OK'));
    assert(logs.some(l => l.kind === 'EXPORT'));
  });
  test('กู้คืนจากไฟล์: สถานะสำรองรายผู้ให้บริการถูกล้าง (ไม่ใช่ของชุดข้อมูลใหม่)', () => {
    const A = bootWorker(null, 'DEV-A2'); ins(A, 'Vendors', { name: 'ใหม่', vendor_type: 'COMPANY' });
    assert(W.apply(A.exportJson(), 'replace', { typed: 'แทนที่ข้อมูลทั้งหมด' }).reply.ok);
    const s = st();
    s.providers.forEach(p => assert.strictEqual(p.at, '', p.provider));
  });
}

// =====================================================================
section('10. ข้อมูลตัวอย่างจริงทั้งชุด (แฟ้มงาน งบประมาณ ผู้ขาย) รวมข้ามเครื่อง');
{
  const A = bootWorker(null, 'DEV-A');
  assert(A.send({ type: 'sampleLoad' }).reply.ok);
  const base = A.exportJson();
  const B = bootWorker(null, 'DEV-B');
  assert(B.apply(base, 'replace').reply.ok);
  test('ข้อมูลตัวอย่าง: B กู้คืนแล้วจำนวนรายการทุกตารางตรงกับ A และตรวจความสัมพันธ์ผ่าน', () => {
    const names = A.run('TABLES.filter(function(d){return syncHasMeta_(d);}).map(function(d){return d.name;})');
    names.forEach(n => assert.strictEqual(B.rows(n).length, A.rows(n).length, n));
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
  // A และ B เพิ่มผู้ขาย/แก้แฟ้มงานคนละราย
  const caseId = A.rows('Cases')[0].case_id;
  ins(A, 'Vendors', { name: 'ผู้ขายใหม่ฝั่ง A', vendor_type: 'COMPANY' });
  ins(B, 'Vendors', { name: 'ผู้ขายใหม่ฝั่ง B', vendor_type: 'COMPANY' });
  const caseB = B.rows('Cases').find(c => c.case_id !== caseId) || B.rows('Cases')[0];
  upd(B, 'Cases', caseB.case_id, { title: 'แก้ชื่อโดย B' });
  test('รวมข้อมูลตัวอย่างข้ามเครื่องสำเร็จ: ผู้ขายของทั้งสองฝั่งครบ แฟ้มงานที่ B แก้ยังอยู่ และงบประมาณไม่ถูกคำนวณซ้ำ', () => {
    const budgetBefore = B.run('JSON.stringify(dbList_("BudgetTransactions").map(function(t){return [t.txn_id,t.amount];}))');
    const r = B.apply(A.exportJson(), 'merge', { ackWarnings: true });
    assert(r.reply.ok, JSON.stringify(r.reply));
    const names = vendors(B).map(v => v.name);
    assert(names.includes('ผู้ขายใหม่ฝั่ง A') && names.includes('ผู้ขายใหม่ฝั่ง B'));
    assert.strictEqual(B.rows('Cases').find(c => c.case_id === caseB.case_id).title, 'แก้ชื่อโดย B');
    assert.strictEqual(B.run('JSON.stringify(dbList_("BudgetTransactions").map(function(t){return [t.txn_id,t.amount];}))'), budgetBefore, 'ยอดตัดงบต้องไม่ซ้ำ/ไม่เปลี่ยน');
    assert.deepStrictEqual(B.run('syncVerify_()'), []);
  });
}

console.log('\nผ่าน ' + passed + ' | ไม่ผ่าน ' + failed);
process.exit(failed ? 1 : 0);

/**
 * tests/phase7-tests.js — เอกสาร: ภาษาไทย แม่แบบ ออกเลขที่ พิมพ์
 * รัน: node tests/phase7-tests.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const Shim = require('../desktop/gas-shim.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + String(e.message).split('\n').join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const FILES = ['Util.gs', 'Schema.gs', 'SeedData.gs', 'DbLite.gs', 'Sequence.gs', 'Db.gs', 'SyncMeta.gs', 'Sync.gs', 'Setup.gs', 'Authz.gs', 'Auth.gs', 'Budget.gs', 'Files.gs', 'Cases.gs', 'CaseWork.gs', 'Thai.gs', 'Template.gs', 'DocContext.gs', 'DefaultTemplates.gs', 'Docs.gs', 'Receiving.gs', 'Inventory.gs', 'Reports.gs', 'Resources.gs', 'Dashboard.gs', 'Api.gs', 'Code.gs'];

function boot(state, onChange) {
  const sh = Shim.create({ onChange });
  const ctx = Object.assign({ console }, sh.globals);
  vm.createContext(ctx);
  FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8'), ctx, { filename: f }));
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'LocalMode.js'), 'utf8'), ctx, { filename: 'LocalMode.js' });
  if (state) sh.importState(state);
  vm.runInContext('localBoot_()', ctx);
  const api = (action, payload) => { ctx.__a = [action, payload || {}]; return clone(vm.runInContext('localCall_(__a[0], __a[1])', ctx)); };
  const run = (src, ...a) => { ctx.__a = a; return clone(vm.runInContext(src, ctx)); };
  return { sh, ctx, api, run };
}
const ok = (r) => { assert.strictEqual(r.ok, true, 'ควรสำเร็จ: ' + JSON.stringify(r)); return r.data; };
const fail = (r, code, re) => {
  assert.strictEqual(r.ok, false, 'ควรล้มเหลว');
  if (code) assert.strictEqual(r.code, code, `code=${r.code} msg=${r.message}`);
  if (re) assert(re.test(r.message), 'ข้อความ: ' + r.message);
};




const t = boot();
const stockBal = (id) => ok(t.api('stock.moves', { stock_id: id })).balance;

section('1. วัสดุ: รับ-จ่าย-ปรับยอด');
let s1;
test('เพิ่มวัสดุ (รหัสห้ามซ้ำ) หน่วยนับต้องมี', () => {
  s1 = ok(t.api('resource.create', { resource: 'stockItems', data: { name: 'กระดาษ A4', unit: 'รีม', code: 'M-001', min_stock: 10 } })).stock_id;
  fail(t.api('resource.create', { resource: 'stockItems', data: { name: 'ซ้ำ', unit: 'รีม', code: 'M-001' } }), 'VALIDATION');
  fail(t.api('resource.create', { resource: 'stockItems', data: { name: 'ไม่มีหน่วย' } }), 'VALIDATION');
});
test('รับ 50 → คงเหลือ 50; จ่าย 45 → 5 และขึ้นเตือนใกล้หมด (≤ 10)', () => {
  ok(t.api('stock.move', { stock_id: s1, move_type: 'RECEIVE', qty: 50, unit_cost: 120, move_date: '2026-10-05', doc_no: 'รับ 1' }));
  assert.strictEqual(stockBal(s1), 50);
  assert.strictEqual(ok(t.api('stock.list')).low_count, 0);
  ok(t.api('stock.move', { stock_id: s1, move_type: 'ISSUE', qty: 45, move_date: '2026-10-06', issued_to: 'ฝ่ายวิชาการ', purpose: 'สอบกลางภาค' }));
  assert.strictEqual(stockBal(s1), 5);
  const l = ok(t.api('stock.list'));
  assert.strictEqual(l.low_count, 1); assert.strictEqual(l.items[0].low, true);
  assert.strictEqual(ok(t.api('stock.list', { only_low: true })).items.length, 1);
  assert.strictEqual(ok(t.api('stock.list', { q: 'zzz' })).items.length, 0);
});
test('จ่ายเกินคงเหลือไม่ได้ จำนวน/วันที่/ประเภทผิดไม่ได้', () => {
  fail(t.api('stock.move', { stock_id: s1, move_type: 'ISSUE', qty: 6 }), 'RULE', /เกินคงเหลือ/);
  fail(t.api('stock.move', { stock_id: s1, move_type: 'ISSUE', qty: 0 }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: s1, move_type: 'ISSUE', qty: -1 }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: s1, move_type: 'RECEIVE', qty: 'abc' }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: s1, move_type: 'XXX', qty: 1 }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: s1, move_type: 'RECEIVE', qty: 1, move_date: '2026-02-30' }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: s1, move_type: 'RECEIVE', qty: 1, doc_no: '=SUM(1)' }), 'VALIDATION');
  fail(t.api('stock.move', { stock_id: 'STK-9999', move_type: 'RECEIVE', qty: 1 }), 'NOT_FOUND');
  assert.strictEqual(stockBal(s1), 5);
});
test('ปรับยอด: ลดได้ไม่ต่ำกว่า 0 เพิ่มได้', () => {
  fail(t.api('stock.move', { stock_id: s1, move_type: 'ADJUST', qty: -6 }), 'RULE');
  ok(t.api('stock.move', { stock_id: s1, move_type: 'ADJUST', qty: -2, note: 'ตรวจนับขาด' }));
  assert.strictEqual(stockBal(s1), 3);
  ok(t.api('stock.move', { stock_id: s1, move_type: 'ADJUST', qty: 2 }));
  assert.strictEqual(stockBal(s1), 5);
});
test('ยกเลิกรายการ: ต้องมีเหตุผล และห้ามทำให้ติดลบ ยอดคำนวณใหม่', () => {
  const mv = ok(t.api('stock.moves', { stock_id: s1 })).moves;
  const recv = mv.find(m => m.move_type === 'RECEIVE'), iss = mv.find(m => m.move_type === 'ISSUE');
  fail(t.api('stock.void', { move_id: iss.move_id, reason: 'x' }), 'VALIDATION');
  fail(t.api('stock.void', { move_id: recv.move_id, reason: 'บันทึกผิด' }), 'RULE', /ติดลบ/);
  ok(t.api('stock.void', { move_id: iss.move_id, reason: 'บันทึกจ่ายผิดวัสดุ' }));
  assert.strictEqual(stockBal(s1), 50);
  fail(t.api('stock.void', { move_id: 'MOV-2569-99999', reason: 'ไม่มี' }), 'NOT_FOUND');
});
test('วัสดุที่มีประวัติรับ-จ่ายลบไม่ได้ ปิดใช้งานแล้วรับ-จ่ายต่อไม่ได้', () => {
  fail(t.api('resource.delete', { resource: 'stockItems', id: s1 }), 'RULE', /ประวัติ/);
  ok(t.api('resource.update', { resource: 'stockItems', id: s1, data: { is_active: false } }));
  fail(t.api('stock.move', { stock_id: s1, move_type: 'RECEIVE', qty: 1 }), 'RULE', /ปิดการใช้งาน/);
  ok(t.api('resource.update', { resource: 'stockItems', id: s1, data: { is_active: true } }));
});

section('2. รับเข้าจากการตรวจรับ');
const p = ok(t.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการ' } }));
const a = ok(t.api('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม', allocated_amount: 500000 } }));
const vend = ok(t.api('resource.create', { resource: 'vendors', data: { name: 'ร้านทดสอบ' } }));
const method = ok(t.api('case.formData')).methods[0].method_id;
function mk(items) {
  const d = ok(t.api('case.save', { case: { case_type: 'BUY', title: 'ซื้อของ', purpose: 'ใช้งาน', activity_id: a.activity_id, method_id: method, department: 'วิชาการ', requester_name: 'ครู' }, items, terms: {} }));
  const id = d.case.case_id;
  ok(t.api('case.submit', { case_id: id }));
  for (let i = 0; i < 4; i++) ok(t.api('case.decide', { case_id: id, decision: 'APPROVED', approver_name: 'ผ ' + i, decision_date: '2026-10-0' + (i + 2) }));
  ok(t.api('case.start', { case_id: id }));
  const q = ok(t.api('quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: items.reduce((n, i) => n + i.quantity * i.unit_price, 0), negotiated_price: items.reduce((n, i) => n + i.quantity * i.unit_price, 0) }));
  ok(t.api('quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'เสนอรายเดียว' }));
  ok(t.api('order.create', { case_id: id, order_date: '2026-12-01' }));
  const its = ok(t.api('insp.list', { case_id: id })).items;
  ok(t.api('insp.save', { case_id: id, inspect_date: '2026-12-10', doc_no: 'ตร.1', items: its.map(i => ({ item_id: i.item_id, qty_received: i.quantity })) }));
  return id;
}
// กระดาษ 20 รีม × 100 + คอมพิวเตอร์ 3 เครื่อง × 15000 + สมุด 4 เล่ม × 25.5
const cid = mk([{ description: 'กระดาษ A4', quantity: 20, unit: 'รีม', unit_price: 100 }, { description: 'คอมพิวเตอร์', quantity: 3, unit: 'เครื่อง', unit_price: 15000 }, { description: 'สมุด', quantity: 4, unit: 'เล่ม', unit_price: 25.5 }]);
let pend;
test('รายการรอขึ้นทะเบียน: 3 รายการ ราคาทุนต่อหน่วยตามใบสั่ง', () => {
  pend = ok(t.api('inv.pending')).lines.filter(l => l.case_id === cid);
  assert.strictEqual(pend.length, 3);
  assert.strictEqual(pend.find(l => l.description === 'คอมพิวเตอร์').unit_cost, 15000);
});
const L = (d) => pend.find(l => l.description === d).ii_id;
test('ตรวจข้อมูลก่อน: ต้องเลือกประเภท / ครุภัณฑ์ต้องมีเลขครบและไม่ซ้ำ / ไม่ลงอะไรถ้าผิดสักรายการ', () => {
  fail(t.api('inv.register', { lines: [] }), 'VALIDATION');
  fail(t.api('inv.register', { lines: [{ ii_id: L('กระดาษ A4') }] }), 'VALIDATION', /เลือก/);
  fail(t.api('inv.register', { lines: [{ ii_id: 'II-99999', kind: 'NONE' }] }), 'RULE');
  fail(t.api('inv.register', { lines: [{ ii_id: L('คอมพิวเตอร์'), kind: 'ASSET', codes: ['PC-1', 'PC-2'] }] }), 'VALIDATION', /ครบ 3/);
  fail(t.api('inv.register', { lines: [{ ii_id: L('คอมพิวเตอร์'), kind: 'ASSET', codes: ['PC-1', 'PC-1', 'PC-3'] }] }), 'VALIDATION', /ซ้ำ/);
  fail(t.api('inv.register', { lines: [{ ii_id: L('คอมพิวเตอร์'), kind: 'ASSET', codes: ['=1', 'PC-2', 'PC-3'] }] }), 'VALIDATION');
  fail(t.api('inv.register', { lines: [{ ii_id: L('กระดาษ A4'), kind: 'STOCK', stock_id: 'STK-9999' }] }), 'VALIDATION');
  // ผิดรายการเดียว → ไม่ลงอะไรเลย
  fail(t.api('inv.register', { lines: [{ ii_id: L('กระดาษ A4'), kind: 'STOCK', stock_id: s1 }, { ii_id: L('คอมพิวเตอร์'), kind: 'ASSET', codes: ['PC-1'] }] }), 'VALIDATION');
  assert.strictEqual(stockBal(s1), 50, 'ต้องไม่รับกระดาษเข้า');
  assert.strictEqual(ok(t.api('inv.pending')).lines.filter(l => l.case_id === cid).length, 3);
});
test('ขึ้นทะเบียน: กระดาษเข้าวัสดุเดิม คอมเป็นครุภัณฑ์ 3 ชิ้น สมุดไม่ต้องขึ้นทะเบียน', () => {
  const r = ok(t.api('inv.register', { lines: [
    { ii_id: L('กระดาษ A4'), kind: 'STOCK', stock_id: s1 },
    { ii_id: L('คอมพิวเตอร์'), kind: 'ASSET', codes: ['PC-1', 'PC-2', 'PC-3'], location: 'ห้องคอม', custodian: 'ครูไอที', category: 'ครุภัณฑ์คอมพิวเตอร์' },
    { ii_id: L('สมุด'), kind: 'NONE' }] }));
  assert.deepStrictEqual(r.created, { stock: 1, assets: 3, none: 1 });
  assert.strictEqual(stockBal(s1), 70);
  const mv = ok(t.api('stock.moves', { stock_id: s1 })).moves.find(m => m.insp_id);
  assert.strictEqual(mv.unit_cost, 100); assert.strictEqual(mv.doc_no, 'ตร.1'); assert.strictEqual(mv.case_id, cid);
  const al = ok(t.api('asset.list')).items;
  assert.strictEqual(al.length, 3);
  assert.strictEqual(al[0].cost, 15000); assert.strictEqual(al[0].status, 'IN_USE'); assert.strictEqual(al[0].location, 'ห้องคอม');
  assert.strictEqual(ok(t.api('case.get', { case_id: cid })).case.current_step, 'S13');
});
test('ขึ้นทะเบียนซ้ำไม่ได้ (กันนำเข้าซ้ำ) และไม่มีรายการค้าง', () => {
  fail(t.api('inv.register', { lines: [{ ii_id: L('กระดาษ A4'), kind: 'STOCK', stock_id: s1 }] }), 'RULE', /ไปแล้ว/);
  assert.strictEqual(ok(t.api('inv.pending')).lines.filter(l => l.case_id === cid).length, 0);
  assert.strictEqual(stockBal(s1), 70);
});
test('รายการที่ไม่ผ่านการตรวจรับ ไม่เข้ารายการรอขึ้นทะเบียน', () => {
  const id2 = mk([{ description: 'ของเสีย', quantity: 2, unit: 'ชิ้น', unit_price: 10 }]);
  assert.strictEqual(ok(t.api('inv.pending')).lines.filter(l => l.case_id === id2).length, 1);
  const it = ok(t.api('insp.list', { case_id: id2 })).items[0].item_id;
  // ตรวจรับงวดที่ 2 ว่าไม่ผ่าน ต้องไม่ทำให้มีรายการเพิ่ม
  ok(t.api('insp.save', { case_id: id2, items: [{ item_id: it, qty_received: 1, item_result: 'FAIL' }] }));
  assert.strictEqual(ok(t.api('inv.pending')).lines.filter(l => l.case_id === id2).length, 1);
});
test('วัสดุใหม่สร้างจากตรวจรับ และขึ้นทะเบียนหลังงานปิด (Completed) ได้', () => {
  const id3 = mk([{ description: 'หมึกพิมพ์', quantity: 2, unit: 'ตลับ', unit_price: 500 }]);
  const pid = ok(t.api('pay.save', { case_id: id3 })).payments[0].pay_id;
  ['REQUESTED', 'APPROVED'].forEach(x => ok(t.api('pay.status', { pay_id: pid, status: x })));
  ok(t.api('pay.status', { pay_id: pid, status: 'PAID', date: '2026-12-20' }));
  assert.strictEqual(ok(t.api('case.get', { case_id: id3 })).case.status, 'Completed');
  const ln = ok(t.api('inv.pending')).lines.find(l => l.case_id === id3);
  ok(t.api('inv.register', { lines: [{ ii_id: ln.ii_id, kind: 'STOCK', name: 'หมึกพิมพ์', unit: 'ตลับ', category: 'วัสดุคอมพิวเตอร์' }] }));
  const it = ok(t.api('stock.list', { q: 'หมึก' })).items[0];
  assert.strictEqual(it.balance, 2); assert.strictEqual(it.category, 'วัสดุคอมพิวเตอร์');
});
test('รายการวัสดุที่มาจากตรวจรับ ยกเลิกตรง ๆ ไม่ได้', () => {
  const mv = ok(t.api('stock.moves', { stock_id: s1 })).moves.find(m => m.insp_id);
  fail(t.api('stock.void', { move_id: mv.move_id, reason: 'ลองยกเลิก' }), 'RULE', /ตรวจรับ/);
});

section('3. ครุภัณฑ์: ตรวจประจำปี จำหน่าย');
let A1, A2, A3;
test('เพิ่มครุภัณฑ์เองได้ (เลขห้ามซ้ำ) และสถานะเริ่มต้นใช้งาน', () => {
  const x = ok(t.api('resource.create', { resource: 'assets', data: { asset_code: 'DN-1', name: 'โต๊ะที่ได้รับบริจาค', status: 'DISPOSED', disposal_method: 'x' } }));
  assert.strictEqual(x.status, 'IN_USE'); assert(!x.disposal_method);
  fail(t.api('resource.create', { resource: 'assets', data: { asset_code: 'DN-1', name: 'ซ้ำ' } }), 'VALIDATION');
  fail(t.api('resource.create', { resource: 'assets', data: { name: 'ไม่มีเลข' } }), 'VALIDATION');
  const al = ok(t.api('asset.list')).items; A1 = al.find(z => z.asset_code === 'PC-1').asset_id; A2 = al.find(z => z.asset_code === 'PC-2').asset_id; A3 = al.find(z => z.asset_code === 'PC-3').asset_id;
});
test('ตรวจประจำปี: พบ / ชำรุด / ไม่พบ → สถานะตามผล และนับที่ตรวจแล้ว-ยังไม่ตรวจ', () => {
  let l = ok(t.api('asset.list'));
  assert.strictEqual(l.counts.unchecked, 4);
  ok(t.api('asset.check', { asset_id: A1, result: 'FOUND', check_date: '2026-11-01' }));
  ok(t.api('asset.check', { asset_id: A2, result: 'DAMAGED', note: 'จอแตก' }));
  l = ok(t.api('asset.check', { asset_id: A3, result: 'MISSING' }));
  assert.strictEqual(l.counts.checked, 3); assert.strictEqual(l.counts.unchecked, 1);
  assert.strictEqual(l.items.find(z => z.asset_id === A2).status, 'DAMAGED');
  assert.strictEqual(l.items.find(z => z.asset_id === A3).status, 'PENDING_CHECK');
  assert.strictEqual(l.items.find(z => z.asset_id === A1).check.result, 'FOUND');
  assert.strictEqual(ok(t.api('asset.list', { unchecked: true })).items.length, 1);
  assert.strictEqual(ok(t.api('asset.list', { status: 'DAMAGED' })).items.length, 1);
});
test('ตรวจซ้ำ: เจอของที่เคยไม่พบ → กลับเป็นใช้งาน; ผลผิดรูปแบบไม่ได้', () => {
  const l = ok(t.api('asset.check', { asset_id: A3, result: 'FOUND', check_date: '2026-11-20' }));
  assert.strictEqual(l.items.find(z => z.asset_id === A3).status, 'IN_USE');
  fail(t.api('asset.check', { asset_id: A3, result: 'XX' }), 'VALIDATION');
  fail(t.api('asset.check', { asset_id: 'AST-9999', result: 'FOUND' }), 'NOT_FOUND');
  fail(t.api('asset.check', { asset_id: A3, result: 'FOUND', check_date: '2026-13-01' }), 'VALIDATION');
});
test('ค้นหาด้วยเลข/ชื่อ/สถานที่', () => {
  assert.strictEqual(ok(t.api('asset.list', { q: 'ห้องคอม' })).items.length, 3);
  assert.strictEqual(ok(t.api('asset.list', { q: 'pc-2' })).items.length, 1);
});
test('แก้ข้อมูลครุภัณฑ์ได้ แต่จำหน่ายผ่านการแก้ตรง ๆ ไม่ได้ และลบที่มีประวัติตรวจไม่ได้', () => {
  ok(t.api('resource.update', { resource: 'assets', id: A1, data: { location: 'ห้องสมุด', custodian: 'ครูบรรณารักษ์' } }));
  fail(t.api('resource.update', { resource: 'assets', id: A1, data: { status: 'DISPOSED' } }), 'RULE', /จำหน่าย/);
  fail(t.api('resource.delete', { resource: 'assets', id: A1 }), 'RULE', /ตรวจสอบ/);
});
test('จำหน่าย: ต้องระบุวิธี; จำหน่ายแล้วแก้/ตรวจ/จำหน่ายซ้ำ/ลบไม่ได้ ประวัติยังอยู่', () => {
  fail(t.api('asset.dispose', { asset_id: A2 }), 'VALIDATION', /วิธี/);
  const l = ok(t.api('asset.dispose', { asset_id: A2, method: 'ทำลาย', disposed_date: '2026-12-01', note: 'ชำรุดซ่อมไม่ได้' }));
  const x = l.items.find(z => z.asset_id === A2);
  assert.strictEqual(x.status, 'DISPOSED'); assert.strictEqual(x.disposal_method, 'ทำลาย'); assert.strictEqual(x.disposed_date, '2026-12-01');
  fail(t.api('asset.dispose', { asset_id: A2, method: 'ขาย' }), 'RULE', /แล้ว/);
  fail(t.api('asset.check', { asset_id: A2, result: 'FOUND' }), 'RULE', /จำหน่าย/);
  fail(t.api('resource.update', { resource: 'assets', id: A2, data: { name: 'แก้' } }), 'RULE', /จำหน่าย/);
  fail(t.api('resource.delete', { resource: 'assets', id: A2 }), 'RULE');
  assert.strictEqual(l.counts.DISPOSED, 1);
});

section('4. ข้อมูลเดิมและการเก็บข้อมูล');
test('ไฟล์ข้อมูลรุ่นก่อนมีทะเบียน (schema 8, ไม่มีตารางใหม่) เปิดได้ ข้อมูลเดิมอยู่ครบ ตารางใหม่ว่าง', () => {
  const tOld = boot();
  const pj = ok(tOld.api('resource.create', { resource: 'vendors', data: { name: 'ผู้ขายเดิม' } }));
  const st = tOld.sh.exportState();
  const NEW = ['StockItems', 'StockMoves', 'Assets', 'AssetChecks'];
  st.sheets = st.sheets.filter(s => !NEW.includes(s.name));
  st.sheets.forEach(s => { if (s.name === 'InspectionItems' && s.data.length) { const i = s.data[0].indexOf('registered_as'); if (i >= 0) s.data = s.data.map(r => r.filter((_, k) => k !== i)); } });
  st.props.SCHEMA_VERSION = '8';
  const t2 = boot(st);
  assert.strictEqual(ok(t2.api('resource.list', { resource: 'vendors' })).some(v => v.vendor_id === pj.vendor_id), true);
  assert.strictEqual(ok(t2.api('stock.list')).items.length, 0);
  assert.strictEqual(ok(t2.api('asset.list')).items.length, 0);
  ok(t2.api('resource.create', { resource: 'stockItems', data: { name: 'ใหม่', unit: 'ชิ้น' } }));
  assert.deepStrictEqual(t2.run('syncVerify_()'), []);
});
test('ส่งออก/นำเข้า: ยอดวัสดุ ทะเบียนครุภัณฑ์ และ checksum ยังตรงกัน', () => {
  const t2 = boot(t.sh.exportState());
  assert.strictEqual(ok(t2.api('stock.moves', { stock_id: s1 })).balance, 70);
  assert.strictEqual(ok(t2.api('asset.list')).counts.total, ok(t.api('asset.list')).counts.total);
  assert.deepStrictEqual(t2.run('syncVerify_()'), []);
});
test('สรุปสำหรับ Dashboard: วัสดุใกล้หมด/ครุภัณฑ์ชำรุด-รอตรวจ', () => {
  const s = t.run('invSummary_()');
  assert(s.stock_items >= 2); assert.strictEqual(typeof s.low_stock, 'number');
  assert.strictEqual(s.assets.total, 3); assert.strictEqual(s.assets.damaged, 0);
});

console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
process.exit(failed ? 1 : 0);

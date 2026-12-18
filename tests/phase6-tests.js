/**
 * tests/phase6-tests.js — เอกสาร: ภาษาไทย แม่แบบ ออกเลขที่ พิมพ์
 * รัน: node tests/phase6-tests.js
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
const bal = (id) => t.run('activityBalanceById_(__a[0]).balance', id);
const reserved = (id) => t.run('reservedNetForCase_(__a[0])', id);

section('1. เตรียมแฟ้มงาน: ซื้อ 2 รายการ มีใบสั่ง');
const p = ok(t.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการทดสอบ' } }));
const a = ok(t.api('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม A', allocated_amount: 100000 } }));
const vend = ok(t.api('resource.create', { resource: 'vendors', data: { name: 'ร้านทดสอบ' } }));
const method = ok(t.api('case.formData')).methods[0].method_id;
function mk(items, terms) {
  const d = ok(t.api('case.save', { case: { case_type: 'BUY', title: 'ซื้อของ', purpose: 'ใช้งาน', activity_id: a.activity_id, method_id: method, department: 'วิชาการ', requester_name: 'ครูทดสอบ' }, items, terms: terms || {} }));
  const id = d.case.case_id;
  ok(t.api('case.submit', { case_id: id }));
  for (let i = 0; i < 4; i++) ok(t.api('case.decide', { case_id: id, decision: 'APPROVED', approver_name: 'ผู้อนุมัติ ' + i, decision_date: '2026-10-0' + (i + 2) }));
  ok(t.api('case.start', { case_id: id }));
  const q = ok(t.api('quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 1000, negotiated_price: 1000 }));
  ok(t.api('quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'เสนอรายเดียว' }));
  ok(t.api('order.create', { case_id: id, order_date: '2026-12-01', doc_no: 'ซ.1/2570' }));
  return id;
}
// รายการ: A 10×60 = 600, B 5×80 = 400 รวม 1000 (ตรงวงเงินใบสั่ง)
const ITEMS = [{ description: 'ของ A', quantity: 10, unit: 'ชิ้น', unit_price: 60 }, { description: 'ของ B', quantity: 5, unit: 'ชิ้น', unit_price: 80 }];
let cid, A, B;
test('มีแฟ้ม ใบสั่ง และงบกันไว้ 1,000', () => {
  cid = mk(ITEMS);
  const s = ok(t.api('insp.list', { case_id: cid }));
  assert.strictEqual(s.items.length, 2); A = s.items[0].item_id; B = s.items[1].item_id;
  assert.strictEqual(s.totals.order_amount, 1000);
  assert.strictEqual(s.totals.accepted, 0);
  assert.strictEqual(reserved(cid), 1000);
});

section('2. ตรวจรับ');
test('ไม่ใช่แฟ้มของเรา/ไม่มีใบสั่ง/แฟ้มไม่พร้อม ตรวจรับไม่ได้', () => {
  fail(t.api('insp.list', { case_id: 'C-9999-9999' }), 'NOT_FOUND');
  const d = ok(t.api('case.save', { case: { case_type: 'BUY', title: 'ร่าง', purpose: 'x', activity_id: a.activity_id, method_id: method, department: 'x', requester_name: 'x' }, items: ITEMS, terms: {} })).case.case_id;
  fail(t.api('insp.save', { case_id: d, items: [{ item_id: A, qty_received: 1 }] }), 'RULE', /อยู่ระหว่างดำเนินการ/);
});
test('ต้องมีรายการ และจำนวนต้องเป็นตัวเลขไม่ติดลบ', () => {
  fail(t.api('insp.save', { case_id: cid, items: [] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: -1 }] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: 'abc' }] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: 'ITM-NOPE', qty_received: 1 }] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: 1 }, { item_id: A, qty_received: 1 }] }), 'VALIDATION', /ซ้ำ/);
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: 0, item_result: 'PASS' }] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, inspect_date: '2026-02-30', items: [{ item_id: A, qty_received: 1 }] }), 'VALIDATION');
  fail(t.api('insp.save', { case_id: cid, doc_no: '=1+1', items: [{ item_id: A, qty_received: 1 }] }), 'VALIDATION');
});
test('งวด 1: รับ A ครบ 10 ชิ้น → รับบางส่วน มูลค่า 600', () => {
  const r = ok(t.api('insp.save', { case_id: cid, inspect_date: '2026-12-10', delivered_date: '2026-12-09', items: [{ item_id: A, qty_received: 10 }] }));
  assert.strictEqual(r.inspections.length, 1);
  assert.strictEqual(r.inspections[0].installment_no, 1);
  assert.strictEqual(r.inspections[0].result, 'PARTIAL');
  assert.strictEqual(r.inspections[0].accepted_amount, 600);
  assert.strictEqual(r.totals.accepted, 600);
  assert.strictEqual(r.order.status, 'PARTIAL');
  assert.strictEqual(r.items[0].qty_remaining, 0);
  assert.strictEqual(ok(t.api('case.get', { case_id: cid })).case.current_step, 'S11');
});
test('รับเกินจำนวนที่เหลือไม่ได้ (นับสะสมข้ามงวด)', () => {
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: 1 }] }), 'RULE', /เกินที่เหลือ/);
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: B, qty_received: 6 }] }), 'RULE', /เกินที่เหลือ/);
});
test('รายการที่ไม่ผ่านไม่นับเป็นของที่รับ ไม่นับมูลค่า และไม่ถูกจำกัดจำนวน', () => {
  const r = ok(t.api('insp.save', { case_id: cid, items: [{ item_id: B, qty_received: 3, item_result: 'PASS' }, { item_id: A, qty_received: 4, item_result: 'FAIL', note: 'ชำรุด' }] }));
  assert.strictEqual(r.inspections[1].installment_no, 2);
  assert.strictEqual(r.inspections[1].accepted_amount, 240);
  assert.strictEqual(r.totals.accepted, 840);
  assert.strictEqual(r.items[1].qty_remaining, 2);
  assert.strictEqual(r.items[0].qty_remaining, 0);
});
test('งวด 3: รับ B ที่เหลือครบ → ผลรับครบ ใบสั่งปิด', () => {
  const r = ok(t.api('insp.save', { case_id: cid, items: [{ item_id: B, qty_received: 2 }] }));
  assert.strictEqual(r.inspections[2].result, 'FULL');
  assert.strictEqual(r.totals.accepted, 1000);
  assert.strictEqual(r.order.status, 'CLOSED');
});
test('ใบสั่งที่มีการตรวจรับแล้ว ยกเลิกไม่ได้ (กติกาเดิมยังทำงาน)', () => {
  fail(t.api('order.cancel', { case_id: cid, reason: 'ทดสอบยกเลิก' }), 'RULE', /ตรวจรับ/);
});

section('3. เบิกจ่าย');
let pay1, insp1;
test('ยอดเบิกต้องไม่เกินที่ตรวจรับ และไม่เกินงวดที่อ้างอิง', () => {
  const s = ok(t.api('insp.list', { case_id: cid }));
  insp1 = s.inspections[0].insp_id;
  fail(t.api('pay.save', { case_id: cid, insp_id: insp1, gross_amount: 700 }), 'RULE', /เกินยอดที่ตรวจรับ/);
  fail(t.api('pay.save', { case_id: cid, gross_amount: 1000.01 }), 'RULE');
  fail(t.api('pay.save', { case_id: cid, gross_amount: 100, wht_amount: 200 }), 'VALIDATION', /หัก/);
  fail(t.api('pay.save', { case_id: cid, gross_amount: 100, wht_amount: -1 }), 'VALIDATION');
  fail(t.api('pay.save', { case_id: cid, gross_amount: 100, doc_no: '=cmd' }), 'VALIDATION');
  fail(t.api('pay.save', { case_id: cid, insp_id: 'INS-9999-9999', gross_amount: 100 }), 'VALIDATION');
});
test('สร้างเบิกงวด 1: ยอดเริ่มต้น = ยอดที่ตรวจรับของงวด ยอดสุทธิ = ยอด − หัก ณ ที่จ่าย', () => {
  const r = ok(t.api('pay.save', { case_id: cid, insp_id: insp1, wht_amount: 6, vat_amount: 39.25, doc_no: 'ฎ.1', loan_ref: 'บค.5' }));
  pay1 = r.payments[0];
  assert.strictEqual(pay1.status, 'DRAFT');
  assert.strictEqual(pay1.gross_amount, 600);
  assert.strictEqual(pay1.net_amount, 594);
  assert.strictEqual(r.totals.committed, 600);
  assert.strictEqual(r.totals.payable_left, 400);
  fail(t.api('pay.save', { case_id: cid, insp_id: insp1 }), 'VALIDATION', /ไม่มียอด/);
});
test('แก้ไขได้ตอนร่าง ยอดสุทธิคำนวณใหม่', () => {
  const r = ok(t.api('pay.save', { pay_id: pay1.pay_id, gross_amount: 500, wht_amount: 5 }));
  assert.strictEqual(r.payments[0].net_amount, 495);
  assert.strictEqual(r.totals.payable_left, 500);
  ok(t.api('pay.save', { pay_id: pay1.pay_id, gross_amount: 600, wht_amount: 6, doc_no: 'ฎ.1' }));
});
test('ข้ามขั้นสถานะไม่ได้ และเปลี่ยนสถานะตามลำดับ', () => {
  fail(t.api('pay.status', { pay_id: pay1.pay_id, status: 'PAID', date: '2026-12-20' }), 'RULE');
  fail(t.api('pay.status', { pay_id: pay1.pay_id, status: 'XXX' }), 'VALIDATION');
  const r1 = ok(t.api('pay.status', { pay_id: pay1.pay_id, status: 'REQUESTED', date: '2026-12-11' }));
  assert.strictEqual(r1.payments[0].request_date, '2026-12-11');
  assert.strictEqual(ok(t.api('case.get', { case_id: cid })).case.current_step, 'S12');
  ok(t.api('pay.status', { pay_id: pay1.pay_id, status: 'APPROVED' }));
});
test('จ่ายต้องระบุวันที่ และแก้ยอดหลังอนุมัติแล้วไม่ได้', () => {
  fail(t.api('pay.status', { pay_id: pay1.pay_id, status: 'PAID' }), 'VALIDATION', /วันที่/);
  fail(t.api('pay.save', { pay_id: pay1.pay_id, gross_amount: 100 }), 'RULE', /ยังไม่อนุมัติ/);
});
test('จ่ายแล้ว: ตัดงบ (คืนยอดกัน 600 + ใช้จ่าย 600) งบไม่ถูกนับซ้ำ', () => {
  const before = bal(a.activity_id);
  assert.strictEqual(before.reserved, 1000);
  const r = ok(t.api('pay.status', { pay_id: pay1.pay_id, status: 'PAID', date: '2026-12-20' }));
  assert.strictEqual(r.payments[0].pay_date, '2026-12-20');
  assert.strictEqual(r.totals.paid, 600);
  const after = bal(a.activity_id);
  assert.strictEqual(after.reserved, 400);
  assert.strictEqual(after.spent, 600);
  assert.strictEqual(after.remaining, 100000 - 1000);
  assert.strictEqual(reserved(cid), 400);
  assert.strictEqual(ok(t.api('case.get', { case_id: cid })).dates.PAID.doc_date, '2026-12-20');
});
test('จ่ายแล้วยกเลิก/ย้อนสถานะ/แก้ซ้ำไม่ได้ และลบการตรวจรับที่ถูกอ้างอิงไม่ได้', () => {
  fail(t.api('pay.status', { pay_id: pay1.pay_id, status: 'CANCELLED' }), 'RULE', /จ่ายแล้ว/);
  fail(t.api('pay.status', { pay_id: pay1.pay_id, status: 'PAID', date: '2026-12-21' }), 'RULE');
  fail(t.api('insp.delete', { insp_id: insp1, reason: 'ทดสอบลบ' }), 'RULE', /เบิกจ่าย/);
  assert.strictEqual(bal(a.activity_id).spent, 600, 'ต้องไม่ตัดงบซ้ำ');
});
test('เบิกส่วนที่เหลือแล้วยกเลิกได้ก่อนจ่าย (ไม่กระทบงบ)', () => {
  const r = ok(t.api('pay.save', { case_id: cid, wht_amount: 4 }));
  const p2 = r.payments[1];
  assert.strictEqual(p2.gross_amount, 400);
  assert.strictEqual(p2.net_amount, 396);
  const r2 = ok(t.api('pay.status', { pay_id: p2.pay_id, status: 'CANCELLED' }));
  assert.strictEqual(r2.payments[1].status, 'CANCELLED');
  assert.strictEqual(r2.totals.payable_left, 400);
  assert.strictEqual(bal(a.activity_id).spent, 600);
  fail(t.api('pay.status', { pay_id: p2.pay_id, status: 'REQUESTED' }), 'RULE');
});
test('จ่ายส่วนที่เหลือ → ปิดงาน (Completed) และงบกันเหลือ 0 งบใช้จริง 1,000', () => {
  const r = ok(t.api('pay.save', { case_id: cid }));
  const p3 = r.payments[2];
  ['REQUESTED', 'APPROVED'].forEach(s => ok(t.api('pay.status', { pay_id: p3.pay_id, status: s })));
  const r2 = ok(t.api('pay.status', { pay_id: p3.pay_id, status: 'PAID', date: '2026-12-22' }));
  assert.strictEqual(r2.totals.paid, 1000);
  const d = ok(t.api('case.get', { case_id: cid }));
  assert.strictEqual(d.case.status, 'Completed');
  const b = bal(a.activity_id);
  assert.strictEqual(b.reserved, 0);
  assert.strictEqual(b.spent, 1000);
  assert.strictEqual(reserved(cid), 0);
});
test('งานที่ปิดแล้ว ตรวจรับ/เบิกเพิ่มไม่ได้', () => {
  fail(t.api('insp.save', { case_id: cid, items: [{ item_id: A, qty_received: 1 }] }), 'RULE');
  fail(t.api('pay.save', { case_id: cid, gross_amount: 1 }), 'RULE');
});

section('4. ลบการตรวจรับ และงบไม่พอ/ปีงบปิด');
test('ลบการตรวจรับ (ต้องมีเหตุผล) → ยอดและสถานะใบสั่งคำนวณใหม่', () => {
  const c2 = mk(ITEMS);
  const it2 = ok(t.api('insp.list', { case_id: c2 })).items.map(x => x.item_id);
  const s = ok(t.api('insp.save', { case_id: c2, items: [{ item_id: it2[0], qty_received: 10 }, { item_id: it2[1], qty_received: 5 }] }));
  assert.strictEqual(s.order.status, 'CLOSED');
  const id = s.inspections[0].insp_id;
  fail(t.api('insp.delete', { insp_id: id, reason: 'x' }), 'VALIDATION');
  fail(t.api('insp.delete', { insp_id: 'INS-9999-9999', reason: 'ลบทดสอบ' }), 'NOT_FOUND');
  const r = ok(t.api('insp.delete', { insp_id: id, reason: 'บันทึกผิดงวด' }));
  assert.strictEqual(r.inspections.length, 0);
  assert.strictEqual(r.totals.accepted, 0);
  assert.strictEqual(r.order.status, 'OPEN');
  assert.strictEqual(r.items[0].qty_remaining, 10);
  ok(t.api('insp.save', { case_id: c2, items: [{ item_id: it2[0], qty_received: 10 }] }));
});
test('เบิกจ่ายครั้งเดียวกับยอดที่ตรวจรับ ราคาต่อรองต่ำกว่า ปรับสัดส่วนตามวงเงินใบสั่ง', () => {
  const d = ok(t.api('case.save', { case: { case_type: 'BUY', title: 'ต่อรอง', purpose: 'x', activity_id: a.activity_id, method_id: method, department: 'x', requester_name: 'x' }, items: [{ description: 'โต๊ะ', quantity: 4, unit: 'ตัว', unit_price: 500 }], terms: {} }));
  const id = d.case.case_id;
  ok(t.api('case.submit', { case_id: id }));
  for (let i = 0; i < 4; i++) ok(t.api('case.decide', { case_id: id, decision: 'APPROVED', approver_name: 'ผ ' + i, decision_date: '2026-10-0' + (i + 2) }));
  ok(t.api('case.start', { case_id: id }));
  const q = ok(t.api('quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 2000, negotiated_price: 1800 }));
  ok(t.api('quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'เสนอรายเดียว' }));
  ok(t.api('order.create', { case_id: id, order_date: '2026-12-01' }));
  const it = ok(t.api('insp.list', { case_id: id })).items[0].item_id;
  const r = ok(t.api('insp.save', { case_id: id, items: [{ item_id: it, qty_received: 4 }] }));
  assert.strictEqual(r.totals.accepted, 1800);
  assert.strictEqual(r.inspections[0].result, 'FULL');
});
test('ปีงบประมาณปิดแล้วจ่ายไม่ได้ และสถานะการจ่ายไม่เปลี่ยน', () => {
  const c3 = mk([{ description: 'ของ', quantity: 1, unit: 'ชิ้น', unit_price: 1000 }]);
  const s = ok(t.api('insp.list', { case_id: c3 }));
  ok(t.api('insp.save', { case_id: c3, items: [{ item_id: s.items[0].item_id, qty_received: 1 }] }));
  const pid = ok(t.api('pay.save', { case_id: c3 })).payments.slice(-1)[0].pay_id;
  ['REQUESTED', 'APPROVED'].forEach(x => ok(t.api('pay.status', { pay_id: pid, status: x })));
  t.run(`dbUpdate_('FiscalYears', 'FY2570', { is_closed: true }, { note: 'ทดสอบ' })`);
  fail(t.api('pay.status', { pay_id: pid, status: 'PAID', date: '2026-12-23' }), 'RULE', /ปิดแล้ว/);
  const st = ok(t.api('insp.list', { case_id: c3 })).payments.slice(-1)[0];
  assert.strictEqual(st.status, 'APPROVED');
  assert.strictEqual(bal(a.activity_id).spent, 1000, 'ไม่ตัดงบเมื่อปีปิด');
  t.run(`dbUpdate_('FiscalYears', 'FY2570', { is_closed: false }, { note: 'ทดสอบ' })`);
});

section('5. ข้อมูลเก็บถูกต้อง');
test('ส่งออก/นำเข้าแล้วข้อมูลตรวจรับ-เบิกจ่ายยังอยู่ครบ และ checksum ผ่าน', () => {
  const state = t.sh.exportState();
  const t2 = boot(state);
  const s1 = ok(t.api('insp.list', { case_id: cid })), s2 = ok(t2.api('insp.list', { case_id: cid }));
  assert.deepStrictEqual(s2.totals, s1.totals);
  assert.strictEqual(s2.payments.length, s1.payments.length);
  assert.deepStrictEqual(t2.run('syncVerify_()'), []);
});
test('ตรวจรับ/เบิกจ่ายเข้ารายงานประวัติแก้ไข (Audit)', () => {
  const log = ok(t.api('audit.list', { limit: 50 }));
  const txt = JSON.stringify(log);
  assert(/Inspections|ตรวจรับ/.test(txt) && /Payments|เบิกจ่าย/.test(txt));
});

console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
process.exit(failed ? 1 : 0);

/**
 * tests/phase8-tests.js — เอกสาร: ภาษาไทย แม่แบบ ออกเลขที่ พิมพ์
 * รัน: node tests/phase8-tests.js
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
section('0. ระบบว่าง (ยังไม่มีข้อมูล) Dashboard/รายงานต้องไม่พัง');
test('dashboard.get และรายงานทุกชนิดทำงานได้เมื่อไม่มีข้อมูล', () => {
  const d = ok(t.api('dashboard.get', {}));
  assert.strictEqual(d.inv.months.length, 12);
  assert.strictEqual(d.inv.summary.low_stock, 0); assert.strictEqual(d.inv.recent.length, 0);
  assert.strictEqual(d.inv.prev_month, null);
  ok(t.api('report.types')).types.forEach(ty => { const r = ok(t.api('report.get', { type: ty.id })); assert(Array.isArray(r.rows)); assert(r.columns.length); });
});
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

section('1. เตรียมข้อมูล');
const FY = ok(t.api('dashboard.get', {})).fiscalYear;
function mk(title, items, price) {
  const d = ok(t.api('case.save', { case: { case_type: 'BUY', title, purpose: 'ใช้งาน', activity_id: a.activity_id, method_id: method, department: 'วิชาการ', requester_name: 'ครู' }, items, terms: {} }));
  const id = d.case.case_id;
  ok(t.api('case.submit', { case_id: id }));
  for (let i = 0; i < 4; i++) ok(t.api('case.decide', { case_id: id, decision: 'APPROVED', approver_name: 'ผ ' + i, decision_date: '2026-10-0' + (i + 2) }));
  ok(t.api('case.start', { case_id: id }));
  const sum = items.reduce((n, i) => n + i.quantity * i.unit_price, 0);
  const q = ok(t.api('quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: sum, negotiated_price: sum }));
  ok(t.api('quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'เสนอรายเดียว' }));
  ok(t.api('order.create', { case_id: id, order_date: '2026-12-01' }));
  return id;
}
const c1 = mk('ซื้อ "กระดาษ", หมึก', [{ description: 'กระดาษ', quantity: 10, unit: 'รีม', unit_price: 100 }]);
const c2 = mk('+HYPERLINK("x")', [{ description: 'คอม', quantity: 2, unit: 'เครื่อง', unit_price: 15000 }]);
test('ตรวจรับ + เบิกจ่าย c1 (1,000) จ่ายแล้ว; c2 ตรวจรับแล้วขอเบิก 1 งวดแล้วยกเลิก', () => {
  const it1 = ok(t.api('insp.list', { case_id: c1 })).items[0].item_id;
  ok(t.api('insp.save', { case_id: c1, inspect_date: '2026-12-10', doc_no: 'ตร.1', items: [{ item_id: it1, qty_received: 10 }] }));
  const pid = ok(t.api('pay.save', { case_id: c1, wht_amount: 10, doc_no: 'ฎ.1' })).payments[0].pay_id;
  ['REQUESTED', 'APPROVED'].forEach(x => ok(t.api('pay.status', { pay_id: pid, status: x })));
  ok(t.api('pay.status', { pay_id: pid, status: 'PAID', date: '2026-12-15' }));
  const it2 = ok(t.api('insp.list', { case_id: c2 })).items[0].item_id;
  ok(t.api('insp.save', { case_id: c2, inspect_date: '2026-12-11', items: [{ item_id: it2, qty_received: 2 }] }));
  const p2 = ok(t.api('pay.save', { case_id: c2 })).payments[0].pay_id;
  ok(t.api('pay.status', { pay_id: p2, status: 'CANCELLED' }));
});
test('ขึ้นทะเบียนของจาก c1/c2 (วัสดุ + ครุภัณฑ์) และมีรับ-จ่ายวัสดุ', () => {
  const pend = ok(t.api('inv.pending')).lines;
  const g = (cid) => pend.find(l => l.case_id === cid);
  ok(t.api('inv.register', { lines: [{ ii_id: g(c1).ii_id, kind: 'STOCK', name: 'กระดาษ', unit: 'รีม', category: 'วัสดุสำนักงาน' },
    { ii_id: g(c2).ii_id, kind: 'ASSET', codes: ['PC-1', 'PC-2'], category: 'ครุภัณฑ์คอมพิวเตอร์', location: 'ห้องคอม' }] }));
  const sid = ok(t.api('stock.list')).items[0].stock_id;
  ok(t.api('stock.move', { stock_id: sid, move_type: 'ISSUE', qty: 4, move_date: '2026-12-12', issued_to: 'ครู ก' }));
  ok(t.api('resource.update', { resource: 'stockItems', id: sid, data: { min_stock: 6 } }));
});

section('2. รายงาน');
test('ทะเบียนคุมจัดซื้อจัดจ้าง: แถว ผลรวม ผู้ขาย ยอดจ่าย', () => {
  const r = ok(t.api('report.get', { type: 'PROCUREMENT', fy_id: FY.fy_id }));
  assert.strictEqual(r.rows.length, 2);
  const x = r.rows.find(z => z.case_id === c1);
  assert.strictEqual(x.vendor, 'ร้านทดสอบ'); assert.strictEqual(x.order_amount, 1000); assert.strictEqual(x.paid, 1000); assert.strictEqual(x.status, 'เสร็จสิ้น');
  assert.strictEqual(r.totals.order_amount, 31000); assert.strictEqual(r.totals.paid, 1000);
  assert.strictEqual(r.subtitle, 'ปีงบประมาณ ' + FY.be_year);
});
test('สรุปงบ: รวมตรงกับหน้างบประมาณ และ = ใช้จ่ายจริง 1,000', () => {
  const r = ok(t.api('report.get', { type: 'BUDGET', fy_id: FY.fy_id }));
  const ov = ok(t.api('budget.overview', { fy_id: FY.fy_id }));
  assert.strictEqual(r.totals.total, ov.totals.total); assert.strictEqual(r.totals.spent, ov.totals.spent); assert.strictEqual(r.totals.spent, 1000);
  assert.strictEqual(r.totals.reserved, 30000);
  assert.strictEqual(r.totals.remaining, 500000 - 1000 - 30000);
});
test('สรุปเบิกจ่าย: ไม่รวมรายการยกเลิกในยอดรวม', () => {
  const r = ok(t.api('report.get', { type: 'PAYMENTS', fy_id: FY.fy_id }));
  assert.strictEqual(r.rows.length, 2);
  assert.strictEqual(r.totals.gross, 1000); assert.strictEqual(r.totals.wht, 10); assert.strictEqual(r.totals.net, 990);
});
test('วัสดุคงเหลือ/รับ-จ่าย/ครุภัณฑ์/ผลตรวจประจำปี', () => {
  const s = ok(t.api('report.get', { type: 'STOCK' }));
  assert.strictEqual(s.rows[0].balance, 6); assert.strictEqual(s.rows[0].state, 'ใกล้หมด');
  const m = ok(t.api('report.get', { type: 'STOCK_MOVES', fy_id: FY.fy_id }));
  assert.deepStrictEqual(m.rows.map(z => z.type), ['รับ', 'จ่าย']);
  const a = ok(t.api('report.get', { type: 'ASSETS' }));
  assert.strictEqual(a.rows.length, 2); assert.strictEqual(a.totals.cost, 30000);
  const ck = ok(t.api('report.get', { type: 'ASSET_CHECK', fy_id: FY.fy_id }));
  assert(ck.rows.every(z => z.result === 'ยังไม่ตรวจ'));
  const id = ok(t.api('asset.list')).items[0].asset_id;
  ok(t.api('asset.check', { asset_id: id, result: 'FOUND', check_date: '2026-12-16' }));
  assert.strictEqual(ok(t.api('report.get', { type: 'ASSET_CHECK', fy_id: FY.fy_id })).rows.filter(z => z.result === 'พบ').length, 1);
});
test('ชนิดรายงานผิด → VALIDATION', () => fail(t.api('report.get', { type: 'XYZ' }), 'VALIDATION'));

section('3. CSV');
test('CSV: BOM, หัวตาราง, ใส่ " ครอบข้อความที่มี , หรือ ", ป้องกันสูตร, เงิน 2 ตำแหน่ง, แถวรวม', () => {
  const r = ok(t.api('report.csv', { type: 'PROCUREMENT', fy_id: FY.fy_id }));
  assert(r.csv.startsWith('\uFEFFเลขที่แฟ้ม,เรื่อง'));
  assert(r.csv.includes('"ซื้อ ""กระดาษ"", หมึก"'));
  assert(r.csv.includes("'+HYPERLINK"), 'ต้องกันสูตร');
  assert(!/(^|,)\+HYPERLINK/m.test(r.csv));
  assert(r.csv.includes('1000.00'));
  assert(/\r\nรวม,/.test(r.csv));
  assert(/\.csv$/.test(r.filename));
});

section('4. Dashboard');
test('KPI/กราฟ/ตารางล่าสุดคำนวณจากข้อมูลจริง', () => {
  const d = ok(t.api('dashboard.get', {}));
  assert.strictEqual(d.inv.summary.low_stock, 1); assert.strictEqual(d.inv.summary.assets.total, 2);
  const dec = d.inv.months.find(m => m.key === '2026-12');
  assert.strictEqual(dec.receive, 1); assert.strictEqual(dec.issue, 1);
  assert.strictEqual(d.inv.months.reduce((n, m) => n + m.receive + m.issue, 0), 2);
  assert.deepStrictEqual(d.inv.by_count.map(x => x.label).sort(), ['วัสดุสำนักงาน', 'ครุภัณฑ์คอมพิวเตอร์'].sort());
  assert.strictEqual(d.inv.by_value[0].value, 30000);
  assert(d.inv.recent.length <= 8 && d.inv.recent.length === 4);
  assert(d.inv.recent[0].when >= d.inv.recent[d.inv.recent.length - 1].when);
  assert.strictEqual(d.inv.pending_register, 0);
});

console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
process.exit(failed ? 1 : 0);

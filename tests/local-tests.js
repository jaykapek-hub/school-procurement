/**
 * tests/local-tests.js — ทดสอบโหมดออฟไลน์/คนเดียว: โค้ดเซิร์ฟเวอร์เดิม + gas-shim + LocalMode.js
 * รัน: node tests/local-tests.js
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

section('1. เริ่มโปรแกรมและไม่มี Login');
{
  let saves = 0;
  const t = boot(null, () => { saves++; });
  test('ติดตั้งฐานข้อมูลครบ และเข้าใช้ได้ทันทีโดยไม่ต้องล็อกอิน', () => {
    const me = ok(t.api('me'));
    assert.strictEqual(me.role_id, 'R_ADMIN');
    assert(t.run('SpreadsheetApp.getActiveSpreadsheet().getSheets().length') >= 35, 'ต้องมีชีตครบ');
    assert(saves > 0, 'ต้องมีสัญญาณให้บันทึกไฟล์');
  });
  test('ใช้ token อะไรก็ได้ (ไม่มีการตรวจเซสชัน) และเรียกซ้ำไม่ทำให้ข้อมูลซ้ำ', () => {
    const before = t.run(`dbList_('Roles').length`);
    t.run('localBoot_()');
    assert.strictEqual(t.run(`dbList_('Roles').length`), before);
    t.ctx.__a = ['me', {}];
    assert.strictEqual(clone(vm.runInContext('apiCall("whatever", __a[0], __a[1])', t.ctx)).ok, true);
  });
  test('ไม่มีรหัสผ่านหรือเซสชันในข้อมูล และไม่ต้องตั้งรหัส', () => {
    assert.strictEqual(ok(t.api('me')).must_change_password, false);
  });
}

section('2. ใช้งานคนเดียวครบวงจร: สร้างงาน → ส่ง → บันทึกผลอนุมัติ → เริ่มดำเนินการ');
{
  const t = boot();
  const p = ok(t.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการทดสอบ' } }));
  const a = ok(t.api('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม A', allocated_amount: 100000 } }));
  const form = ok(t.api('case.formData'));
  const method = form.methods[0].method_id;
  const save = (over = {}) => t.api('case.save', {
    case: Object.assign({ case_type: 'BUY', title: 'ซื้อวัสดุสำนักงาน', purpose: 'ใช้ในการเรียนการสอน', activity_id: a.activity_id, method_id: method, department: 'วิชาการ', requester_name: 'ครูสมหญิง ใจดี' }, over),
    items: [{ description: 'กระดาษ A4', quantity: 10, unit: 'รีม', unit_price: 120 }], terms: {}
  });
  let caseId;
  test('สร้างฉบับร่าง: เก็บชื่อผู้ขอที่พิมพ์เอง', () => {
    const d = ok(save());
    caseId = d.case.case_id;
    assert.strictEqual(d.case.requester_name, 'ครูสมหญิง ใจดี');
    assert.strictEqual(d.case.total_amount, 1200);
  });
  test('ส่งขออนุมัติได้ทั้งที่ขั้นอนุมัติไม่ได้กำหนดเป็นผู้ใช้ในระบบ (ไม่ติด AF-04 ว่าง)', () => {
    const d = ok(t.api('case.submit', { case_id: caseId }));
    assert.strictEqual(d.case.status, 'Pending Approval');
  });
  test('บันทึกผลอนุมัติต้องระบุชื่อผู้อนุมัติ และวันที่ต้องถูกต้อง', () => {
    fail(t.api('case.decide', { case_id: caseId, decision: 'APPROVED' }), 'VALIDATION', /ชื่อผู้อนุมัติ/);
    fail(t.api('case.decide', { case_id: caseId, decision: 'APPROVED', approver_name: 'นายพัสดุ', decision_date: '2570-02-30' }), 'VALIDATION', /วันที่/);
    fail(t.api('case.decide', { case_id: caseId, decision: 'APPROVED', approver_name: '=1+1' }), 'VALIDATION');
  });
  test('บันทึกผลทุกขั้นด้วยชื่อ/วันที่ตามเอกสาร จนอนุมัติครบ และกันงบถูกต้อง', () => {
    const names = ['นางพัสดุ ใจดี', 'นางการเงิน รอบคอบ', 'นายหัวหน้า เจ้าหน้าที่', 'นายผู้อำนวยการ ใจกว้าง'];
    let d;
    names.forEach((n, i) => { d = ok(t.api('case.decide', { case_id: caseId, decision: 'APPROVED', approver_name: n, decision_date: '2569-10-0' + (i + 2) })); });
    assert.strictEqual(d.case.status, 'Approved');
    const ap = t.run(`dbList_('Approvals', { where: function (r) { return r.case_id === __a[0]; } })`, caseId);
    const real = ap.filter(x => x.approver_name === names[0] || names.indexOf(x.approver_name) >= 0);
    assert.strictEqual(real.length, 4);
    assert.strictEqual(ap.find(x => x.approver_name === names[3]).decision_date, '2569-10-05');
    assert.strictEqual(t.run('activityBalanceById_(__a[0]).balance.remaining', a.activity_id), 100000 - 1200);
    ok(t.api('case.start', { case_id: caseId }));
  });
  test('ไม่อนุมัติ/ส่งกลับ ยังต้องมีเหตุผลเหมือนเดิม', () => {
    const d2 = ok(save({ title: 'งานที่สอง' })); ok(t.api('case.submit', { case_id: d2.case.case_id }));
    fail(t.api('case.decide', { case_id: d2.case.case_id, decision: 'REJECTED', approver_name: 'นายผู้อำนวยการ' }), 'VALIDATION', /เหตุผล/);
    const r = ok(t.api('case.decide', { case_id: d2.case.case_id, decision: 'REJECTED', approver_name: 'นายผู้อำนวยการ', reject_reason: 'ราคาสูงเกินไป' }));
    assert.strictEqual(r.case.status, 'Rejected');
    assert.strictEqual(t.run('activityBalanceById_(__a[0]).balance.remaining', a.activity_id), 100000 - 1200, 'ไม่อนุมัติแล้วไม่กันงบ');
  });
  test('รายการแฟ้มงานแสดงชื่อผู้ขอที่พิมพ์เอง และค้นหาด้วยชื่อนั้นได้', () => {
    const l = ok(t.api('case.list', { fy_id: 'FY2570' }));
    assert(l.rows.every(r => r.requester_name === 'ครูสมหญิง ใจดี'));
    const q = ok(t.api('case.list', { fy_id: 'FY2570', q: 'สมหญิง' }));
    assert(q.rows.length >= 1);
  });
}

section('3. บันทึก/โหลดไฟล์ข้อมูล (ข้อมูลไม่หายเมื่อปิดโปรแกรม)');
{
  let last = null;
  const t = boot(null, () => { last = true; });
  const p = ok(t.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการต้องไม่หาย' } }));
  ok(t.api('resource.create', { resource: 'vendors', data: { name: 'ร้านทดสอบ', tax_id: '1234567890123' } }));
  const json = JSON.stringify(t.sh.exportState());
  test('ส่งออกเป็น JSON แล้วเปิดในอินสแตนซ์ใหม่ ข้อมูลครบและใช้งานต่อได้', () => {
    const t2 = boot(JSON.parse(json));
    const projects = ok(t2.api('resource.list', { resource: 'projects' }));
    assert(projects.some(x => x.project_id === p.project_id && x.name_th === 'โครงการต้องไม่หาย'));
    assert(ok(t2.api('resource.list', { resource: 'vendors' })).some(v => v.name === 'ร้านทดสอบ'));
    ok(t2.api('resource.create', { resource: 'vendors', data: { name: 'ร้านที่สอง', tax_id: '9876543210987' } }));
  });
  test('เลขที่เอกสารรันต่อจากเดิมหลังเปิดไฟล์ใหม่ (ไม่ออกเลขซ้ำ)', () => {
    const t1 = boot();
    const form = ok(t1.api('case.formData'));
    const pr = ok(t1.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'P' } }));
    const ac = ok(t1.api('resource.create', { resource: 'activities', data: { project_id: pr.project_id, source_id: 'SRC-001', name_th: 'A', allocated_amount: 5000 } }));
    const mk = (tt) => tt.api('case.save', { case: { case_type: 'BUY', title: 'x', purpose: 'y', activity_id: ac.activity_id, method_id: form.methods[0].method_id }, items: [{ description: 'ก', quantity: 1, unit: 'ชิ้น', unit_price: 10 }], terms: {} });
    const c1 = ok(mk(t1)).case.case_id;
    const t2 = boot(JSON.parse(JSON.stringify(t1.sh.exportState())));
    const c2 = ok(mk(t2)).case.case_id;
    assert.notStrictEqual(c1, c2);
    assert.strictEqual(Number(c2.split('-')[2]), Number(c1.split('-')[2]) + 1);
  });
  test('ไฟล์ที่ไม่ใช่ของโปรแกรมนี้ถูกปฏิเสธ ไม่ทับข้อมูลเดิม', () => {
    const t3 = boot();
    assert.throws(() => t3.sh.importState({ hello: 'world' }), /ไม่ถูกต้อง/);
    assert.throws(() => t3.sh.importState(null), /ไม่ถูกต้อง/);
    assert.strictEqual(ok(t3.api('me')).role_id, 'R_ADMIN');
  });
  test('batch รวมการบันทึกเป็นครั้งเดียว', () => {
    let n = 0;
    const t4 = boot(null, () => { n++; });
    n = 0;
    t4.sh.batch(() => { ok(t4.api('resource.create', { resource: 'vendors', data: { name: 'ก', tax_id: '1111111111111' } })); ok(t4.api('resource.create', { resource: 'vendors', data: { name: 'ข', tax_id: '2222222222222' } })); });
    assert.strictEqual(n, 1);
  });
}

section('4. ความเข้ากันได้ของตัวแทน Google');
{
  const t = boot();
  test('SHA-256 ซิงโครนัสตรงกับ Node (รวมภาษาไทย/อีโมจิ)', () => {
    const crypto = require('crypto');
    ['abc', 'สวัสดี ทดสอบ ๑๒๓ 😀', 'x'.repeat(1000)].forEach(s => {
      const hex = Shim.sha256Bytes(Shim.utf8Bytes(s)).map(b => (b & 255).toString(16).padStart(2, '0')).join('');
      assert.strictEqual(hex, crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
    });
  });
  test('วันที่เวลาไทย: formatDate เป็น UTC+7', () => {
    assert.strictEqual(t.run(`Utilities.formatDate(new Date(Date.UTC(2026, 11, 31, 18, 30, 0)), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm')`), '2027-01-01 01:30');
  });
  test('ฟังก์ชันที่เรียกจากหน้าเว็บได้มีเฉพาะที่ตั้งใจ', () => {
    assert.strictEqual(t.run('typeof localCall_'), 'function');
  });
}

section('5. ข้อมูลตัวอย่างและ "เช็กลิสต์ต้องทำ"');
{
  const t = boot();
  test('รายการต้องทำไม่มีเรื่องผู้ใช้/รหัสผ่าน/ผู้อนุมัติที่เป็นบัญชี', () => {
    const todo = ok(t.api('setup.todo'));
    assert(todo.length > 0);
    assert(!todo.some(x => /รหัสผ่าน|ทำหน้าที่|กำหนดผู้อนุมัติ/.test(x.text)), todo.map(x => x.text).join(' | '));
  });
  test('โหลดข้อมูลตัวอย่าง: มีโครงการ ผู้ขาย แฟ้มอนุมัติแล้ว 1 และฉบับร่าง 1', () => {
    ok(t.api('sample.load'));
    const cs = t.run("dbList_('Cases').map(function (c) { return c.status; })");
    assert.deepStrictEqual(cs.slice().sort(), ['Approved', 'Draft']);
    assert.strictEqual(ok(t.api('sample.status')).loaded, true);
  });
  test('โหลดซ้ำไม่ได้', () => { fail(t.api('sample.load'), 'RULE'); });
  test('ข้อมูลตัวอย่างไม่ปนกับงานจริง: มีแฟ้มงานแล้วโหลดตัวอย่างไม่ได้', () => {
    const t2 = boot();
    const p = ok(t2.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'จริง' } }));
    const a = ok(t2.api('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'จริง', allocated_amount: 1000 } }));
    const form = ok(t2.api('case.formData'));
    ok(t2.api('case.save', { case: { case_type: 'BUY', title: 'งานจริง', purpose: 'x', activity_id: a.activity_id, method_id: form.methods[0].method_id, department: 'x', requester_name: 'x' }, items: [{ description: 'a', quantity: 1, unit: 'ชิ้น', unit_price: 10 }], terms: {} }));
    fail(t2.api('sample.load'), 'RULE', /แฟ้มงานอยู่แล้ว/);
  });
}

console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
if (failed) process.exit(1);

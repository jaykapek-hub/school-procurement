/**
 * tests/phase4-tests.js — ชุดทดสอบ Phase 4 (รันด้วย Node: node tests/phase4-tests.js)
 * ทดสอบ Cases.gs, CaseWork.gs: แฟ้มงาน อนุมัติ กันงบ กรรมการ ใบเสนอราคา ใบสั่ง สิทธิ์
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { buildContext, ALL_FILES, SERVER } = require('./mock');

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; failures.push({ name, e }); console.log('  ✗ ' + name + '\n      ' + String(e.message).split('\n').join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

// ---------------------------------------------------------------- ตัวช่วย
function boot(extra = {}) {
  const opts = Object.assign({ files: ALL_FILES }, extra);
  const c = buildContext(opts);
  c.__opts = opts;
  c.__run('setupDatabase()');   // รันในนามเจ้าของ (owner@school.example เป็นผู้ดูแลระบบคนแรก)
  c.__run(`dbUpdate_('Users', 'owner@school.example', { username: 'owner' })`);
  c.__run(`userSetPassword_('owner@school.example', '${PW}', { mustChange: false })`);
  opts.email = '';              // จากนี้ทำตัวเป็นผู้เข้าชมเว็บ (ไม่มีอีเมลจาก Session)
  return c;
}
function call(c, src, ...args) { c.__a = args; return clone(c.__run(src)); }
function api(c, token, action, payload) { c.__a = [token, action, payload || {}]; return clone(c.__run('apiCall(__a[0], __a[1], __a[2])')); }
function expectErr(c, src, code, re, ...args) {
  c.__a = args;
  let err = null;
  try { c.__run(src); } catch (e) { err = e; }
  assert(err, 'ควรเกิดข้อผิดพลาด: ' + src);
  assert.strictEqual(err.code, code, `code=${err.code} msg=${err.message}`);
  if (re) assert(re.test(err.message), 'ข้อความ: ' + err.message);
}
function ok(res) { assert.strictEqual(res.ok, true, 'ควรสำเร็จ: ' + JSON.stringify(res)); return res.data; }
function fail(res, code, re) {
  assert.strictEqual(res.ok, false, 'ควรล้มเหลว');
  assert.strictEqual(res.code, code, `code=${res.code} msg=${res.message}`);
  if (re) assert(re.test(res.message), 'ข้อความ: ' + res.message);
}
function rows(c, table) { return clone(c.__run(`dbList_(${JSON.stringify(table)}, {includeDeleted:true}).map(dbPublic_)`)); }
function auditRows(c) { return rows(c, 'AuditLog'); }

const PW = 'Test-pass-1234';
function unameOf(email) { return email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '-'); }
function login(c, email) {
  return ok(api(c, null, 'auth.login', { username: unameOf(email), password: PW })).token;
}
function addUser(c, email, role, extra = {}) {
  const u = call(c, `dbInsert_('Users', __a[0])`, Object.assign({ user_id: email, username: unameOf(email), display_name: 'ผู้ใช้ ' + email, role_id: role }, extra));
  call(c, `userSetPassword_(__a[0], __a[1], { mustChange: false })`, email, PW);
  return u;
}
const ADMIN = 'owner@school.example';
function world() {
  const c = boot();
  addUser(c, 'director@gmail.com', 'R_DIRECTOR');
  addUser(c, 'proc@gmail.com', 'R_PROCUREMENT');
  addUser(c, 'fin@gmail.com', 'R_FINANCE');
  addUser(c, 'staff@gmail.com', 'R_STAFF');
  c.t = {
    admin: login(c, ADMIN), director: login(c, 'director@gmail.com'), proc: login(c, 'proc@gmail.com'),
    fin: login(c, 'fin@gmail.com'), staff: login(c, 'staff@gmail.com')
  };
  return c;
}
function mkBudget(c, alloc = 100000) {
  const p = ok(api(c, c.t.admin, 'resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการทดสอบ' } }));
  const a = ok(api(c, c.t.admin, 'resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม A', allocated_amount: alloc } }));
  return { p, a };
}


// ---------------------------------------------------------------- fixture ของ Phase 4
function world4() {
  const c = world();
  addUser(c, 'head@gmail.com', 'R_FINANCE', { display_name: 'หัวหน้าเจ้าหน้าที่' });
  c.t.head = login(c, 'head@gmail.com');
  ok(api(c, c.t.admin, 'resource.update', { resource: 'approvalFlows', id: 'AF-04', data: { approver_ref: 'head@gmail.com' } }));
  c.b = mkBudget(c, 100000);
  c.form = ok(api(c, c.t.staff, 'case.formData'));
  c.method = c.form.methods[0].method_id;
  return c;
}
const ITEMS = [
  { description: 'กระดาษ A4', quantity: 10, unit: 'รีม', unit_price: 120 },
  { description: 'ปากกา', quantity: 20, unit: 'ด้าม', unit_price: 15.5 }
];
function mk(c, token, over = {}, items = ITEMS, terms) {
  const body = {
    case: Object.assign({ case_type: 'BUY', title: 'ซื้อวัสดุสำนักงาน', purpose: 'ใช้ในการเรียนการสอน', activity_id: c.b.a.activity_id, method_id: c.method, department: 'วิชาการ' }, over.case || {}),
    items, terms: terms || {}
  };
  if (over.case_id) body.case_id = over.case_id;
  if (over.expectedUpdatedAt) body.expectedUpdatedAt = over.expectedUpdatedAt;
  return api(c, token, 'case.save', body);
}
function fullApprove(c, caseId) {
  ok(api(c, c.t.proc, 'case.decide', { case_id: caseId, decision: 'APPROVED' }));
  ok(api(c, c.t.fin, 'case.decide', { case_id: caseId, decision: 'APPROVED' }));
  ok(api(c, c.t.head, 'case.decide', { case_id: caseId, decision: 'APPROVED' }));
  return ok(api(c, c.t.director, 'case.decide', { case_id: caseId, decision: 'APPROVED', comment: 'อนุมัติ' }));
}
function approved(c, over, items, terms) {
  const d = ok(mk(c, c.t.staff, over, items, terms));
  ok(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }));
  return fullApprove(c, d.case.case_id);
}
function inProgress(c, over, items, terms) {
  const d = approved(c, over, items, terms);
  return ok(api(c, c.t.proc, 'case.start', { case_id: d.case.case_id }));
}
const remaining = (c, id) => call(c, 'activityBalanceById_(__a[0]).balance.remaining', id);
const reserved = (c, id) => call(c, 'reservedNetForCase_(__a[0])', id);

// ================================================================ 1. โครงสร้างและค่าเริ่มต้น
section('1. โครงสร้าง Phase 4 / ค่าตั้งต้น');
{
  const c = world4();
  test('CaseTerms มีช่องขอบเขตงาน/เงื่อนไขตรวจรับ และ Cases มีเหตุผลยกเลิก', () => {
    assert(call(c, "getFullColumns_(getTableDef_('CaseTerms')).some(x=>x.name==='scope_of_work')"));
    assert(call(c, "getFullColumns_(getTableDef_('CaseTerms')).some(x=>x.name==='acceptance_terms')"));
    assert(call(c, "getFullColumns_(getTableDef_('Cases')).some(x=>x.name==='cancel_reason')"));
    assert(call(c, 'SCHEMA_VERSION') >= 3);
  });
  test('มีค่าตั้ง workflow.allow_self_approval = false', () => {
    assert.strictEqual(call(c, "cfgBool_('workflow.allow_self_approval', true)"), false);
  });
  test('อัปเกรดฐานข้อมูลเดิม: setupDatabase เติมคีย์ตั้งค่าที่ขาด โดยไม่ทับค่าที่แก้ไว้', () => {
    ok(api(c, c.t.admin, 'resource.update', { resource: 'settings', id: 'terms.delivery_days', data: { value: '7' } }));
    const sh = c.__ss.getSheetByName('Settings');
    const hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const keyCol = hdr.indexOf('key') + 1;
    const data = sh.getRange(2, keyCol, sh.getLastRow() - 1, 1).getValues();
    const idx = data.findIndex(r => r[0] === 'workflow.allow_self_approval');
    assert(idx >= 0);
    sh.getRange(idx + 2, 1, 1, hdr.length).clearContent();
    c.__run('dbInvalidate_()');
    assert.strictEqual(call(c, "dbGet_('Settings','workflow.allow_self_approval')"), null);
    c.__opts.email = ADMIN; c.__run('setupDatabase()'); c.__opts.email = '';
    c.__run('dbInvalidate_()');
    assert(call(c, "dbGet_('Settings','workflow.allow_self_approval')"));
    assert.strictEqual(call(c, "dbGet_('Settings','terms.delivery_days').value"), '7');
  });
}

// ================================================================ 2. ฟอร์มและการบันทึกฉบับร่าง
section('2. ฟอร์ม / บันทึกฉบับร่าง');
{
  const c = world4();
  test('ฟอร์ม: ครูไม่เห็นยอดงบ ผู้ดูแลเห็น และมีค่าเริ่มต้นจากตั้งค่า', () => {
    const f = ok(api(c, c.t.staff, 'case.formData'));
    assert.strictEqual(f.can_see_budget, false);
    assert(f.activities.length === 1 && f.activities[0].remaining === undefined);
    const fa = ok(api(c, c.t.admin, 'case.formData'));
    assert.strictEqual(fa.activities[0].remaining, 100000);
    assert.strictEqual(f.term_defaults.wht_rate, 1);
    assert.strictEqual(f.term_defaults.vat_rate, null);
    assert(f.methods.length >= 1 && f.vendors.length === 0);
  });
  test('สร้างฉบับร่าง: รหัสรายปี ยอดรวม ผู้ขอเป็นผู้สร้าง วันที่เริ่มคำขอ', () => {
    const d = ok(mk(c, c.t.staff));
    assert(/^CASE-2570-0001$/.test(d.case.case_id), d.case.case_id);
    assert.strictEqual(d.case.total_amount, 1510);
    assert.strictEqual(d.case.status, 'Draft');
    assert.strictEqual(d.case.requester_user_id, 'staff@gmail.com');
    assert.strictEqual(d.items.length, 2);
    assert.strictEqual(d.items[1].line_total, 310);
    assert.strictEqual(d.dates.REQ_START.doc_date, call(c, 'todayIso_()'));
    assert.strictEqual(d.case.fy_id, 'FY2570');
    assert(d.case.project_id);
  });
  test('ครูระบุผู้ขอเป็นคนอื่นไม่ได้ แต่เจ้าหน้าที่พัสดุยื่นแทนได้', () => {
    fail(mk(c, c.t.staff, { case: { requester_user_id: 'proc@gmail.com' } }), 'FORBIDDEN');
    const d = ok(mk(c, c.t.proc, { case: { requester_user_id: 'staff@gmail.com' } }));
    assert.strictEqual(d.case.requester_user_id, 'staff@gmail.com');
  });
  test('ตรวจข้อมูล: ไม่มีชื่อ/จำนวนติดลบ/หน่วยว่าง/ชนิดงานผิด/ข้อความขึ้นต้น =', () => {
    fail(mk(c, c.t.staff, { case: { title: '' } }), 'VALIDATION');
    fail(mk(c, c.t.staff, { case: { title: '=HYPERLINK("x")' } }), 'VALIDATION');
    fail(mk(c, c.t.staff, { case: { case_type: 'XX' } }), 'VALIDATION');
    fail(mk(c, c.t.staff, {}, [{ description: 'ก', quantity: -1, unit: 'ชิ้น', unit_price: 5 }]), 'VALIDATION', /จำนวน/);
    fail(mk(c, c.t.staff, {}, [{ description: 'ก', quantity: 1, unit: '', unit_price: 5 }]), 'VALIDATION', /หน่วยนับ/);
    fail(mk(c, c.t.staff, {}, [{ description: 'ก', quantity: 1, unit: 'ชิ้น', unit_price: -5 }]), 'VALIDATION');
    fail(mk(c, c.t.staff, { case: { method_id: 'NOPE' } }), 'VALIDATION');
    fail(mk(c, c.t.staff, { case: { activity_id: 'ACT-9999' } }), 'VALIDATION');
    fail(mk(c, c.t.staff, {}, ITEMS, { vat_rate: 150 }), 'VALIDATION');
  });
  test('แถวรายการว่างถูกข้าม และไม่มีรายการเลยก็บันทึกร่างได้', () => {
    const d = ok(mk(c, c.t.staff, {}, [{}, { description: 'ก', quantity: 2, unit: 'ชิ้น', unit_price: 10 }, { description: '', unit_price: '' }]));
    assert.strictEqual(d.items.length, 1);
    const e = ok(mk(c, c.t.staff, {}, []));
    assert.strictEqual(e.case.total_amount, 0);
    assert(e.submit_problems.length > 0);
  });
  test('แก้ฉบับร่าง: ลดรายการแล้วแถวส่วนเกินถูกซ่อน ยอดรวมใหม่ และตรวจการแก้ไขซ้อน', () => {
    const d = ok(mk(c, c.t.staff));
    const one = ok(mk(c, c.t.staff, { case_id: d.case.case_id }, [ITEMS[0]]));
    assert.strictEqual(one.items.length, 1);
    assert.strictEqual(one.case.total_amount, 1200);
    const stale = d.case.updated_at;
    c.__offsetMs += 5000;
    ok(mk(c, c.t.staff, { case_id: d.case.case_id, case: { title: 'ชื่อใหม่' } }, [ITEMS[0]]));
    fail(mk(c, c.t.staff, { case_id: d.case.case_id, expectedUpdatedAt: stale }, [ITEMS[0]]), 'CONFLICT');
    const hidden = rows(c, 'CaseItems').filter(r => r.case_id === d.case.case_id && r.is_deleted === true);
    assert.strictEqual(hidden.length, 1);
  });
  test('จำค่าล่าสุด: ฝ่าย วิธีจัดซื้อ แหล่งงบ หน่วยนับ และเงื่อนไขกลับมาเป็นค่าเริ่มต้น', () => {
    ok(mk(c, c.t.staff, { case: { department: 'กิจการนักเรียน' } }, ITEMS, { delivery_days: 9, wht_enabled: true, wht_rate: 3, delivery_place: 'ห้องพัสดุ' }));
    const f = ok(api(c, c.t.staff, 'case.formData'));
    assert.strictEqual(f.prefs.department, 'กิจการนักเรียน');
    assert.strictEqual(f.prefs.unit, 'ด้าม');
    assert.strictEqual(f.prefs.source_id, 'SRC-001');
    assert.strictEqual(f.term_defaults.delivery_days, 9);
    assert.strictEqual(f.term_defaults.wht_enabled, true);
    assert.strictEqual(f.term_defaults.wht_rate, 3);
    assert.strictEqual(f.term_defaults.delivery_place, 'ห้องพัสดุ');
    const other = ok(api(c, c.t.proc, 'case.formData'));
    assert.strictEqual(other.term_defaults.delivery_days, 1, 'ค่าที่จำเป็นของแต่ละคน ไม่ปนกัน');
  });
  test('ปีงบที่ปิดแล้วสร้างแฟ้มไม่ได้', () => {
    call(c, "dbUpdate_('FiscalYears','FY2570',{is_closed:true})");
    fail(mk(c, c.t.staff), 'RULE', /ปิดแล้ว/);
    call(c, "dbUpdate_('FiscalYears','FY2570',{is_closed:false})");
  });
}

// ================================================================ 3. ส่งขออนุมัติ
section('3. ส่งขออนุมัติ');
{
  const c = world4();
  test('ส่งไม่ได้: ไม่มีรายการ / ไม่มีกิจกรรม / ไม่มีเหตุผล', () => {
    const e = ok(mk(c, c.t.staff, {}, []));
    const r = api(c, c.t.staff, 'case.submit', { case_id: e.case.case_id });
    fail(r, 'VALIDATION', /ส่งขออนุมัติไม่ได้/);
    assert(r.details.problems.some(x => /รายการ/.test(x)));
    const n = ok(mk(c, c.t.staff, { case: { activity_id: '', purpose: '' } }));
    const r2 = api(c, c.t.staff, 'case.submit', { case_id: n.case.case_id });
    fail(r2, 'VALIDATION');
    assert(r2.details.problems.some(x => /กิจกรรม/.test(x)) && r2.details.problems.some(x => /เหตุผล/.test(x)));
  });
  test('งบไม่พอ: ครูเห็นข้อความไม่มีตัวเลขงบ ส่วนผู้มีสิทธิ์ดูงบเห็นตัวเลข', () => {
    const d = ok(mk(c, c.t.staff, {}, [{ description: 'ใหญ่', quantity: 1, unit: 'งาน', unit_price: 150000 }]));
    const r = api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id });
    fail(r, 'VALIDATION', /งบคงเหลือ/);
    assert(!/100,000/.test(r.message + JSON.stringify(r.details)), 'ครูต้องไม่เห็นยอดงบ');
    const r2 = api(c, c.t.proc, 'case.submit', { case_id: d.case.case_id });   // พัสดุส่งแทนได้ และมีสิทธิ์ดูงบ
    fail(r2, 'VALIDATION', /คงเหลือ 100,000\.00/);
  });
  test('ขั้นอนุมัติแบบ USER ที่ยังไม่กำหนดผู้อนุมัติ ทำให้ส่งไม่ได้', () => {
    ok(api(c, c.t.admin, 'resource.update', { resource: 'approvalFlows', id: 'AF-04', data: { approver_ref: '' } }));
    const d = ok(mk(c, c.t.staff));
    fail(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }), 'VALIDATION', /ยังไม่ได้กำหนดผู้อนุมัติ/);
    ok(api(c, c.t.admin, 'resource.update', { resource: 'approvalFlows', id: 'AF-04', data: { approver_ref: 'head@gmail.com' } }));
  });
  test('วิธีจัดซื้อที่ยืนยันแล้วและมีวงเงิน: เกินช่วงส่งไม่ได้ / ยังไม่ยืนยัน = เตือนเท่านั้น', () => {
    const d = ok(mk(c, c.t.staff));
    assert(d.warnings.some(w => /ยังไม่ได้ยืนยัน/.test(w)), 'ต้องเตือนว่ายังไม่ได้ยืนยันวิธี');
    call(c, "dbUpdate_('ProcurementMethods', __a[0], {max_amount: 1000, is_verified: true})", c.method);
    const d2 = ok(api(c, c.t.staff, 'case.get', { case_id: d.case.case_id }));
    assert(d2.submit_problems.some(x => /เกินวงเงินสูงสุด/.test(x)));
    fail(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }), 'VALIDATION', /เกินวงเงินสูงสุด/);
    call(c, "dbUpdate_('ProcurementMethods', __a[0], {max_amount: '', is_verified: false})", c.method);
  });
  test('ส่งสำเร็จ: Pending Approval + ผลขั้นผู้ขอ + วันที่ขออนุมัติ และแก้ไขต่อไม่ได้', () => {
    const d = ok(mk(c, c.t.staff));
    const s = ok(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }));
    assert.strictEqual(s.case.status, 'Pending Approval');
    assert.strictEqual(s.approvals.length, 1);
    assert.strictEqual(s.approvals[0].decision, 'APPROVED');
    assert(s.dates.APPROVE);
    const steps = s.approval_plan.map(x => x.state);
    assert.deepStrictEqual(steps, ['DONE', 'CURRENT', 'PENDING', 'PENDING', 'PENDING']);
    fail(mk(c, c.t.staff, { case_id: d.case.case_id }), 'RULE', /แก้ไขได้เฉพาะฉบับร่าง/);
    fail(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }), 'RULE', /เฉพาะฉบับร่าง/);
  });
  test('ผู้อื่น (ครูคนอื่น) ส่งแฟ้มของคนอื่นไม่ได้', () => {
    addUser(c, 'staff2@gmail.com', 'R_STAFF');
    c.t.staff2 = login(c, 'staff2@gmail.com');
    const d = ok(mk(c, c.t.staff));
    fail(api(c, c.t.staff2, 'case.submit', { case_id: d.case.case_id }), 'FORBIDDEN');
    fail(api(c, c.t.staff2, 'case.get', { case_id: d.case.case_id }), 'FORBIDDEN');
  });
}

// ================================================================ 4. อนุมัติ
section('4. อนุมัติทีละขั้น / ไม่อนุมัติ / ส่งกลับ');
{
  const c = world4();
  test('อนุมัติตามลำดับ: ผิดคน/ผิดขั้นทำไม่ได้ ครบแล้วกันงบและเป็น Approved', () => {
    const d = ok(mk(c, c.t.staff));
    const id = d.case.case_id;
    ok(api(c, c.t.staff, 'case.submit', { case_id: id }));
    fail(api(c, c.t.staff, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN');
    fail(api(c, c.t.director, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN', /รอ/);
    fail(api(c, c.t.fin, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN');
    ok(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'APPROVED', comment: 'ผ่านพัสดุ' }));
    fail(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN', /รอ/, 'พัสดุอนุมัติซ้ำไม่ได้');
    ok(api(c, c.t.fin, 'case.decide', { case_id: id, decision: 'APPROVED' }));
    fail(api(c, c.t.fin, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN', /ขั้น/);   // ขั้นหัวหน้าเจ้าหน้าที่ระบุอีเมล
    assert.strictEqual(reserved(c, id), 0, 'ยังไม่ครบ ยังไม่กันงบ');
    ok(api(c, c.t.head, 'case.decide', { case_id: id, decision: 'APPROVED' }));
    const last = ok(api(c, c.t.director, 'case.decide', { case_id: id, decision: 'APPROVED', comment: 'อนุมัติ' }));
    assert.strictEqual(last.case.status, 'Approved');
    assert.strictEqual(last.approvals.length, 5);
    assert.strictEqual(reserved(c, id), 1510);
    assert.strictEqual(remaining(c, c.b.a.activity_id), 100000 - 1510);
    assert(auditRows(c).some(a => a.action === 'APPROVE' && a.record_id === id));
    fail(api(c, c.t.director, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN');
  });
  test('ประวัติการอนุมัติแก้/ลบไม่ได้ (เพิ่มอย่างเดียว)', () => {
    const a = rows(c, 'Approvals')[0];
    expectErr(c, "dbUpdate_('Approvals', __a[0], {comment:'x'})", 'FORBIDDEN', null, a.appr_id);
    expectErr(c, "dbSoftDelete_('Approvals', __a[0])", 'FORBIDDEN', null, a.appr_id);
  });
  test('ไม่อนุมัติต้องมีเหตุผล → Rejected ถาวร กันงบไม่เกิด และคัดลอกเป็นร่างใหม่ได้', () => {
    const d = ok(mk(c, c.t.staff));
    const id = d.case.case_id;
    ok(api(c, c.t.staff, 'case.submit', { case_id: id }));
    fail(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'REJECTED' }), 'VALIDATION', /เหตุผล/);
    fail(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'MAYBE' }), 'VALIDATION');
    const r = ok(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'REJECTED', reject_reason: 'ราคาไม่เหมาะสม' }));
    assert.strictEqual(r.case.status, 'Rejected');
    assert.strictEqual(reserved(c, id), 0);
    fail(api(c, c.t.staff, 'case.submit', { case_id: id }), 'RULE');
    fail(mk(c, c.t.staff, { case_id: id }), 'RULE');
    const cp = ok(api(c, c.t.staff, 'case.copy', { case_id: id }));
    assert.strictEqual(cp.case.status, 'Draft');
    assert.notStrictEqual(cp.case.case_id, id);
    assert.strictEqual(cp.items.length, 2);
    assert.strictEqual(cp.approvals.length, 0);
  });
  test('ส่งกลับแก้ไข → กลับเป็น Draft แก้แล้วส่งใหม่ต้องผ่านทุกขั้นอีกรอบ', () => {
    const d = ok(mk(c, c.t.staff));
    const id = d.case.case_id;
    ok(api(c, c.t.staff, 'case.submit', { case_id: id }));
    ok(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'APPROVED' }));
    fail(api(c, c.t.fin, 'case.decide', { case_id: id, decision: 'RETURNED' }), 'VALIDATION', /สิ่งที่ให้แก้ไข/);
    const r = ok(api(c, c.t.fin, 'case.decide', { case_id: id, decision: 'RETURNED', comment: 'แก้จำนวน' }));
    assert.strictEqual(r.case.status, 'Draft');
    ok(mk(c, c.t.staff, { case_id: id }, [ITEMS[0]]));
    const s = ok(api(c, c.t.staff, 'case.submit', { case_id: id }));
    assert.deepStrictEqual(s.approval_plan.map(x => x.state), ['DONE', 'CURRENT', 'PENDING', 'PENDING', 'PENDING']);
    assert.strictEqual(s.approvals.length, 4, 'ประวัติเดิมยังอยู่ครบ (3 + ส่งใหม่ 1)');
    assert.strictEqual(call(c, 'currentCycle_(caseApprovals_(__a[0])).length', id), 1);
  });
  test('ผู้ขอทำหน้าที่ผู้อนุมัติของตัวเองไม่ได้ จนกว่าจะเปิดตั้งค่า', () => {
    const d = ok(mk(c, c.t.proc));
    const id = d.case.case_id;
    ok(api(c, c.t.proc, 'case.submit', { case_id: id }));
    fail(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'APPROVED' }), 'FORBIDDEN', /ตนเอง/);
    ok(api(c, c.t.admin, 'resource.update', { resource: 'settings', id: 'workflow.allow_self_approval', data: { value: 'true' } }));
    ok(api(c, c.t.proc, 'case.decide', { case_id: id, decision: 'APPROVED' }));
    ok(api(c, c.t.admin, 'resource.update', { resource: 'settings', id: 'workflow.allow_self_approval', data: { value: 'false' } }));
  });
  test('คิว "รออนุมัติของฉัน" แสดงเฉพาะแฟ้มที่ถึงคิวของผู้ใช้นั้น และมีใน Dashboard', () => {
    const d = ok(mk(c, c.t.staff));
    ok(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }));
    const qp = ok(api(c, c.t.proc, 'approvals.queue'));
    assert(qp.rows.some(r => r.case_id === d.case.case_id));
    assert.strictEqual(qp.rows.find(r => r.case_id === d.case.case_id).waiting_step.length > 0, true);
    assert.strictEqual(ok(api(c, c.t.director, 'approvals.queue')).total, 0);
    assert.strictEqual(ok(api(c, c.t.staff, 'approvals.queue')).total, 0);
    const dash = ok(api(c, c.t.proc, 'dashboard.get'));
    assert(dash.todos.some(t => /รอคุณอนุมัติ/.test(t.text) && t.target === 'approvals'));
  });
  test('งบไม่พอตอนอนุมัติขั้นสุดท้าย: ไม่บันทึกผลอนุมัติ ไม่เปลี่ยนสถานะ (กันงบพร้อมกันสองแฟ้ม)', () => {
    const c2 = world4();
    const big = [{ description: 'ใหญ่', quantity: 1, unit: 'งาน', unit_price: 60000 }];
    const a = ok(mk(c2, c2.t.staff, {}, big)), b = ok(mk(c2, c2.t.staff, {}, big));
    ok(api(c2, c2.t.staff, 'case.submit', { case_id: a.case.case_id }));
    ok(api(c2, c2.t.staff, 'case.submit', { case_id: b.case.case_id }));
    fullApprove(c2, a.case.case_id);
    ['proc', 'fin', 'head'].forEach(r => ok(api(c2, c2.t[r], 'case.decide', { case_id: b.case.case_id, decision: 'APPROVED' })));
    const before = rows(c2, 'Approvals').length;
    fail(api(c2, c2.t.director, 'case.decide', { case_id: b.case.case_id, decision: 'APPROVED' }), 'RULE', /งบคงเหลือไม่พอ/);
    assert.strictEqual(rows(c2, 'Approvals').length, before);
    assert.strictEqual(call(c2, "dbGet_('Cases', __a[0]).status", b.case.case_id), 'Pending Approval');
    assert.strictEqual(remaining(c2, c2.b.a.activity_id), 40000);
    ok(api(c2, c2.t.director, 'case.decide', { case_id: b.case.case_id, decision: 'REJECTED', reject_reason: 'งบไม่พอ' }));
  });
}

// ================================================================ 5. ดำเนินการหลังอนุมัติ
section('5. รับเรื่อง / กรรมการ / ใบเสนอราคา / วันที่');
{
  const c = world4();
  const vend = ok(api(c, c.t.admin, 'resource.create', { resource: 'vendors', data: { name: 'ร้าน เอ', tax_id: '1234567890123' } }));
  const vend2 = ok(api(c, c.t.admin, 'resource.create', { resource: 'vendors', data: { name: 'ร้าน บี', tax_id: '3210987654321' } }));
  let id;
  test('แฟ้มที่อนุมัติแล้ว: เฉพาะพัสดุรับเรื่อง และต้องรับเรื่องก่อนจึงทำใบเสนอราคาได้', () => {
    const d = approved(c);
    id = d.case.case_id;
    assert.strictEqual(d.case.status, 'Approved');
    assert.strictEqual(d.next.action, 'wait', 'ครูเห็นสถานะรอ');
    assert.strictEqual(ok(api(c, c.t.proc, 'case.get', { case_id: d.case.case_id })).next.action, 'start');
    fail(api(c, c.t.staff, 'case.start', { case_id: id }), 'FORBIDDEN');
    fail(api(c, c.t.fin, 'case.start', { case_id: id }), 'FORBIDDEN');
    fail(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 1000 }), 'RULE', /อยู่ระหว่างดำเนินการ/);
    const s = ok(api(c, c.t.proc, 'case.start', { case_id: id, project_no: '1/2570' }));
    assert.strictEqual(s.case.status, 'In Progress');
    assert.strictEqual(s.case.current_step, 'S3');
    assert.strictEqual(s.case.project_no, '1/2570');
    assert.strictEqual(s.next.action, 'quotes');
    fail(api(c, c.t.proc, 'case.start', { case_id: id }), 'RULE');
  });
  test('กรรมการ TOR: ตรวจหน้าที่ซ้ำ/ไม่มีชื่อ บันทึกแล้วได้วันที่คำสั่ง และจำชุดล่าสุด', () => {
    const base = { case_id: id, committee_type: 'TOR', order_no: '5/2570', order_date: '2026-12-01' };
    fail(api(c, c.t.proc, 'committee.save', Object.assign({ members: [] }, base)), 'VALIDATION');
    fail(api(c, c.t.proc, 'committee.save', Object.assign({ members: [{ person_name: 'ก', committee_role: 'CHAIR' }, { person_name: 'ข', committee_role: 'CHAIR' }] }, base)), 'VALIDATION', /ประธาน/);
    fail(api(c, c.t.proc, 'committee.save', Object.assign({ members: [{ person_name: '' }] }, base)), 'VALIDATION');
    fail(api(c, c.t.proc, 'committee.save', Object.assign({ members: [{ user_id: 'ghost@gmail.com' }] }, base)), 'VALIDATION');
    fail(api(c, c.t.staff, 'committee.save', Object.assign({ members: [{ person_name: 'ก' }] }, base)), 'FORBIDDEN');
    const d = ok(api(c, c.t.proc, 'committee.save', Object.assign({
      members: [{ person_name: 'นายประธาน', position_title: 'ครู', committee_role: 'CHAIR' }, { user_id: 'fin@gmail.com', committee_role: 'MEMBER' }, { person_name: 'นางเลขา', committee_role: 'MEMBER_SECRETARY' }]
    }, base)));
    assert.strictEqual(d.committees.TOR.members.length, 3);
    assert.strictEqual(d.committees.TOR.members[1].person_name, 'ผู้ใช้ fin@gmail.com', 'ดึงชื่อจากผู้ใช้');
    assert.strictEqual(d.dates.TOR_ORDER.doc_date, '2026-12-01');
    const f = ok(api(c, c.t.proc, 'case.formData'));
    assert(JSON.parse(f.prefs.tor_committee).length === 3);
    // แก้ให้เหลือ 1 คน → แถวส่วนเกินถูกซ่อน
    const d2 = ok(api(c, c.t.proc, 'committee.save', Object.assign({ members: [{ person_name: 'นายประธาน', committee_role: 'CHAIR' }] }, base)));
    assert.strictEqual(d2.committees.TOR.members.length, 1);
    ok(api(c, c.t.proc, 'committee.delete', { case_id: id, committee_type: 'TOR' }));
    assert.strictEqual(ok(api(c, c.t.proc, 'case.get', { case_id: id })).committees.TOR, null);
  });
  test('วันที่ที่กรอกเองได้: ตรวจวันที่จริง ชนิดที่ระบบใส่เองห้ามแก้ ลบได้ และเตือนเมื่อย้อนลำดับ', () => {
    fail(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'ORDER', doc_date: '2026-12-01' }), 'VALIDATION');
    fail(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'REPORT', doc_date: '2026-02-30' }), 'VALIDATION', /วันที่/);
    fail(api(c, c.t.staff, 'case.setDate', { case_id: id, date_key: 'REPORT', doc_date: '2026-12-01' }), 'FORBIDDEN');
    ok(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'QUOTE', doc_date: '2026-12-20' }));
    const d = ok(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'REPORT', doc_date: '2026-12-10' }));
    assert.strictEqual(d.dates.REPORT.doc_date, '2026-12-10');
    assert(d.warnings.some(w => /ย้อนก่อน/.test(w)));
    const d2 = ok(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'QUOTE', doc_date: '' }));
    assert(!d2.dates.QUOTE);
    const d3 = ok(api(c, c.t.proc, 'case.setDate', { case_id: id, date_key: 'QUOTE', doc_date: '2026-12-22' }));
    assert.strictEqual(d3.dates.QUOTE.doc_date, '2026-12-22', 'ตั้งซ้ำหลังลบ ต้องกู้แถวเดิม ไม่ชน pk');
  });
  test('ไปขั้น: เปิดถึง S10 เท่านั้น (S11+ เป็นเฟสถัดไป)', () => {
    ok(api(c, c.t.proc, 'case.goStep', { case_id: id, step: 'S6' }));
    fail(api(c, c.t.proc, 'case.goStep', { case_id: id, step: 'S11' }), 'VALIDATION');
    fail(api(c, c.t.staff, 'case.goStep', { case_id: id, step: 'S5' }), 'FORBIDDEN');
  });
  test('ใบเสนอราคา: ตรวจราคา ผู้ขายซ้ำ เลือกต้องมีเหตุผล สลับผู้ชนะ ลบผู้ชนะไม่ได้', () => {
    fail(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 0 }), 'VALIDATION');
    fail(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: 'VND-9999', offered_price: 100 }), 'VALIDATION');
    const q1 = ok(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 1500, negotiated_price: 1400, quote_date: '2026-12-15' }));
    fail(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 1600 }), 'RULE', /มีใบเสนอราคา/);
    const q2 = ok(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend2.vendor_id, offered_price: 1300 }));
    assert.strictEqual(q2.quotes.length, 2);
    const a = q1.quotes[0].quote_id, b = q2.quotes.find(q => q.vendor_id === vend2.vendor_id).quote_id;
    fail(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: a, selection_reason: '' }), 'VALIDATION', /เหตุผล/);
    const s1 = ok(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: a, selection_reason: 'ส่งมอบเร็ว' }));
    assert.strictEqual(s1.case.vendor_id, vend.vendor_id);
    assert(s1.warnings.some(w => /ไม่ใช่ผู้เสนอราคาต่ำสุด/.test(w)));
    fail(api(c, c.t.proc, 'quote.delete', { case_id: id, quote_id: a }), 'RULE', /ได้รับคัดเลือก/);
    const s2 = ok(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: b, selection_reason: 'ราคาต่ำสุด' }));
    assert.strictEqual(s2.case.vendor_id, vend2.vendor_id);
    assert.strictEqual(s2.quotes.filter(q => q.is_winner).length, 1);
    ok(api(c, c.t.proc, 'quote.delete', { case_id: id, quote_id: a }));
    const s3 = ok(api(c, c.t.proc, 'quote.unselect', { case_id: id }));
    assert.strictEqual(s3.case.vendor_id, '');
    assert.strictEqual(s3.next.action, 'winner');
    ok(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: b, selection_reason: 'ราคาต่ำสุด' }));
  });
}

// ================================================================ 6. ใบสั่ง
section('6. ใบสั่งซื้อ/สั่งจ้าง กับการกันงบ');
{
  const c = world4();
  const vend = ok(api(c, c.t.admin, 'resource.create', { resource: 'vendors', data: { name: 'ร้าน ซี' } }));
  const d = inProgress(c, { case: { title: 'ซื้อโต๊ะ' } }, [{ description: 'โต๊ะ', quantity: 5, unit: 'ตัว', unit_price: 2000 }], { delivery_days: 10 });
  const id = d.case.case_id;
  const act = c.b.a.activity_id;
  test('ออกใบสั่งไม่ได้ถ้ายังไม่เลือกผู้ได้รับคัดเลือก', () => {
    fail(api(c, c.t.proc, 'order.create', { case_id: id }), 'RULE', /ผู้ได้รับคัดเลือก/);
    assert.strictEqual(reserved(c, id), 10000);
  });
  test('ออกใบสั่ง: ยอด/วันครบกำหนดตามราคาต่อรองและวันส่งมอบ กันงบปรับตามยอดใบสั่ง', () => {
    const q = ok(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 9800, negotiated_price: 9500 }));
    ok(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'เสนอรายเดียว/เฉพาะเจาะจง' }));
    fail(api(c, c.t.fin, 'order.create', { case_id: id }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'order.create', { case_id: id }), 'FORBIDDEN');
    fail(api(c, c.t.proc, 'order.create', { case_id: id, order_date: '2026-13-01' }), 'VALIDATION');
    fail(api(c, c.t.proc, 'order.create', { case_id: id, order_amount: -5 }), 'VALIDATION');
    const o = ok(api(c, c.t.proc, 'order.create', { case_id: id, order_date: '2026-12-20', doc_no: 'ซ.1/2570' }));
    assert.strictEqual(o.order.order_amount, 9500);
    assert.strictEqual(o.order.due_date, '2026-12-30');
    assert.strictEqual(o.order.vendor_id, vend.vendor_id);
    assert(/^ORD-2570-\d{4}$/.test(o.order.order_id), o.order.order_id);
    assert.strictEqual(o.dates.ORDER.doc_date, '2026-12-20');
    assert.strictEqual(o.dates.DUE.doc_date, '2026-12-30');
    assert.strictEqual(o.case.current_step, 'S10');
    assert.strictEqual(reserved(c, id), 9500);
    assert.strictEqual(remaining(c, act), 100000 - 9500);
    assert.strictEqual(o.next.action, 'recv');
    fail(api(c, c.t.proc, 'order.create', { case_id: id }), 'RULE', /มีใบสั่งอยู่แล้ว/);
    fail(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: vend.vendor_id, offered_price: 1 }), 'RULE', /ออกใบสั่งแล้ว/);
    fail(api(c, c.t.proc, 'quote.unselect', { case_id: id }), 'RULE');
  });
  test('แก้ใบสั่ง: เลขที่/วันที่/ยอด (ยอดเปลี่ยนกันงบตาม) และห้ามวันครบกำหนดก่อนวันสั่ง', () => {
    fail(api(c, c.t.proc, 'order.update', { case_id: id, due_date: '2026-01-01' }), 'VALIDATION', /ก่อนวันที่สั่ง/);
    const o = ok(api(c, c.t.proc, 'order.update', { case_id: id, doc_no: 'ซ.2/2570', order_amount: 9000, due_date: '2027-01-05' }));
    assert.strictEqual(o.order.order_amount, 9000);
    assert.strictEqual(o.dates.DUE.doc_date, '2027-01-05');
    assert.strictEqual(reserved(c, id), 9000);
    fail(api(c, c.t.proc, 'order.update', { case_id: id, order_amount: 90000000 }), 'RULE', /งบคงเหลือไม่พอ/);
    assert.strictEqual(reserved(c, id), 9000);
  });
  test('ยกเลิกใบสั่ง: ต้องมีเหตุผล คืนส่วนต่างกลับเป็นวงเงินในแฟ้ม แล้วออกใหม่ได้', () => {
    fail(api(c, c.t.proc, 'order.cancel', { case_id: id }), 'VALIDATION');
    const o = ok(api(c, c.t.proc, 'order.cancel', { case_id: id, reason: 'ผู้ขายส่งไม่ได้' }));
    assert.strictEqual(o.order, null);
    assert.strictEqual(o.case.current_step, 'S8');
    assert(!o.dates.ORDER && !o.dates.DUE);
    assert.strictEqual(reserved(c, id), 10000);
    const o2 = ok(api(c, c.t.proc, 'order.create', { case_id: id }));
    assert.strictEqual(o2.order.order_amount, 9500);
    assert.strictEqual(rows(c, 'Orders').filter(r => r.status === 'CANCELLED').length, 1);
  });
  test('มีการตรวจรับแล้ว: ยกเลิกใบสั่ง/แฟ้ม และแก้ใบสั่งไม่ได้', () => {
    const ord = ok(api(c, c.t.proc, 'case.get', { case_id: id })).order;
    call(c, "dbInsert_('Inspections', {case_id: __a[0], order_id: __a[1], installment_no: 1, result: 'PENDING'}, {yearBe: 2570})", id, ord.order_id);
    fail(api(c, c.t.proc, 'order.cancel', { case_id: id, reason: 'ทดสอบ' }), 'RULE', /ตรวจรับแล้ว/);
    fail(api(c, c.t.proc, 'order.update', { case_id: id, doc_no: 'x' }), 'RULE', /ตรวจรับแล้ว/);
    fail(api(c, c.t.proc, 'case.cancel', { case_id: id, reason: 'ทดสอบ' }), 'RULE', /ตรวจรับแล้ว/);
  });
}

// ================================================================ 7. ยกเลิก / ลบ
section('7. ยกเลิกแฟ้ม / ลบฉบับร่าง');
{
  const c = world4();
  test('ครูยกเลิกร่างและแฟ้มที่รออนุมัติของตัวเองได้ แต่ต้องมีเหตุผล', () => {
    const d = ok(mk(c, c.t.staff));
    fail(api(c, c.t.staff, 'case.cancel', { case_id: d.case.case_id, reason: '' }), 'VALIDATION');
    const x = ok(api(c, c.t.staff, 'case.cancel', { case_id: d.case.case_id, reason: 'ไม่ต้องการแล้ว' }));
    assert.strictEqual(x.case.status, 'Cancelled');
    assert.strictEqual(x.case.cancel_reason, 'ไม่ต้องการแล้ว');
    const p = ok(mk(c, c.t.staff));
    ok(api(c, c.t.staff, 'case.submit', { case_id: p.case.case_id }));
    assert.strictEqual(ok(api(c, c.t.staff, 'case.cancel', { case_id: p.case.case_id, reason: 'เปลี่ยนแผน' })).case.status, 'Cancelled');
    fail(api(c, c.t.staff, 'case.cancel', { case_id: p.case.case_id, reason: 'อีกที' }), 'RULE');
  });
  test('แฟ้มที่อนุมัติแล้ว: ครูยกเลิกไม่ได้ พัสดุยกเลิกได้ — คืนงบและยกเลิกใบสั่งให้', () => {
    const d = inProgress(c);
    const id = d.case.case_id;
    assert.strictEqual(reserved(c, id), 1510);
    fail(api(c, c.t.staff, 'case.cancel', { case_id: id, reason: 'อยากยกเลิก' }), 'FORBIDDEN');
    const v = ok(api(c, c.t.admin, 'resource.create', { resource: 'vendors', data: { name: 'ร้าน ดี' } }));
    const q = ok(api(c, c.t.proc, 'quote.save', { case_id: id, vendor_id: v.vendor_id, offered_price: 1500 }));
    ok(api(c, c.t.proc, 'quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'รายเดียว' }));
    ok(api(c, c.t.proc, 'order.create', { case_id: id }));
    const x = ok(api(c, c.t.proc, 'case.cancel', { case_id: id, reason: 'งบถูกปรับ' }));
    assert.strictEqual(x.case.status, 'Cancelled');
    assert.strictEqual(reserved(c, id), 0);
    assert.strictEqual(remaining(c, c.b.a.activity_id), 100000);
    assert(rows(c, 'Orders').every(o => o.status === 'CANCELLED'));
  });
  test('ลบ: เฉพาะผู้มีสิทธิ์ลบ เฉพาะร่าง/ยกเลิก ที่ไม่มีประวัติอนุมัติ', () => {
    const d = ok(mk(c, c.t.staff));
    fail(api(c, c.t.staff, 'case.delete', { case_id: d.case.case_id }), 'FORBIDDEN');
    ok(api(c, c.t.admin, 'case.delete', { case_id: d.case.case_id }));
    fail(api(c, c.t.admin, 'case.get', { case_id: d.case.case_id }), 'NOT_FOUND');
    const hasChildren = rows(c, 'CaseItems').filter(r => r.case_id === d.case.case_id && r.is_deleted !== true);
    assert.strictEqual(hasChildren.length, 0);
    const s = ok(mk(c, c.t.staff));
    ok(api(c, c.t.staff, 'case.submit', { case_id: s.case.case_id }));
    fail(api(c, c.t.admin, 'case.delete', { case_id: s.case.case_id }), 'RULE');
    ok(api(c, c.t.staff, 'case.cancel', { case_id: s.case.case_id, reason: 'ทดสอบ' }));
    fail(api(c, c.t.admin, 'case.delete', { case_id: s.case.case_id }), 'RULE', /ประวัติการอนุมัติ/);
  });
}

// ================================================================ 8. ขอบเขตการมองเห็น
section('8. สิทธิ์และขอบเขตข้อมูล');
{
  const c = world4();
  const mine = ok(mk(c, c.t.staff)).case.case_id;
  addUser(c, 'staff2@gmail.com', 'R_STAFF');
  c.t.staff2 = login(c, 'staff2@gmail.com');
  const other = ok(mk(c, c.t.staff2)).case.case_id;
  test('ครู (OWN) เห็นเฉพาะของตน ส่วนพัสดุ/ผอ./การเงินเห็นทั้งหมด', () => {
    const l1 = ok(api(c, c.t.staff, 'case.list', {}));
    assert.deepStrictEqual(l1.rows.map(r => r.case_id), [mine]);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', {})).total, 2);
    assert.strictEqual(ok(api(c, c.t.director, 'case.list', {})).total, 2);
    assert.strictEqual(ok(api(c, c.t.fin, 'case.list', {})).total, 2);
    fail(api(c, c.t.staff, 'case.get', { case_id: other }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'case.decide', { case_id: other, decision: 'APPROVED' }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'case.cancel', { case_id: other, reason: 'ลองดู' }), 'FORBIDDEN');
  });
  test('ผู้อนุมัติที่ระบุด้วยอีเมล เห็นแฟ้มของขั้นตัวเองแม้ขอบเขตเป็น OWN', () => {
    call(c, "dbUpdate_('Permissions', {role_id:'R_FINANCE', module:'cases'}, {scope:'OWN'})");
    ok(api(c, c.t.staff, 'case.submit', { case_id: mine }));
    ok(api(c, c.t.proc, 'case.decide', { case_id: mine, decision: 'APPROVED' }));
    ok(api(c, c.t.fin, 'case.decide', { case_id: mine, decision: 'APPROVED' }));
    assert.strictEqual(ok(api(c, c.t.head, 'case.get', { case_id: mine })).case.case_id, mine);
    fail(api(c, c.t.head, 'case.get', { case_id: other }), 'FORBIDDEN');
    assert.deepStrictEqual(ok(api(c, c.t.head, 'case.list', {})).rows.map(r => r.case_id), [mine]);
    call(c, "dbUpdate_('Permissions', {role_id:'R_FINANCE', module:'cases'}, {scope:'ALL'})");
  });
  test('ฟิลเตอร์รายการ: ปีงบ สถานะ ชนิด ข้อความ และ "ของฉัน"', () => {
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { status: 'Draft' })).total, 1);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { status: ['Draft', 'Pending Approval'] })).total, 2);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { case_type: 'HIRE' })).total, 0);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { fy_id: 'FY2569' })).total, 0);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { q: 'staff2' })).total, 1, 'ค้นด้วยชื่อผู้ขอได้');
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { q: 'ไม่มีแน่นอน' })).total, 0);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { q: 'วัสดุ' })).total, 2);
    assert.strictEqual(ok(api(c, c.t.proc, 'case.list', { mine: true })).total, 0);
  });
  test('ไม่ล็อกอินเรียกไม่ได้ และ payload แปลก ๆ ไม่ทำให้ระบบล้ม', () => {
    fail(api(c, null, 'case.list', {}), 'AUTH');
    fail(api(c, c.t.staff, 'case.get', {}), 'VALIDATION');
    fail(api(c, c.t.staff, 'case.get', { case_id: 'CASE-0000-0000' }), 'NOT_FOUND');
    fail(api(c, c.t.staff, 'case.save', { case: null, items: 'x' }), 'VALIDATION');
    fail(api(c, c.t.proc, 'committee.save', { case_id: mine, committee_type: 'TOR', members: 'x' }), 'VALIDATION');
  });
  test('รายการหน้าเว็บของผู้ใช้ที่ไม่มีสิทธิ์ cases: ถูกปฏิเสธ', () => {
    call(c, "dbUpdate_('Permissions', {role_id:'R_STAFF', module:'cases'}, {can_view:false})");
    fail(api(c, c.t.staff, 'case.list', {}), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'case.formData'), 'FORBIDDEN');
    call(c, "dbUpdate_('Permissions', {role_id:'R_STAFF', module:'cases'}, {can_view:true})");
  });
}

// ================================================================ 9. รายละเอียดและความคืบหน้า
section('9. หน้ารายละเอียด: checklist / ขั้นต่อไป / คำเตือน');
{
  const c = world4();
  test('Draft → ขั้นต่อไปคือส่งขออนุมัติ และ checklist ถูกต้อง', () => {
    const d = ok(mk(c, c.t.staff));
    assert.strictEqual(d.next.action, 'submit');
    assert.strictEqual(d.checklist.length, 13);
    assert(d.checklist.slice(12).every(s => s.later) && !d.checklist[10].later && !d.checklist[11].later);
    assert.strictEqual(d.checklist[0].done, false);
    assert.strictEqual(d.actions.submit, true);
    assert.strictEqual(d.actions.decide, false);
    const bad = ok(mk(c, c.t.staff, {}, []));
    assert.strictEqual(bad.next.action, 'edit');
  });
  test('คำเตือน VAT: เปิดคิดแต่ไม่มีอัตรา, ราคากลางว่างไม่เตือน', () => {
    const d = ok(mk(c, c.t.staff, {}, ITEMS, { vat_enabled: true }));
    assert(d.warnings.some(w => /VAT/.test(w)));
    const e = ok(mk(c, c.t.staff, {}, ITEMS, { vat_enabled: true, vat_rate: 7 }));
    assert(!e.warnings.some(w => /VAT/.test(w)));
  });
  test('คำเตือนค่าตามกฎหมายที่ยังไม่ยืนยัน (หัก ณ ที่จ่าย) หายไปเมื่อผู้มีสิทธิ์ยืนยัน', () => {
    const d = ok(mk(c, c.t.staff, {}, ITEMS, { wht_enabled: true, wht_rate: 1 }));
    assert(d.warnings.some(w => /หัก ณ ที่จ่าย/.test(w)));
    ok(api(c, c.t.admin, 'setting.verify', { key: 'wht.rate', source: 'ตรวจกับหนังสือเวียนล่าสุดแล้ว' }));
    const e = ok(api(c, c.t.staff, 'case.get', { case_id: d.case.case_id }));
    assert(!e.warnings.some(w => /หัก ณ ที่จ่าย/.test(w)));
  });
  test('Pending: ผู้อนุมัติเห็นปุ่มตัดสินใจ ผู้อื่นเห็นว่ารอใคร', () => {
    const d = ok(mk(c, c.t.staff));
    ok(api(c, c.t.staff, 'case.submit', { case_id: d.case.case_id }));
    const forProc = ok(api(c, c.t.proc, 'case.get', { case_id: d.case.case_id }));
    assert.strictEqual(forProc.actions.decide, true);
    assert.strictEqual(forProc.next.action, 'decide');
    const forStaff = ok(api(c, c.t.staff, 'case.get', { case_id: d.case.case_id }));
    assert.strictEqual(forStaff.actions.decide, false);
    assert.strictEqual(forStaff.next.action, 'wait');
    assert(/รอ/.test(forStaff.next.text));
  });
  test('งบของแฟ้มในหน้ารายละเอียด: ครูไม่เห็น ผู้มีสิทธิ์งบเห็น', () => {
    const d = ok(mk(c, c.t.staff));
    assert.strictEqual(d.budget, null);
    const a = ok(api(c, c.t.admin, 'case.get', { case_id: d.case.case_id }));
    assert(a.budget && a.budget.balance.remaining === 100000);
  });
  test('บันทึกฉบับร่างหลายครั้งต่อเนื่องไม่ทำให้ชีตบวม (ใช้แถวเดิมซ้ำ)', () => {
    const d = ok(mk(c, c.t.staff));
    const before = rows(c, 'CaseItems').length;
    for (let i = 0; i < 5; i++) ok(mk(c, c.t.staff, { case_id: d.case.case_id, case: { title: 'รอบ ' + i } }, ITEMS));
    assert.strictEqual(rows(c, 'CaseItems').length, before);
  });
}

// ================================================================ สรุป
console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
if (failed) {
  console.log('\nรายการที่ไม่ผ่าน:');
  failures.forEach(f => console.log(' - ' + f.name + '\n   ' + (f.e.stack || f.e.message).split('\n').slice(0, 4).join('\n   ')));
  process.exit(1);
}

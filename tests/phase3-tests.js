/**
 * tests/phase3-tests.js — ชุดทดสอบ Phase 3 (รันด้วย Node: node tests/phase3-tests.js)
 * ทดสอบ Db.gs, Auth.gs, Authz.gs, Resources.gs, Budget.gs, Dashboard.gs, Api.gs บน mock ของ Google Sheets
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
const PW = 'Test-pass-1234';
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

// ================================================================ 1. Db.gs
section('0. ถอยหลัง: Google Sheets เติม FALSE ในช่องกาเครื่องหมายทั้งคอลัมน์');
{
  const c = boot();
  test('อ่านตารางได้เฉพาะแถวจริง (ไม่มีแถวผี) และผู้ดูแลตั้งต้นอยู่ครบ', () => {
    assert(c.__ss.getSheetByName('Roles').getLastRow() > 900, 'mock ต้องจำลองพฤติกรรมจริง');
    assert.strictEqual(call(c, "dbList_('Roles').length"), 5);
    assert.strictEqual(call(c, "dbList_('Users').length"), 1);
    assert(call(c, "dbGet_('Roles','R_ADMIN')"), 'ต้องพบ R_ADMIN');
  });
  test('เพิ่มผู้ดูแลระบบด้วย R_ADMIN ผ่านโดยไม่เจอ "ไม่พบข้อมูลที่อ้างอิง (R_ADMIN)"', () => {
    call(c, "ensureAdminUser_('second.admin@gmail.com', 'ผู้ดูแลสอง', 'second.admin', 'Another-pass-12345')");
    assert.strictEqual(call(c, "dbList_('Users').length"), 2);
  });
  test('แถวใหม่ต่อจากแถวข้อมูลจริง และ setupDatabase ซ้ำไม่ seed ซ้ำ/ไม่ทับผู้ใช้', () => {
    const users = c.__ss.getSheetByName('Users');
    assert.strictEqual(c.__run('lastDataRow_')(users), 3);
    c.__opts.email = 'owner@school.example';
    c.__run('setupDatabase()');
    c.__opts.email = '';
    assert.strictEqual(call(c, "dbList_('Users').length"), 2);
    assert.strictEqual(call(c, "dbList_('Roles').length"), 5);
  });
}

section('0b. ซ่อมข้อมูลตั้งต้น (Roles ว่าง)');
{
  const c = boot();
  test('repairSeedData ใส่บทบาทกลับเมื่อชีต Roles ว่าง และไม่แตะตารางที่มีข้อมูล', () => {
    const roles = c.__ss.getSheetByName('Roles');
    roles.data = roles.data.slice(0, 1);       // เหลือแต่หัวตาราง
    c.__run('dbInvalidate_')();
    assert.strictEqual(call(c, "dbList_('Roles').length"), 0);
    c.__opts.email = 'owner@school.example';
    const lines = c.__run('repairSeedData()');
    c.__opts.email = '';
    c.__run('dbInvalidate_')();   // แคชต่อการรันของ Apps Script ถูกล้างเองทุกครั้งที่เริ่มรันใหม่
    assert(lines.some(l => /^Roles: ว่าง -> ใส่ข้อมูลตั้งต้นแล้ว 5 แถว/.test(l)), JSON.stringify(lines));
    assert(lines.some(l => /^Users: มีข้อมูลอยู่/.test(l)));
    assert.strictEqual(call(c, "dbList_('Roles').length"), 5);
    assert.strictEqual(call(c, "dbList_('Users').length"), 1);
  });
  test('หลังซ่อม เพิ่มผู้ดูแลระบบได้ (ไม่เจอ error ไม่พบ R_ADMIN)', () => {
    call(c, "ensureAdminUser_('second.admin@gmail.com', 'ผู้ดูแลสอง', 'second.admin', 'Another-pass-12345')");
    assert.strictEqual(call(c, "dbList_('Users').length"), 2);
  });
}

section('1. Db.gs — ตรวจข้อมูลก่อนบันทึก');
{
  const c = boot();
  const ins = (t, d, o) => call(c, `dbInsert_(${JSON.stringify(t)}, __a[0], __a[1])`, d, o);

  test('เพิ่มข้อมูลถูกต้อง: ออกรหัสอัตโนมัติ เติมฟิลด์ระบบ และเขียน Audit', () => {
    const v = ins('Vendors', { name: ' นายทดสอบ ', vendor_type: 'PERSON' });
    assert.strictEqual(v.vendor_id, 'VND-0001');
    assert.strictEqual(v.name, 'นายทดสอบ', 'ตัดช่องว่างหัวท้าย');
    assert.strictEqual(v.is_deleted, false);
    assert.strictEqual(v.school_id, 'SCH-001');
    assert(/^\d{4}-\d{2}-\d{2}T/.test(v.created_at));
    const a = auditRows(c).filter(r => r.table_name === 'Vendors' && r.action === 'CREATE');
    assert.strictEqual(a.length, 1);
    assert.strictEqual(a[0].record_id, 'VND-0001');
  });
  test('ฟิลด์จำเป็นขาด / enum ผิด / อีเมลผิด / วันที่ผิด → VALIDATION พร้อมบอกฟิลด์', () => {
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ชื่อบุคคล/, { vendor_type: 'PERSON' });
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ประเภท/, { name: 'x', vendor_type: 'ALIEN' });
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /อีเมล/, { name: 'x', email: 'not-an-email' });
    expectErr(c, `dbInsert_('FiscalYears', __a[0])`, 'VALIDATION', /วันที่/, { fy_id: 'FY2600', be_year: 2600, start_date: '2026-02-30', end_date: '2027-01-01' });
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ไม่มีฟิลด์/, { name: 'x', bogus: 1 });
  });
  test('จำนวนเงิน: ปัดเป็น 2 ตำแหน่ง, ห้ามติดลบ, ห้ามไม่ใช่ตัวเลข', () => {
    const p = ins('Projects', { fy_id: 'FY2570', name_th: 'ป1' }, { yearBe: 2570 });
    const a = ins('Activities', { project_id: p.project_id, source_id: 'SRC-001', name_th: 'ก1', allocated_amount: '1,234.5678' });
    assert.strictEqual(a.allocated_amount, 1234.57);
    expectErr(c, `dbInsert_('Activities', __a[0])`, 'VALIDATION', /ห้ามติดลบ/, { project_id: p.project_id, source_id: 'SRC-001', name_th: 'ก2', allocated_amount: -1 });
    expectErr(c, `dbInsert_('Activities', __a[0])`, 'VALIDATION', /จำนวนเงิน/, { project_id: p.project_id, source_id: 'SRC-001', name_th: 'ก3', allocated_amount: 'abc' });
  });
  test('Foreign Key: ต้องมีอยู่จริง และต้องไม่ถูกลบ', () => {
    expectErr(c, `dbInsert_('Activities', __a[0])`, 'VALIDATION', /ไม่พบข้อมูลที่อ้างอิง/, { project_id: 'PRJ-9999-001', source_id: 'SRC-001', name_th: 'x', allocated_amount: 0 });
    const s = ins('BudgetSources', { name_th: 'แหล่งชั่วคราว' });
    call(c, `dbSoftDelete_('BudgetSources', __a[0])`, s.source_id);
    expectErr(c, `dbInsert_('Activities', __a[0])`, 'VALIDATION', /ไม่พบข้อมูลที่อ้างอิง/,
      { project_id: rows(c, 'Projects')[0].project_id, source_id: s.source_id, name_th: 'x', allocated_amount: 0 });
  });
  test('Unique: เลขผู้เสียภาษีซ้ำ (ไม่สนช่องว่าง/ตัวพิมพ์) ถูกปฏิเสธ แต่เว้นว่างซ้ำได้', () => {
    ins('Vendors', { name: 'A', tax_id: '1234567890123' });
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ซ้ำ/, { name: 'B', tax_id: ' 1234567890123 ' });
    ins('Vendors', { name: 'C' }); ins('Vendors', { name: 'D' });
  });
  test('Unique หลายคอลัมน์: โครงการชื่อซ้ำในปีเดียวกันไม่ได้ แต่คนละปีได้', () => {
    ins('Projects', { fy_id: 'FY2570', name_th: 'โครงการซ้ำ' }, { yearBe: 2570 });
    expectErr(c, `dbInsert_('Projects', __a[0], __a[1])`, 'VALIDATION', /ซ้ำ/, { fy_id: 'FY2570', name_th: ' โครงการซ้ำ ' }, { yearBe: 2570 });
    ins('Projects', { fy_id: 'FY2569', name_th: 'โครงการซ้ำ' }, { yearBe: 2569 });
  });
  test('รหัสอัตโนมัติข้ามรหัสที่มีอยู่แล้ว (SRC-001/002 และ AF-01..05 จากข้อมูลตั้งต้น)', () => {
    assert.strictEqual(ins('BudgetSources', { name_th: 'แหล่งใหม่ 1' }).source_id, 'SRC-004');
    const f = ins('ApprovalFlows', { step_order: 6, step_name: 'ขั้นใหม่', approver_type: 'REQUESTER' });
    assert.strictEqual(f.flow_id, 'AF-06');
  });
  test('รหัสรายปี: Projects ใช้ PRJ-ปี-เลข และต้องส่งปี', () => {
    const p = ins('Projects', { fy_id: 'FY2570', name_th: 'โครงการรหัสปี' }, { yearBe: 2570 });
    assert(/^PRJ-2570-\d{3}$/.test(p.project_id), p.project_id);
    expectErr(c, `dbInsert_('Projects', __a[0])`, 'VALIDATION', /ปี พ.ศ./, { fy_id: 'FY2570', name_th: 'ไม่ส่งปี' });
  });
  test('รหัสหลักซ้ำถูกปฏิเสธ และถ้าถูกลบไว้แจ้งให้กู้คืน', () => {
    expectErr(c, `dbInsert_('Roles', __a[0])`, 'VALIDATION', /มีรหัสนี้อยู่แล้ว/, { role_id: 'R_ADMIN', name_th: 'ซ้ำ' });
    const s = ins('BudgetSources', { name_th: 'จะถูกลบ' });
    call(c, `dbSoftDelete_('BudgetSources', __a[0])`, s.source_id);
    expectErr(c, `dbInsert_('BudgetSources', __a[0])`, 'VALIDATION', /กู้คืน/, { source_id: s.source_id, name_th: 'อื่น' });
  });
  test('ข้อความที่ขึ้นต้นด้วย = ถูกปฏิเสธ (กันสูตรในชีต)', () => {
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ห้ามขึ้นต้นด้วย/, { name: '=IMPORTXML("http://evil")' });
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', /ห้ามขึ้นต้นด้วย/, { name: 'ok', address_text: '=HYPERLINK()' });
  });
  test('ข้อผิดพลาดกลางทางไม่ทำให้ Lock ค้าง (เขียนครั้งถัดไปได้)', () => {
    expectErr(c, `dbInsert_('Vendors', __a[0])`, 'VALIDATION', null, { vendor_type: 'X', name: 'a' });
    ins('Vendors', { name: 'หลังล้มเหลว' });
  });
  test('แก้ไข: เปลี่ยนเฉพาะที่ส่งมา, ห้ามแก้รหัสหลัก/ฟิลด์ระบบ/ฟิลด์ที่ไม่มี', () => {
    const v = ins('Vendors', { name: 'แก้ไขฉัน', phone: '021234567' });
    const u = call(c, `dbUpdate_('Vendors', __a[0], __a[1])`, v.vendor_id, { phone: '029999999' });
    assert.strictEqual(u.phone, '029999999'); assert.strictEqual(u.name, 'แก้ไขฉัน');
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'VALIDATION', /ห้ามเปลี่ยนรหัสหลัก/, v.vendor_id, { vendor_id: 'VND-9' });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'VALIDATION', /ฟิลด์ระบบ/, v.vendor_id, { created_by: 'x@y.z' });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'VALIDATION', /ไม่มีฟิลด์/, v.vendor_id, { zzz: 1 });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'VALIDATION', /จำเป็น/, v.vendor_id, { name: '' });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'NOT_FOUND', null, 'VND-9999', { phone: '1' });
  });
  test('แก้ไขโดยไม่เปลี่ยนค่าจริง: ไม่เขียนชีตและไม่เพิ่ม Audit', () => {
    const v = ins('Vendors', { name: 'ไม่เปลี่ยน' });
    const before = auditRows(c).length;
    const u = call(c, `dbUpdate_('Vendors', __a[0], __a[1])`, v.vendor_id, { name: 'ไม่เปลี่ยน' });
    assert.strictEqual(u.updated_at, v.updated_at);
    assert.strictEqual(auditRows(c).length, before);
  });
  test('แก้ทับกัน: expectedUpdatedAt ที่ล้าสมัย → CONFLICT', () => {
    const v = ins('Vendors', { name: 'แข่งกันแก้' });
    c.__offsetMs += 5000;
    call(c, `dbUpdate_('Vendors', __a[0], __a[1])`, v.vendor_id, { phone: '1' });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1], __a[2])`, 'CONFLICT', /ถูกแก้ไขโดยผู้อื่น/, v.vendor_id, { phone: '2' }, { expectedUpdatedAt: v.updated_at });
  });
  test('แก้ไขแล้วชน Unique กับรายการอื่นไม่ได้', () => {
    const x = ins('Vendors', { name: 'X1', tax_id: '9999999999991' });
    const y = ins('Vendors', { name: 'Y1', tax_id: '9999999999992' });
    expectErr(c, `dbUpdate_('Vendors', __a[0], __a[1])`, 'VALIDATION', /ซ้ำ/, y.vendor_id, { tax_id: x.tax_id });
    call(c, `dbUpdate_('Vendors', __a[0], __a[1])`, y.vendor_id, { tax_id: y.tax_id }); // ของตัวเอง ไม่ชนตัวเอง
  });
  test('ลบ = ซ่อน, ห้ามลบถ้ายังมีข้อมูลอ้างอิง, กู้คืนได้', () => {
    const p = rows(c, 'Projects').find(r => r.name_th === 'ป1');
    expectErr(c, `dbSoftDelete_('Projects', __a[0])`, 'RULE', /ยังมีข้อมูลอ้างอิง/, p.project_id);
    const v = ins('Vendors', { name: 'จะลบ' });
    call(c, `dbSoftDelete_('Vendors', __a[0])`, v.vendor_id);
    assert.strictEqual(call(c, `dbList_('Vendors').filter(x => x.vendor_id === __a[0]).length`, v.vendor_id), 0);
    assert.strictEqual(rows(c, 'Vendors').find(x => x.vendor_id === v.vendor_id).is_deleted, true, 'แถวยังอยู่ในชีต');
    expectErr(c, `dbSoftDelete_('Vendors', __a[0])`, 'NOT_FOUND', null, v.vendor_id);
    call(c, `dbRestore_('Vendors', __a[0])`, v.vendor_id);
    assert.strictEqual(call(c, `dbGet_('Vendors', __a[0]).name`, v.vendor_id), 'จะลบ');
    expectErr(c, `dbRestore_('Vendors', __a[0])`, 'RULE', /ยังไม่ได้ถูกลบ/, v.vendor_id);
  });
  test('กู้คืนไม่ได้ถ้ามีรายการซ้ำเกิดขึ้นระหว่างที่ถูกลบ', () => {
    const v = ins('Vendors', { name: 'กู้ชน', tax_id: '5555555555555' });
    call(c, `dbSoftDelete_('Vendors', __a[0])`, v.vendor_id);
    ins('Vendors', { name: 'ตัวใหม่', tax_id: '5555555555555' });
    expectErr(c, `dbRestore_('Vendors', __a[0])`, 'VALIDATION', /ซ้ำ/, v.vendor_id);
  });
  test('ตารางเพิ่มอย่างเดียว (BudgetTransactions) แก้/ลบไม่ได้', () => {
    const act = rows(c, 'Activities')[0];
    const t = ins('BudgetTransactions', { activity_id: act.activity_id, txn_type: 'ADJUST', amount: -5, txn_date: '2026-12-11' });
    assert.strictEqual(t.amount, -5, 'ADJUST ติดลบได้');
    expectErr(c, `dbUpdate_('BudgetTransactions', __a[0], {amount: 1})`, 'FORBIDDEN', /เพิ่มอย่างเดียว/, t.txn_id);
    expectErr(c, `dbSoftDelete_('BudgetTransactions', __a[0])`, 'FORBIDDEN', /เพิ่มอย่างเดียว/, t.txn_id);
  });
  test('Audit: ปิดบังเลขบัญชี และบันทึกผู้กระทำการ', () => {
    const v = ins('Vendors', { name: 'มีบัญชี' });
    ins('VendorBank', { vendor_id: v.vendor_id, bank_name: 'กรุงไทย', account_no: '1234567890' });
    const log = auditRows(c).filter(r => r.table_name === 'VendorBank' && r.action === 'CREATE')[0];
    assert(log.new_json.indexOf('1234567890') < 0, 'ห้ามมีเลขบัญชีเต็ม');
    assert(log.new_json.indexOf('***7890') >= 0);
    call(c, `setActor_('somebody@gmail.com')`);
    ins('Vendors', { name: 'ผู้กระทำ' });
    call(c, `setActor_(null)`);
    const l2 = auditRows(c).filter(r => r.table_name === 'Vendors' && r.action === 'CREATE').pop();
    assert.strictEqual(l2.user_id, 'somebody@gmail.com');
  });
}

// ================================================================ 2. Auth.gs
section('2. Auth.gs — เข้าสู่ระบบด้วยชื่อผู้ใช้/รหัสผ่าน');
{
  const L = (c, u, p) => api(c, null, 'auth.login', { username: u, password: p });
  const addViaApi = (c, data, password) => ok(api(c, c.t.admin, 'users.add', { data, password }));
  test('ล็อกอินสำเร็จได้ Token 64 ตัว; ข้อมูลที่ตอบกลับไม่มีแฮช; Token ไม่ถูกเก็บตรง ๆ', () => {
    const c = boot();
    const r = ok(L(c, 'owner', PW));
    assert.strictEqual(r.token.length, 64);
    assert.strictEqual(r.me.email, ADMIN);
    assert.strictEqual(r.me.username, 'owner');
    assert.strictEqual(r.me.must_change_password, false);
    assert(!JSON.stringify(r).includes('password_hash'));
    assert(![...c.__cache.keys()].some(k => k.indexOf(r.token) >= 0));
    assert(![...c.__cache.values()].some(e => e.v.indexOf(r.token) >= 0));
    ok(api(c, r.token, 'me'));
  });
  test('ชื่อผู้ใช้ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย; รหัสผ่านสนตัวพิมพ์; ช่องว่างถูกปฏิเสธ', () => {
    const c = boot();
    ok(L(c, '  OWNER ', PW));
    fail(L(c, 'owner', PW.toUpperCase()), 'AUTH');
    fail(L(c, '', PW), 'VALIDATION');
    fail(L(c, 'owner', ''), 'VALIDATION');
  });
  test('ข้อความเมื่อผิดเหมือนกันทุกกรณี (ไม่บอกว่ามีชื่อผู้ใช้นี้หรือไม่)', () => {
    const c = boot();
    const a = L(c, 'owner', 'wrong-password-1'), b = L(c, 'nobody', 'wrong-password-1');
    assert.deepStrictEqual(a, b);
    fail(a, 'AUTH', /ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง/);
  });
  test('รหัสผ่านถูกเก็บเป็นแฮชแบบมีเกลือ ไม่ใช่ข้อความตรง ๆ และไม่ซ้ำกันแม้รหัสเดียวกัน', () => {
    const c = world();
    const h = (e) => call(c, `dbGet_('Users', __a[0]).password_hash`, e);
    const h1 = h('staff@gmail.com'), h2 = h('proc@gmail.com');
    assert(/^v1\$2000\$[0-9a-f]{24}\$[0-9a-f]{64}$/.test(h1), h1);
    assert.notStrictEqual(h1, h2, 'รหัสเดียวกันแต่แฮชต้องต่างกัน (salt)');
    assert(!h1.includes(PW));
  });
  test('รหัสผ่านไม่ปรากฏใน Audit Log และฟิลด์แฮชถูกปิดบัง', () => {
    const c = world();
    addViaApi(c, { user_id: 'aud@gmail.com', username: 'aud', display_name: 'ทดสอบ', role_id: 'R_STAFF' }, 'My-Secret-Pass-77');
    const dump = JSON.stringify(auditRows(c));
    assert(!dump.includes('My-Secret-Pass-77'));
    assert(!dump.includes(PW));
    assert(!/v1\$2000\$/.test(dump), 'ต้องไม่มีแฮชใน Audit');
    assert(/\*\*\*/.test(dump));
  });
  test('ใส่ผิด 5 ครั้งถูกล็อก 15 นาที แม้รหัสถูกก็เข้าไม่ได้ แล้วปลดเองเมื่อพ้นเวลา', () => {
    const c = boot();
    for (let i = 0; i < 5; i++) fail(L(c, 'owner', 'wrong-pass-' + i), 'AUTH');
    fail(L(c, 'owner', PW), 'RATE_LIMIT', /ล็อก/);
    c.__offsetMs += 901 * 1000;
    ok(L(c, 'owner', PW));
  });
  test('ล็อกอินสำเร็จแล้วตัวนับผิดรีเซ็ต', () => {
    const c = boot();
    for (let i = 0; i < 4; i++) fail(L(c, 'owner', 'bad-' + i), 'AUTH');
    ok(L(c, 'owner', PW));
    for (let i = 0; i < 4; i++) fail(L(c, 'owner', 'bad-' + i), 'AUTH');
    ok(L(c, 'owner', PW));
  });
  test('ผู้ใช้ที่ปิดการใช้งาน: เข้าไม่ได้ และ Session เดิมใช้ไม่ได้ทันที', () => {
    const c = world();
    ok(api(c, c.t.staff, 'me'));
    ok(api(c, c.t.admin, 'resource.update', { resource: 'users', id: 'staff@gmail.com', data: { is_active: false } }));
    fail(api(c, c.t.staff, 'me'), 'AUTH');
    fail(L(c, 'staff', PW), 'AUTH', /ไม่ถูกต้อง/);
  });
  test('บัญชีที่ยังไม่ได้ตั้งรหัสผ่านเข้าไม่ได้ (ผู้ดูแลคนแรกจากการติดตั้ง)', () => {
    const c = buildContext({ files: ALL_FILES });
    c.__run('setupDatabase()'); c.__opts = c.__opts || {};
    fail(L(c, 'owner', PW), 'AUTH');
    const todo = c.__run('computeSetupTodo_(getDbSpreadsheet_())');
    assert(todo.some(t => /ยังไม่มีชื่อผู้ใช้\/รหัสผ่าน/.test(t.text)), JSON.stringify(todo));
  });
  test('เพิ่มผู้ใช้: ต้องมีชื่อผู้ใช้ รูปแบบถูก ไม่ซ้ำ (ไม่สนตัวพิมพ์) และรหัสผ่านผ่านเกณฑ์', () => {
    const c = world();
    const A = (data, pw) => api(c, c.t.admin, 'users.add', { data, password: pw });
    const base = { user_id: 'n1@gmail.com', username: 'nn1', display_name: 'นายหนึ่ง', role_id: 'R_STAFF' };
    fail(A(Object.assign({}, base, { username: '' })), 'VALIDATION', /ชื่อผู้ใช้/);
    fail(A(Object.assign({}, base, { username: 'a b' })), 'VALIDATION', /ชื่อผู้ใช้ต้องยาว/);
    fail(A(Object.assign({}, base, { username: 'ab' })), 'VALIDATION', /ชื่อผู้ใช้ต้องยาว/);
    fail(A(base, 'short'), 'VALIDATION', /อย่างน้อย 8/);
    fail(A(base, 'password1'), 'VALIDATION', /เดาง่าย/);
        fail(A(Object.assign({}, base, { username: 'longname1' }), 'longname1'), 'VALIDATION', /เหมือนชื่อผู้ใช้/);
    const okRes = ok(A(base, 'Fine-pass-88'));
    assert.strictEqual(okRes.tempPassword, null, 'กำหนดเองไม่ต้องส่งรหัสกลับ');
    assert(!JSON.stringify(okRes).includes('password_hash'));
    fail(A(Object.assign({}, base, { user_id: 'n2@gmail.com', username: 'NN1' }), 'Fine-pass-88'), 'VALIDATION', /ซ้ำ/);
    fail(A(Object.assign({}, base, { user_id: 'n3@gmail.com', username: 'nn3', role_id: 'R_NOPE' }), 'Fine-pass-88'), 'VALIDATION');
    fail(A(Object.assign({}, base, { user_id: 'n4@gmail.com', username: 'nn4', role_id: 'R_ADMIN' }), 'Short-admin'), 'VALIDATION', /อย่างน้อย 12/);
    fail(api(c, c.t.director, 'users.add', { data: base }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'users.add', { data: base }), 'FORBIDDEN');
  });
  test('ไม่ระบุรหัส: ระบบสุ่มให้ (ผ่านเกณฑ์ ใช้เข้าระบบได้ และต้องเปลี่ยนเมื่อเข้าครั้งแรก)', () => {
    const c = world();
    const r = ok(api(c, c.t.admin, 'users.add', { data: { user_id: 'gen@gmail.com', username: 'gen', display_name: 'สุ่ม', role_id: 'R_STAFF' } }));
    assert(/^[A-Za-z0-9]{12}$/.test(r.tempPassword), r.tempPassword);
    assert(/[A-Z]/.test(r.tempPassword) && /[a-z]/.test(r.tempPassword) && /[0-9]/.test(r.tempPassword));
    const lg = ok(L(c, 'gen', r.tempPassword));
    assert.strictEqual(lg.me.must_change_password, true);
    const adm = ok(api(c, c.t.admin, 'users.add', { data: { user_id: 'gen2@gmail.com', username: 'gen2', display_name: 'ผอ.สุ่ม', role_id: 'R_ADMIN' } }));
    assert.strictEqual(adm.tempPassword.length, 14, 'ผู้ดูแลระบบได้รหัสยาวกว่า');
  });
  test('ต้องเปลี่ยนรหัสก่อนใช้งานอื่น: ทุกคำสั่งถูกบล็อกยกเว้นเปลี่ยนรหัส/ออกจากระบบ/me', () => {
    const c = world();
    const r = ok(api(c, c.t.admin, 'users.add', { data: { user_id: 'nw@gmail.com', username: 'newuser99', display_name: 'ใหม่', role_id: 'R_PROCUREMENT' }, password: 'Temp-pass-12' }));
    const t = ok(L(c, 'newuser99', 'Temp-pass-12')).token;
    fail(api(c, t, 'app.bootstrap'), 'PASSWORD_CHANGE');
    fail(api(c, t, 'resource.list', { resource: 'vendors' }), 'PASSWORD_CHANGE');
    assert.strictEqual(ok(api(c, t, 'me')).must_change_password, true);
    fail(api(c, t, 'auth.changePassword', { oldPassword: 'wrong-old-pass', newPassword: 'Brand-new-pass-9' }), 'AUTH_PASSWORD', /เดิมไม่ถูกต้อง/);
    fail(api(c, t, 'auth.changePassword', { oldPassword: 'Temp-pass-12', newPassword: 'Temp-pass-12' }), 'VALIDATION', /ไม่เหมือนรหัสเดิม/);
    fail(api(c, t, 'auth.changePassword', { oldPassword: 'Temp-pass-12', newPassword: 'short' }), 'VALIDATION');
    fail(api(c, t, 'auth.changePassword', { oldPassword: 'Temp-pass-12', newPassword: 'newuser99' }), 'VALIDATION', /เหมือนชื่อผู้ใช้/);
    const ch = ok(api(c, t, 'auth.changePassword', { oldPassword: 'Temp-pass-12', newPassword: 'Brand-new-pass-9' }));
    assert.strictEqual(ch.me.must_change_password, false);
    fail(api(c, t, 'me'), 'AUTH');
    ok(api(c, ch.token, 'resource.list', { resource: 'vendors' }));
    fail(L(c, 'newuser99', 'Temp-pass-12'), 'AUTH');
    ok(L(c, 'newuser99', 'Brand-new-pass-9'));
    const a = JSON.stringify(auditRows(c));
    assert(!a.includes('Brand-new-pass-9') && !a.includes('Temp-pass-12'));
    assert(auditRows(c).some(x => /เปลี่ยนรหัสผ่านด้วยตนเอง/.test(x.note || '')));
  });
  test('ผู้ดูแลรีเซ็ตรหัสให้ผู้อื่น: รหัสเก่าใช้ไม่ได้ Session เก่าหลุดทันที ปลดล็อกบัญชี และต้องเปลี่ยนเมื่อเข้าครั้งแรก', () => {
    const c = world();
    for (let i = 0; i < 5; i++) fail(L(c, 'staff', 'bad-' + i), 'AUTH');
    fail(L(c, 'staff', PW), 'RATE_LIMIT');
    const r = ok(api(c, c.t.admin, 'users.resetPassword', { id: 'staff@gmail.com' }));
    assert(r.tempPassword && r.tempPassword.length === 12);
    fail(api(c, c.t.staff, 'me'), 'AUTH');
    fail(L(c, 'staff', PW), 'AUTH');
    const lg = ok(L(c, 'staff', r.tempPassword));
    assert.strictEqual(lg.me.must_change_password, true);
    const r2 = ok(api(c, c.t.admin, 'users.resetPassword', { id: 'staff@gmail.com', password: 'Typed-by-admin-5' }));
    assert.strictEqual(r2.tempPassword, null);
    ok(L(c, 'staff', 'Typed-by-admin-5'));
    assert(!JSON.stringify(auditRows(c)).includes('Typed-by-admin-5'));
    assert(auditRows(c).some(x => /ผู้ดูแลระบบรีเซ็ตรหัสผ่าน/.test(x.note || '')));
  });
  test('ข้อจำกัดการรีเซ็ต: ตนเอง/ผู้ไม่มีสิทธิ์/ไม่พบผู้ใช้/รหัสอ่อน/ผู้ดูแลต้องใช้รหัสยาว', () => {
    const c = world();
    fail(api(c, c.t.admin, 'users.resetPassword', { id: ADMIN }), 'RULE', /ตนเอง/);
    fail(api(c, c.t.staff, 'users.resetPassword', { id: 'proc@gmail.com' }), 'FORBIDDEN');
    fail(api(c, c.t.director, 'users.resetPassword', { id: 'proc@gmail.com' }), 'FORBIDDEN');
    fail(api(c, c.t.admin, 'users.resetPassword', { id: 'ghost@gmail.com' }), 'NOT_FOUND');
    fail(api(c, c.t.admin, 'users.resetPassword', { id: 'staff@gmail.com', password: '12345678' }), 'VALIDATION', /เดาง่าย/);
    const adm2 = call(c, "ensureAdminUser_('', 'แอดมินสอง', 'adm2', 'Admin-two-pass-1')").userId;
    assert.match(adm2, /^u-\d{4}$/);
    fail(api(c, c.t.admin, 'users.resetPassword', { id: adm2, password: 'short-pass' }), 'VALIDATION', /อย่างน้อย 12/);
  });
  test('แฮชและฟิลด์รหัสผ่านไม่หลุดออกไปหน้าเว็บ และแก้ผ่านหน้าแก้ไขผู้ใช้ไม่ได้', () => {
    const c = world();
    const list = ok(api(c, c.t.admin, 'resource.list', { resource: 'users' }));
    assert(list.length >= 5);
    list.forEach(u => assert(!('password_hash' in u)));
    assert(!JSON.stringify(ok(api(c, c.t.admin, 'resource.get', { resource: 'users', id: 'staff@gmail.com' }))).includes('password_hash'));
    const meta = ok(api(c, c.t.admin, 'app.bootstrap')).resources.users;
    assert(!meta.columns.some(x => x.name === 'password_hash'));
    assert(meta.columns.some(x => x.name === 'username'));
    const before = call(c, `dbGet_('Users', 'staff@gmail.com').password_hash`);
    const up = ok(api(c, c.t.admin, 'resource.update', { resource: 'users', id: 'staff@gmail.com', data: { password_hash: 'v1$1$x$y', must_change_password: true, display_name: 'ชื่อใหม่' } }));
    assert(!('password_hash' in up));
    assert.strictEqual(call(c, `dbGet_('Users', 'staff@gmail.com').password_hash`), before);
    assert.strictEqual(call(c, `dbGet_('Users', 'staff@gmail.com').must_change_password`), false);
    ok(L(c, 'staff', PW));
    ok(api(c, c.t.admin, 'resource.update', { resource: 'users', id: 'staff@gmail.com', data: { username: 'Staff.New' } }));
    ok(L(c, 'staff.new', PW));
    fail(api(c, c.t.admin, 'resource.update', { resource: 'users', id: 'staff@gmail.com', data: { username: '' } }), 'VALIDATION', /ลบชื่อผู้ใช้ไม่ได้/);
  });
  test('สร้างผู้ใช้ผ่าน resource.create ไม่ได้อีกต่อไป (ต้องใช้ users.add เพื่อตั้งรหัสพร้อมกัน)', () => {
    const c = world();
    fail(api(c, c.t.admin, 'resource.create', { resource: 'users', data: { user_id: 'z@gmail.com', display_name: 'z', role_id: 'R_STAFF' } }), 'FORBIDDEN');
  });
  test('ensureAdminUser_ (เมนูสเปรดชีต): ตั้งชื่อผู้ใช้/รหัส ต้องผ่านเกณฑ์ผู้ดูแล, ผู้ใช้เดิมไม่ทับรหัสเดิมถ้าไม่ส่งรหัส', () => {
    const c = buildContext({ files: ALL_FILES });
    c.__run('setupDatabase()');
    assert.throws(() => c.__run("ensureAdminUser_('owner@school.example', '', 'owner', 'short')"), /อย่างน้อย 12/);
    assert.throws(() => c.__run("ensureAdminUser_('owner@school.example', '', '', 'Owner-pass-12345')"), /ต้องระบุชื่อผู้ใช้/);
    const r = c.__run("ensureAdminUser_('owner@school.example', '', 'owner', 'Owner-pass-12345')");
    assert.strictEqual(r.created, false);
    const lg = ok(L(c, 'owner', 'Owner-pass-12345'));
    assert.strictEqual(lg.me.must_change_password, true, 'รหัสจากเมนูเป็นรหัสชั่วคราว');
    const h1 = c.__run("dbGet_('Users','owner@school.example').password_hash");
    c.__run("dbInvalidate_()");
    c.__run("ensureAdminUser_('owner@school.example', '', 'owner', '')");
    assert.strictEqual(c.__run("dbGet_('Users','owner@school.example').password_hash"), h1);
  });
  test('รัน addAdminUser จากตัวแก้ไข (ไม่มีกล่องถาม): อ่านจาก Script properties แล้วลบค่าทิ้ง ไม่ค้างรหัส', () => {
    const c = buildContext({ files: ALL_FILES });
    c.__run('setupDatabase()');
    assert.throws(() => c.__run('addAdminUser()'), /Script properties/);
    ['ADMIN_EMAIL', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'].forEach((k, i) => c.__run(`PropertiesService.getScriptProperties().setProperty('${k}', '${['Owner@School.example', 'admin', 'Owner-pass-12345'][i]}')`));
    c.__run('addAdminUser()');
    ok(L(c, 'admin', 'Owner-pass-12345'));
    ['ADMIN_EMAIL', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'ADMIN_NAME'].forEach(k => assert.strictEqual(c.__run(`PropertiesService.getScriptProperties().getProperty('${k}')`), null));
  });
  test('Session หมดเมื่อรหัสผ่านถูกเปลี่ยนด้วยวิธีใดก็ตาม (password_changed_at เปลี่ยน)', () => {
    const c = world();
    ok(api(c, c.t.staff, 'me'));
    call(c, `userSetPassword_('staff@gmail.com', 'Other-pass-4321', { mustChange: false })`);
    fail(api(c, c.t.staff, 'me'), 'AUTH');
  });
  test('เปลี่ยนบทบาทแล้วสิทธิ์เปลี่ยนทันทีโดยไม่ต้องล็อกอินใหม่', () => {
    const c = world();
    fail(api(c, c.t.staff, 'resource.list', { resource: 'vendors' }), 'FORBIDDEN');
    ok(api(c, c.t.admin, 'resource.update', { resource: 'users', id: 'staff@gmail.com', data: { role_id: 'R_PROCUREMENT' } }));
    ok(api(c, c.t.staff, 'resource.list', { resource: 'vendors' }));
  });
  test('Session หมดอายุ 6 ชม. แต่ใช้งานต่อเนื่องได้ถึงเพดาน 12 ชม.', () => {
    const c = boot();
    const t1 = login(c, ADMIN);
    c.__offsetMs += 6 * 3600 * 1000 + 1000;
    fail(api(c, t1, 'me'), 'AUTH', /หมดเวลา/);
    const t2 = login(c, ADMIN);
    c.__offsetMs += 5 * 3600 * 1000; ok(api(c, t2, 'me'));
    c.__offsetMs += 5 * 3600 * 1000; ok(api(c, t2, 'me'));
    c.__offsetMs += 2.5 * 3600 * 1000; fail(api(c, t2, 'me'), 'AUTH');
  });
  test('Token ผิดรูปแบบ/ว่าง/ยาวเกิน/ออกจากระบบแล้ว → AUTH', () => {
    const c = boot();
    [null, undefined, '', 'abc', 'x'.repeat(500), 12345].forEach(t => fail(api(c, t, 'me'), 'AUTH'));
    const t = login(c, ADMIN);
    ok(api(c, t, 'auth.logout'));
    fail(api(c, t, 'me'), 'AUTH');
  });
  test('บันทึก Audit การเข้าสู่ระบบ (สำเร็จ/ไม่สำเร็จ) และเวลาเข้าใช้ล่าสุด', () => {
    const c = boot();
    api(c, null, 'auth.login', { username: 'owner', password: 'wrong-password-1' });
    api(c, null, 'auth.login', { username: 'owner', password: PW });
    const logins = auditRows(c).filter(r => r.action === 'LOGIN');
    assert.deepStrictEqual(logins.map(l => l.note), ['เข้าสู่ระบบไม่สำเร็จ', 'เข้าสู่ระบบสำเร็จ']);
    assert(logins.every(l => l.user_id === ADMIN));
    assert(/^\d{4}-/.test(rows(c, 'Users')[0].last_login_at));
    api(c, null, 'auth.login', { username: 'stranger', password: 'whatever-pass-1' });
    assert.strictEqual(auditRows(c).filter(r => r.action === 'LOGIN').length, 2, 'ไม่ลง Audit ให้คนที่ไม่มีบัญชี');
  });
}

// ================================================================ 3. สิทธิ์ + API
section('3. สิทธิ์ตามบทบาท (ตรวจฝั่งเซิร์ฟเวอร์) และ API');
{
  const c = world();
  const list = (who, res) => api(c, c.t[who], 'resource.list', { resource: res });

  test('ต้องมี Token ทุกคำสั่ง (ยกเว้นขอ/ยืนยัน OTP) และไม่รู้จักคำสั่ง → NOT_FOUND', () => {
    fail(api(c, null, 'resource.list', { resource: 'vendors' }), 'AUTH');
    fail(api(c, c.t.admin, 'no.such.action'), 'NOT_FOUND');
    fail(api(c, c.t.admin, 'resource.list', { resource: 'nope' }), 'NOT_FOUND');
    fail(api(c, c.t.admin, 'resource.create', { resource: 'docTypes', data: {} }), 'FORBIDDEN', /ไม่รองรับ/);
    fail(api(c, c.t.admin, 'resource.delete', { resource: 'roles', id: 'R_STAFF' }), 'FORBIDDEN');
  });
  test('ครู: ดูผู้ใช้/ผู้ขาย/โครงการ/ตั้งค่าไม่ได้ แต่เปิด Dashboard ได้', () => {
    ['users', 'vendors', 'projects', 'settings', 'vendorBank', 'permissions'].forEach(r => fail(list('staff', r), 'FORBIDDEN'));
    ok(api(c, c.t.staff, 'dashboard.get'));
  });
  test('เจ้าหน้าที่พัสดุ: เพิ่ม/แก้ผู้ขายได้ ลบไม่ได้ และไม่เห็นบัญชีธนาคาร/ตั้งค่า', () => {
    const v = ok(api(c, c.t.proc, 'resource.create', { resource: 'vendors', data: { name: 'ร้านพัสดุ' } }));
    ok(api(c, c.t.proc, 'resource.update', { resource: 'vendors', id: v.vendor_id, data: { phone: '02' } }));
    fail(api(c, c.t.proc, 'resource.delete', { resource: 'vendors', id: v.vendor_id }), 'FORBIDDEN');
    fail(list('proc', 'vendorBank'), 'FORBIDDEN');
    fail(list('proc', 'settings'), 'FORBIDDEN');
  });
  test('เจ้าหน้าที่การเงิน: จัดการบัญชีธนาคารได้ แต่เพิ่มผู้ขายไม่ได้; ผอ. ดูผู้ใช้ได้แต่เพิ่มไม่ได้', () => {
    const v = ok(api(c, c.t.admin, 'resource.create', { resource: 'vendors', data: { name: 'ร้านมีบัญชี' } }));
    ok(api(c, c.t.fin, 'resource.create', { resource: 'vendorBank', data: { vendor_id: v.vendor_id, bank_name: 'กรุงไทย', account_no: '123-456-7890' } }));
    fail(api(c, c.t.fin, 'resource.create', { resource: 'vendors', data: { name: 'x' } }), 'FORBIDDEN');
    ok(list('director', 'users'));
    fail(api(c, c.t.director, 'resource.create', { resource: 'users', data: { user_id: 'a@b.co', display_name: 'a', role_id: 'R_STAFF' } }), 'FORBIDDEN');
  });
  test('ผู้ดูแลระบบแก้สิทธิ์ของบทบาทอื่นได้ผลทันที แต่แก้สิทธิ์ของ R_ADMIN ไม่ได้ (กันล็อกตัวเอง)', () => {
    fail(api(c, c.t.admin, 'resource.update', { resource: 'permissions', pk: { role_id: 'R_ADMIN', module: 'users' }, data: { can_edit: false } }), 'RULE', /ผู้ดูแลระบบ/);
    fail(api(c, c.t.admin, 'resource.create', { resource: 'permissions', data: { role_id: 'R_ADMIN', module: 'audit', can_edit: true } }), 'RULE');
    fail(list('staff', 'vendors'), 'FORBIDDEN');
    ok(api(c, c.t.admin, 'resource.create', { resource: 'permissions', data: { role_id: 'R_STAFF', module: 'vendors', can_view: true } }));
    ok(list('staff', 'vendors'));
  });
  test('ข้อผิดพลาดภายในไม่เปิดเผยรายละเอียดระบบ แต่ให้รหัสอ้างอิง', () => {
    c.__run(`API_ROUTES_['boom'] = function () { var a = null; return a.secret.x; }`);
    const r = api(c, c.t.admin, 'boom');
    fail(r, 'INTERNAL', /รหัสอ้างอิง [0-9a-f]{8}/);
    assert(!/null|TypeError|secret|\bat\b/.test(r.message), r.message);
  });
  test('ฟังก์ชัน global ที่หน้าเว็บเรียกได้ มีเฉพาะที่ตั้งใจ (ที่เหลือลงท้ายด้วย _)', () => {
    const names = [];
    fs.readdirSync(SERVER).filter(f => f.endsWith('.gs')).forEach(f => {
      const src = fs.readFileSync(path.join(SERVER, f), 'utf8');
      for (const m of src.matchAll(/^function ([A-Za-z0-9]+)\(/gm)) names.push(m[1]);
    });
    assert.deepStrictEqual(names.sort(), ['addAdminUser', 'apiCall', 'checkSetup', 'doGet', 'onEdit', 'onOpen', 'repairSeedData', 'setupDatabase', 'verifyDatabase']);
  });
  test('ฟังก์ชันติดตั้งทั้งหมดป้องกันด้วย assertOwner_', () => {
    const src = fs.readFileSync(path.join(SERVER, 'Setup.gs'), 'utf8');
    ['setupDatabase', 'verifyDatabase', 'checkSetup', 'addAdminUser', 'repairSeedData'].forEach(fn => {
      const body = src.slice(src.indexOf('function ' + fn + '('), src.indexOf('function ' + fn + '(') + 200);
      assert(/assertOwner_\(\)/.test(body), fn);
    });
  });
  test('bootstrap ส่งเฉพาะทรัพยากรที่ผู้ใช้ดูได้ พร้อมคำอธิบายคอลัมน์และคำสั่งที่ทำได้', () => {
    const adm = ok(api(c, c.t.admin, 'app.bootstrap'));
    const stf = ok(api(c, c.t.staff, 'app.bootstrap'));
    assert(adm.resources.users && adm.resources.vendorBank);
    assert(!stf.resources.users && !stf.resources.vendorBank && !stf.resources.projects);
    assert.deepStrictEqual(adm.resources.vendors.ops.sort(), ['create', 'delete', 'get', 'list', 'restore', 'update']);
    const pr = adm.resources.activities.columns.find(x => x.name === 'project_id');
    assert.strictEqual(pr.fkResource, 'projects');
    assert(!adm.resources.users.columns.some(x => ['created_at', 'is_deleted', 'school_id'].includes(x.name)));
    assert.strictEqual(adm.fiscalYears.filter(f => f.is_current).length, 1);
  });
  test('ค่าที่ผู้ใช้เลือกล่าสุด: จำรายบุคคล ไม่ซ้ำแถว และรับเฉพาะคีย์ที่อนุญาต', () => {
    const s1 = ok(api(c, c.t.staff, 'prefs.set', { values: { vat_enabled: true, delivery_days: 7, 'ui.theme': 'dark' } }));
    assert.deepStrictEqual(s1, { vat_enabled: 'true', delivery_days: '7', 'ui.theme': 'dark' });
    ok(api(c, c.t.staff, 'prefs.set', { key: 'delivery_days', value: 30 }));
    assert.strictEqual(ok(api(c, c.t.staff, 'prefs.get')).delivery_days, '30');
    assert.strictEqual(rows(c, 'UserPrefs').filter(r => r.user_id === 'staff@gmail.com' && r.pref_key === 'delivery_days').length, 1);
    assert.deepStrictEqual(ok(api(c, c.t.proc, 'prefs.get')), {});
    fail(api(c, c.t.staff, 'prefs.set', { key: 'role_id', value: 'R_ADMIN' }), 'VALIDATION');
    fail(api(c, c.t.staff, 'prefs.set', { key: 'unit', value: '=1+1' }), 'VALIDATION');
  });
  test('ประวัติการใช้งาน (Audit): เฉพาะผู้มีสิทธิ์ เรียงใหม่ก่อน และแบ่งหน้าได้', () => {
    fail(api(c, c.t.staff, 'audit.list'), 'FORBIDDEN');
    const a = ok(api(c, c.t.admin, 'audit.list', { limit: 3 }));
    assert.strictEqual(a.rows.length, 3);
    assert(a.total > 3);
    assert(a.rows[0].at >= a.rows[2].at);
    assert.strictEqual(ok(api(c, c.t.admin, 'audit.list', { limit: 3, offset: 3 })).rows[0].log_id !== a.rows[0].log_id, true);
    assert(ok(api(c, c.t.director, 'audit.list', { action: 'LOGIN' })).rows.every(r => r.action === 'LOGIN'));
  });
  test('รายชื่อผู้ใช้สำหรับเลือก (lookup) เปิดให้ทุกบทบาท แต่ไม่เปิดเผยข้อมูลเกินจำเป็น', () => {
    const u = ok(api(c, c.t.staff, 'lookup.users'));
    assert(u.length >= 5);
    assert(!('last_login_at' in u[0]) && !('phone' in u[0]));
  });
}

// ================================================================ 4. กติกาข้อมูลหลัก
section('4. ข้อมูลหลัก — ผู้ใช้');
{
  const c = world();
  const A = (action, p) => api(c, c.t.admin, action, p);
  test('เพิ่มผู้ใช้: ได้รหัส u-000N อัตโนมัติ, อีเมลไม่บังคับและเป็นตัวพิมพ์เล็ก, ชื่อผู้ใช้ซ้ำไม่ได้, ตรวจบทบาท/หน้าที่', () => {
    const U = (d) => A('users.add', { data: Object.assign({ username: 'u' + Math.random().toString(36).slice(2, 8), display_name: 'x', role_id: 'R_STAFF' }, d), password: 'Fine-pass-88' });
    const u = ok(U({ email: ' New.User@Gmail.com ', username: 'newuser', display_name: 'นายใหม่', duty_codes: 'HEAD_OFFICER,HEAD_OFFICER' })).user;
    assert.match(u.user_id, /^u-\d{4}$/);
    assert.strictEqual(u.email, 'new.user@gmail.com');
    assert.strictEqual(u.duty_codes, 'HEAD_OFFICER', 'ตัดค่าซ้ำ');
    const u2 = ok(U({})).user;   // ไม่มีอีเมลก็ได้
    assert.strictEqual(u2.email, '');
    assert.notStrictEqual(u2.user_id, u.user_id);
    assert.strictEqual(Number(u2.user_id.slice(2)), Number(u.user_id.slice(2)) + 1, 'เลขรันต่อเนื่อง');
    fail(U({ username: 'NewUser' }), 'VALIDATION', /ซ้ำ|มี.*อยู่แล้ว/);
    fail(U({ email: 'not-an-email' }), 'VALIDATION', /อีเมล/);
    fail(U({ role_id: 'R_NOPE' }), 'VALIDATION', /ไม่พบข้อมูลที่อ้างอิง/);
    fail(U({ duty_codes: 'KING' }), 'VALIDATION', /ไม่อยู่ในรายการ/);
    const supplied = ok(U({ user_id: 'hacker@x.y' })).user;
    assert.match(supplied.user_id, /^u-\d{4}$/, 'รหัสที่ส่งมาถูกเมิน');
  });
  test('ห้ามปิด/ลบ/เปลี่ยนบทบาทของตนเอง', () => {
    fail(A('resource.update', { resource: 'users', id: ADMIN, data: { is_active: false } }), 'RULE', /ตนเอง/);
    fail(A('resource.update', { resource: 'users', id: ADMIN, data: { role_id: 'R_STAFF' } }), 'RULE', /ตนเอง/);
    fail(A('resource.delete', { resource: 'users', id: ADMIN }), 'RULE', /ตนเอง/);
  });
  test('ต้องเหลือผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คนเสมอ', () => {
    const fakeCtx = { email: 'someone.else@x.y' };
    const adminRow = call(c, `dbGet_('Users', __a[0])`, ADMIN);
    c.__a = [fakeCtx, adminRow];
    assert.throws(() => c.__run(`RESOURCE_RULES_.users.beforeDelete(__a[0], __a[1])`), /ผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน/);
    assert.throws(() => c.__run(`RESOURCE_RULES_.users.beforeUpdate(__a[0], __a[1], {is_active:false})`), /อย่างน้อย 1 คน/);
    ok(A('users.add', { data: { user_id: 'admin2@gmail.com', username: 'admin2', display_name: 'แอดมิน 2', role_id: 'R_ADMIN' } }));
    c.__a = [fakeCtx, adminRow];
    assert.doesNotThrow(() => c.__run(`RESOURCE_RULES_.users.beforeDelete(__a[0], __a[1])`));
  });
  test('ผู้ใช้ที่ถูกลบกู้คืนได้ และ ensureAdminUser_ สร้าง/กู้สิทธิ์ผู้ดูแลได้', () => {
    ok(A('resource.delete', { resource: 'users', id: 'staff@gmail.com' }));
    ok(A('resource.restore', { resource: 'users', id: 'staff@gmail.com' }));
    const first = call(c, `ensureAdminUser_('boss@gmail.com', 'นายบอส', 'boss', 'Boss-pass-123456')`);
    assert.strictEqual(first.created, true);
    assert.match(first.userId, /^u-\d{4}$/);
    assert.strictEqual(rows(c, 'Users').find(u => u.user_id === first.userId).email, 'boss@gmail.com');
    const again = call(c, `ensureAdminUser_('', 'นายบอส', 'boss', '')`);   // อ้างด้วยชื่อผู้ใช้
    assert.strictEqual(again.created, false); assert.strictEqual(again.userId, first.userId);
    ok(A('resource.delete', { resource: 'users', id: first.userId }));
    call(c, `ensureAdminUser_('', '', 'boss', '')`);
    const b = rows(c, 'Users').find(u => u.user_id === first.userId);
    assert.strictEqual(b.is_deleted, false); assert.strictEqual(b.role_id, 'R_ADMIN');
  });
}

section('4. ข้อมูลหลัก — ค่าตั้งต้นและค่าตามกฎหมาย');
{
  const c = world();
  const A = (action, p) => api(c, c.t.admin, action, p);
  const setv = (key, value) => A('resource.update', { resource: 'settings', id: key, data: { value } });
  test('Settings แก้ได้เฉพาะ "ค่า" และตรวจช่วง/ชนิด', () => {
    fail(A('resource.update', { resource: 'settings', id: 'ui.theme', data: { label_th: 'x' } }), 'RULE', /เฉพาะ/);
    fail(A('resource.update', { resource: 'settings', id: 'ui.theme', data: { value: 'pink' } }), 'VALIDATION', /light, dark/);
    fail(setv('ui.font_scale', '200'), 'VALIDATION', /ไม่มากกว่า/);
    fail(setv('ui.font_scale', '99.5'), 'VALIDATION', /จำเป็นต้อง|จำนวนเต็ม/);
    fail(setv('terms.delivery_days', ''), 'VALIDATION', /ห้ามเว้นว่าง/);
    fail(setv('workflow.warn_date_order', 'maybe'), 'VALIDATION', /true หรือ false/);
    fail(setv('fiscal.current_be', '2571'), 'RULE', /อัตโนมัติ/);
    assert.strictEqual(ok(setv('ui.font_scale', '110')).value, '110');
  });
  test('ค่าตามกฎหมาย: ต้องระบุแหล่งอ้างอิงจึงยืนยันได้ และแก้ค่าแล้วต้องยืนยันใหม่', () => {
    fail(A('setting.verify', { key: 'wht.rate' }), 'VALIDATION', /แหล่งอ้างอิง/);
    const v = ok(A('setting.verify', { key: 'wht.rate', source: 'หนังสือเวียนทดสอบ 1/2570' }));
    assert.strictEqual(v.verified, true); assert.strictEqual(v.verified_by, ADMIN);
    assert(v.note.indexOf('หนังสือเวียนทดสอบ') >= 0);
    const u = ok(setv('wht.rate', '3'));
    assert.strictEqual(u.verified, false); assert.strictEqual(u.verified_by, '');
    const log = auditRows(c).filter(r => r.table_name === 'Settings' && r.record_id === 'wht.rate').pop();
    assert.strictEqual(log.action, 'SETTING_CHANGE');
    fail(setv('wht.rate', '150'), 'VALIDATION', /ไม่มากกว่า 100/);
  });
  test('ค่าตามกฎหมายที่ยังว่าง (vat.rate) ยืนยันไม่ได้ และไม่ใช่ค่ากฎหมายก็ไม่ต้องยืนยัน', () => {
    fail(A('setting.verify', { key: 'vat.rate', source: 'อะไรสักอย่าง' }), 'RULE', /กรอกค่าก่อน/);
    fail(A('setting.verify', { key: 'ui.theme', source: 'อะไรสักอย่าง' }), 'RULE', /ไม่ใช่ค่าตามกฎหมาย/);
    ok(setv('vat.rate', '7'));
    assert.strictEqual(ok(A('setting.verify', { key: 'vat.rate', source: 'ประกาศทดสอบ' })).verified, true);
    fail(api(c, c.t.fin, 'setting.verify', { key: 'vat.rate', source: 'x y z' }), 'FORBIDDEN');
  });
  test('วิธีจัดซื้อจัดจ้าง: วงเงินต่ำสุดต้องไม่เกินสูงสุด, ยืนยันต้องมีอ้างอิง, แก้แล้วยืนยันใหม่, แก้สถานะยืนยันตรง ๆ ไม่ได้', () => {
    fail(A('resource.create', { resource: 'methods', data: { name_th: 'ทดสอบ', doc_set: 'X', min_amount: 100, max_amount: 50 } }), 'VALIDATION', /ขั้นต่ำ/);
    fail(A('resource.update', { resource: 'methods', id: 'MTH-001', data: { is_verified: true } }), 'RULE', /ปุ่ม/);
    fail(A('method.verify', { method_id: 'MTH-001' }), 'VALIDATION', /อ้างอิง/);
    const m = ok(A('method.verify', { method_id: 'MTH-001', source: 'ระเบียบทดสอบ ข้อ 1' }));
    assert.strictEqual(m.is_verified, true); assert.strictEqual(m.legal_ref, 'ระเบียบทดสอบ ข้อ 1');
    const m2 = ok(A('resource.update', { resource: 'methods', id: 'MTH-001', data: { max_amount: 12345 } }));
    assert.strictEqual(m2.is_verified, false);
    assert.strictEqual(m2.max_amount, 12345);
    ok(A('resource.update', { resource: 'methods', id: 'MTH-001', data: { note: 'หมายเหตุ' } }));
  });
  test('รายการที่ต้องตั้งค่า (setup.todo) ลดลงเมื่อยืนยันแล้ว และดูได้เฉพาะผู้มีสิทธิ์', () => {
    const todo = ok(A('setup.todo'));
    assert(todo.some(t => /กรอกข้อมูลโรงเรียน/.test(t.text)));
    const legal = todo.find(x => /ตรวจและยืนยันค่าที่อิงกฎหมาย/.test(x.text));
    assert(legal && legal.text.indexOf('wht.rate') >= 0, 'wht.rate ถูกแก้ ต้องยืนยันใหม่');
    assert(legal.text.indexOf('vat.rate') < 0, 'vat.rate ยืนยันแล้ว ต้องไม่อยู่ในรายการ');
    assert(todo.some(x => /วิธีจัดซื้อจัดจ้าง/.test(x.text)), 'วิธีจัดซื้อที่แก้แล้วต้องยืนยันใหม่');
    fail(api(c, c.t.staff, 'setup.todo'), 'FORBIDDEN');
  });
  test('ข้อมูลโรงเรียน: เลขผู้เสียภาษีต้อง 13 หลัก และแก้ school_id ไม่ได้', () => {
    fail(A('resource.update', { resource: 'schools', id: 'SCH-001', data: { tax_id: '123' } }), 'VALIDATION', /13 หลัก/);
    const s = ok(A('resource.update', { resource: 'schools', id: 'SCH-001', data: { name_th: 'โรงเรียนทดสอบ', tax_id: '0-9940-00123-45-6' } }));
    assert.strictEqual(s.tax_id, '0994000123456');
    assert.strictEqual(ok(A('app.bootstrap')).school.name_th, 'โรงเรียนทดสอบ');
    assert(!ok(A('setup.todo')).some(t => /กรอกข้อมูลโรงเรียน/.test(t.text)));
  });
}

section('4. ข้อมูลหลัก — ปีงบประมาณ โครงการ กิจกรรม ผู้ขาย ลำดับอนุมัติ');
{
  const c = world();
  const A = (action, p) => api(c, c.t.admin, action, p);
  test('สร้างปีงบประมาณ: ได้รหัสและวันที่เริ่ม-สิ้นสุดอัตโนมัติ, ปีซ้ำไม่ได้, ปี พ.ศ. ต้องสมเหตุผล', () => {
    const f = ok(A('resource.create', { resource: 'fiscalYears', data: { be_year: 2571 } }));
    assert.strictEqual(f.fy_id, 'FY2571');
    assert.strictEqual(f.start_date, '2027-10-01'); assert.strictEqual(f.end_date, '2028-09-30');
    assert.strictEqual(f.is_current, false);
    fail(A('resource.create', { resource: 'fiscalYears', data: { be_year: 2571 } }), 'VALIDATION');
    fail(A('resource.create', { resource: 'fiscalYears', data: { be_year: 1999 } }), 'VALIDATION', /2500-2700/);
    fail(A('resource.create', { resource: 'fiscalYears', data: { be_year: 2572, start_date: '2028-10-01', end_date: '2028-01-01' } }), 'VALIDATION', /หลังวันเริ่ม/);
  });
  test('เปลี่ยนปีปัจจุบัน: มีได้ปีเดียว, ซิงก์ค่าใน Settings, ยกเลิก/ลบ/ปิดปีปัจจุบันไม่ได้', () => {
    fail(A('resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { is_current: false } }), 'RULE', /ปีปัจจุบันเสมอ/);
    fail(A('resource.delete', { resource: 'fiscalYears', id: 'FY2570' }), 'RULE', /ปีงบประมาณปัจจุบัน/);
    fail(A('resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { is_closed: true } }), 'RULE', /ปัจจุบัน/);
    fail(A('resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { be_year: 2999 } }), 'RULE', /ปี พ.ศ./);
    ok(A('resource.update', { resource: 'fiscalYears', id: 'FY2571', data: { is_current: true } }));
    const fy = rows(c, 'FiscalYears');
    assert.deepStrictEqual(fy.filter(f => f.is_current).map(f => f.fy_id), ['FY2571']);
    assert.strictEqual(rows(c, 'Settings').find(s => s.key === 'fiscal.current_be').value, '2571');
    ok(A('resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { is_closed: true } }));
    fail(A('resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { is_current: true } }), 'RULE', /ปิดแล้ว/);
  });
  test('ปีที่ปิดแล้ว: เพิ่มโครงการ/กิจกรรมไม่ได้', () => {
    fail(A('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'ในปีที่ปิด' } }), 'RULE', /ปิดแล้ว/);
  });
  test('โครงการ: รหัสรายปี, ชื่อซ้ำในปีเดียวกันไม่ได้, ย้ายข้ามปีไม่ได้, ลบไม่ได้ถ้ามีกิจกรรม', () => {
    const p1 = ok(A('resource.create', { resource: 'projects', data: { fy_id: 'FY2571', name_th: 'โครงการ ก' } }));
    const p2 = ok(A('resource.create', { resource: 'projects', data: { fy_id: 'FY2571', name_th: 'โครงการ ข' } }));
    assert.strictEqual(p1.project_id, 'PRJ-2571-001'); assert.strictEqual(p2.project_id, 'PRJ-2571-002');
    fail(A('resource.create', { resource: 'projects', data: { fy_id: 'FY2571', name_th: 'โครงการ ก' } }), 'VALIDATION', /ซ้ำ/);
    fail(A('resource.update', { resource: 'projects', id: p1.project_id, data: { fy_id: 'FY2569' } }), 'RULE', /ข้ามปีงบประมาณ/);
    ok(A('resource.create', { resource: 'activities', data: { project_id: p1.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม', allocated_amount: 1000 } }));
    fail(A('resource.delete', { resource: 'projects', id: p1.project_id }), 'RULE', /กิจกรรม.*1 รายการ/);
    ok(A('resource.delete', { resource: 'projects', id: p2.project_id }));
  });
  test('ผู้ขาย: เลขผู้เสียภาษีจัดรูปแบบและตรวจ 13 หลัก, ซ้ำไม่ได้, รหัสไปรษณีย์ 5 หลัก', () => {
    const v = ok(A('resource.create', { resource: 'vendors', data: { name: 'ห้างทดสอบ', vendor_type: 'COMPANY', tax_id: '0-1055-12345-67-8', postal_code: '10110' } }));
    assert.strictEqual(v.tax_id, '0105512345678');
    fail(A('resource.create', { resource: 'vendors', data: { name: 'ซ้ำ', tax_id: '0105512345678' } }), 'VALIDATION', /ซ้ำ/);
    fail(A('resource.create', { resource: 'vendors', data: { name: 'สั้น', tax_id: '12345' } }), 'VALIDATION', /13 หลัก/);
    fail(A('resource.create', { resource: 'vendors', data: { name: 'ปณ', postal_code: '1011' } }), 'VALIDATION', /5 หลัก/);
  });
  test('บัญชีธนาคาร: ตัวเลข 6-20 หลัก และมีบัญชีหลักได้บัญชีเดียวต่อผู้ขาย', () => {
    const v = ok(A('resource.create', { resource: 'vendors', data: { name: 'ร้านบัญชี' } }));
    fail(A('resource.create', { resource: 'vendorBank', data: { vendor_id: v.vendor_id, account_no: 'abc' } }), 'VALIDATION', /ตัวเลข/);
    const b1 = ok(A('resource.create', { resource: 'vendorBank', data: { vendor_id: v.vendor_id, account_no: '111-111-1111', is_default: true } }));
    assert.strictEqual(b1.account_no, '1111111111');
    const b2 = ok(A('resource.create', { resource: 'vendorBank', data: { vendor_id: v.vendor_id, account_no: '2222222222', is_default: true } }));
    const all = ok(A('resource.list', { resource: 'vendorBank', filter: { vendor_id: v.vendor_id } }));
    assert.deepStrictEqual(all.filter(b => b.is_default).map(b => b.vb_id), [b2.vb_id]);
  });
  test('ลำดับการอนุมัติ: ตรวจบทบาท/ผู้ใช้, REQUESTER ไม่มีผู้อนุมัติอ้างอิง, ช่วงวงเงินต้องสมเหตุผล', () => {
    fail(A('resource.create', { resource: 'approvalFlows', data: { step_order: 9, step_name: 'x', approver_type: 'ROLE', approver_ref: 'R_NOPE' } }), 'VALIDATION', /ไม่พบบทบาท/);
    fail(A('resource.create', { resource: 'approvalFlows', data: { step_order: 9, step_name: 'x', approver_type: 'ROLE' } }), 'VALIDATION', /ต้องระบุบทบาท/);
    fail(A('resource.create', { resource: 'approvalFlows', data: { step_order: 9, step_name: 'x', approver_type: 'USER', approver_ref: 'ghost@gmail.com' } }), 'VALIDATION', /ไม่พบผู้ใช้/);
    fail(A('resource.create', { resource: 'approvalFlows', data: { step_order: 9, step_name: 'x', approver_type: 'ROLE', approver_ref: 'R_FINANCE', min_amount: 10, max_amount: 5 } }), 'VALIDATION', /ขั้นต่ำ/);
    const f = ok(A('resource.update', { resource: 'approvalFlows', id: 'AF-04', data: { approver_ref: 'director@gmail.com' } }));
    assert.strictEqual(f.approver_ref, 'director@gmail.com');
    const f1 = ok(A('resource.update', { resource: 'approvalFlows', id: 'AF-01', data: { approver_ref: 'x@y.zz' } }));
    assert.strictEqual(f1.approver_ref, '', 'REQUESTER เคลียร์ค่าอ้างอิง');
  });
}

// ================================================================ 5. งบประมาณ
section('5. งบประมาณ');
{
  test('คำนวณคงเหลือ = จัดสรร + ปรับ − กันไว้ − ใช้จริง และสรุปรายโครงการ/แหล่งงบ', () => {
    const c = world(); const { a } = mkBudget(c);
    const post = (type, amount, extra) => call(c, `budgetPost_(__a[0], __a[1], __a[2], __a[3])`, a.activity_id, type, amount, extra || {});
    post('ADJUST', 5000, { note: 'เพิ่ม' });
    post('RESERVE', 30000);
    post('SPEND', 20000);
    post('RELEASE_RESERVE', 10000);
    const r = post('REFUND', 5000);
    assert.deepStrictEqual(r.balance, { activity_id: a.activity_id, allocated: 100000, adjust: 5000, total: 105000, reserved: 20000, spent: 15000, remaining: 70000 });
    const o = ok(api(c, c.t.fin, 'budget.overview'));
    assert.strictEqual(o.totals.remaining, 70000);
    assert.strictEqual(o.projects[0].totals.spent, 15000);
    assert.strictEqual(o.sources[0].name_th, 'เงินอุดหนุน');
    assert.strictEqual(o.sources[0].totals.total, 105000);
  });
  test('ตรวจยอดก่อนบันทึก: กัน/ใช้เกินคงเหลือ, คืนเกินที่กัน/ใช้, ลดวงเงินต่ำกว่ายอดใช้ไม่ได้', () => {
    const c = world(); const { a } = mkBudget(c, 1000);
    const P = (t, amt) => c.__a = [a.activity_id, t, amt];
    const E = (t, amt, re) => { P(t, amt); expectErr(c, `budgetPost_(__a[0], __a[1], __a[2])`, 'RULE', re, a.activity_id, t, amt); };
    E('RESERVE', 1000.01, /งบคงเหลือไม่พอ \(คงเหลือ 1,000.00 บาท ต้องการ 1,000.01 บาท\)/);
    call(c, `budgetPost_(__a[0], 'RESERVE', 600)`, a.activity_id);
    E('SPEND', 400.01, /งบคงเหลือไม่พอ/);
    E('RELEASE_RESERVE', 700, /เกินกว่าที่กันไว้/);
    E('REFUND', 1, /เกินกว่าที่ใช้ไป/);
    E('ADJUST', -401, /ลดวงเงินไม่ได้/);
    call(c, `budgetPost_(__a[0], 'ADJUST', -400)`, a.activity_id);
    expectErr(c, `budgetPost_(__a[0], 'SPEND', 0)`, 'VALIDATION', /มากกว่าศูนย์/, a.activity_id);
    expectErr(c, `budgetPost_(__a[0], 'ADJUST', 0)`, 'VALIDATION', /ไม่เป็นศูนย์/, a.activity_id);
    expectErr(c, `budgetPost_(__a[0], 'SPEND', 'abc')`, 'VALIDATION', /ไม่ถูกต้อง/, a.activity_id);
    expectErr(c, `budgetPost_(__a[0], 'WHAT', 5)`, 'VALIDATION', /ชนิดรายการ/, a.activity_id);
    expectErr(c, `budgetPost_('ACT-9999', 'SPEND', 5)`, 'NOT_FOUND', null);
    // ลดวงเงินจัดสรรผ่านหน้ากิจกรรม: กันไว้ 600 → ต้องเหลือ ≥ 600
    fail(api(c, c.t.admin, 'resource.update', { resource: 'activities', id: a.activity_id, data: { allocated_amount: 500 } }), 'RULE', /ลดวงเงินจัดสรรไม่ได้/);
    ok(api(c, c.t.admin, 'resource.update', { resource: 'activities', id: a.activity_id, data: { allocated_amount: 1200 } }));
    fail(api(c, c.t.admin, 'resource.update', { resource: 'activities', id: a.activity_id, data: { source_id: 'SRC-002' } }), 'RULE', /เคลื่อนไหวงบแล้ว/);
  });
  test('ทศนิยมไม่คลาดเคลื่อน (0.1 + 0.2 = 0.3) และปีที่ปิดแล้วบันทึกงบไม่ได้', () => {
    const c = world(); const { a } = mkBudget(c, 1);
    call(c, `budgetPost_(__a[0], 'SPEND', 0.1)`, a.activity_id);
    const r = call(c, `budgetPost_(__a[0], 'SPEND', 0.2)`, a.activity_id);
    assert.strictEqual(r.balance.spent, 0.3); assert.strictEqual(r.balance.remaining, 0.7);
    ok(api(c, c.t.admin, 'resource.create', { resource: 'fiscalYears', data: { be_year: 2571, is_current: true } }));
    ok(api(c, c.t.admin, 'resource.update', { resource: 'fiscalYears', id: 'FY2570', data: { is_closed: true } }));
    expectErr(c, `budgetPost_(__a[0], 'SPEND', 0.1)`, 'RULE', /ปิดแล้ว/, a.activity_id);
  });
  test('ปรับปรุงวงเงิน (budget.adjust): ต้องมีเหตุผล และเฉพาะผู้มีสิทธิ์แก้ไขงบ (การเงิน/แอดมิน)', () => {
    const c = world(); const { a } = mkBudget(c);
    fail(api(c, c.t.fin, 'budget.adjust', { activity_id: a.activity_id, amount: 100 }), 'VALIDATION', /เหตุผล/);
    fail(api(c, c.t.proc, 'budget.adjust', { activity_id: a.activity_id, amount: 100, note: 'ขอเพิ่ม' }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'budget.adjust', { activity_id: a.activity_id, amount: 100, note: 'ขอเพิ่ม' }), 'FORBIDDEN');
    const r = ok(api(c, c.t.fin, 'budget.adjust', { activity_id: a.activity_id, amount: 2500.5, note: 'ได้รับเพิ่ม', date: '2026-12-01', ref_doc: 'หนังสือ 1/2570' }));
    assert.strictEqual(r.balance.total, 102500.5);
    assert.strictEqual(r.txn.created_by, 'fin@gmail.com');
    fail(api(c, c.t.fin, 'budget.adjust', { activity_id: a.activity_id, amount: 1, note: 'x y z', date: '2026-02-30' }), 'VALIDATION', /วันที่/);
  });
  test('บัญชีเคลื่อนไหว (ledger) เรียงตามวันที่ และผู้ที่ไม่มีสิทธิ์ดูงบเปิดไม่ได้', () => {
    const c = world(); const { a } = mkBudget(c);
    call(c, `budgetPost_(__a[0], 'SPEND', 10, {date:'2026-12-05'})`, a.activity_id);
    call(c, `budgetPost_(__a[0], 'RESERVE', 20, {date:'2026-12-01'})`, a.activity_id);
    const l = ok(api(c, c.t.director, 'budget.ledger', { activity_id: a.activity_id }));
    assert.deepStrictEqual(l.transactions.map(t => t.txn_type), ['RESERVE', 'SPEND']);
    assert.strictEqual(l.balance.remaining, 99970);
    fail(api(c, c.t.staff, 'budget.ledger', { activity_id: a.activity_id }), 'FORBIDDEN');
    fail(api(c, c.t.staff, 'budget.overview'), 'FORBIDDEN');
  });
}

// ================================================================ 6. Dashboard
section('6. Dashboard');
{
  test('ระบบใหม่ยังไม่มีงาน: ทุกตัวเลขเป็น 0 และผู้ดูแลเห็นรายการที่ต้องตั้งค่า', () => {
    const c = world();
    const d = ok(api(c, c.t.admin, 'dashboard.get'));
    assert.strictEqual(d.fiscalYear.fy_id, 'FY2570');
    assert.strictEqual(d.counts.total, 0); assert.strictEqual(d.counts.pendingApproval, 0);
    assert.strictEqual(d.budget.totals.total, 0);
    assert(d.todos.some(t => t.level === 'urgent' && t.target === 'setup'));
    const dir = ok(api(c, c.t.director, 'dashboard.get'));
    assert(!dir.todos.some(t => t.target === 'setup'), 'ผอ. ไม่เห็นงานตั้งค่า');
  });
  test('นับงานตามสถานะ/ใกล้ครบกำหนด/เกินกำหนด และขอบเขต OWN ของครู', () => {
    const c = world();
    const mk = (title, status, who) => call(c, `dbInsert_('Cases', __a[0], {yearBe: 2570})`, { fy_id: 'FY2570', case_type: 'BUY', title, method_id: 'MTH-001', requester_user_id: who, status });
    const c1 = mk('ขอซื้อ 1', 'Pending Approval', 'staff@gmail.com');
    const c2 = mk('ขอซื้อ 2', 'In Progress', ADMIN);
    mk('ขอซื้อ 3', 'Draft', 'staff@gmail.com');
    mk('ขอซื้อ 4', 'Submitted', ADMIN);
    const v = call(c, `dbInsert_('Vendors', __a[0])`, { name: 'ร้านส่งของ' });
    const today = c.__run('todayIso_()');
    const add = (days) => c.__run(`addDaysIso_(todayIso_(), ${days})`);
    const od = (caseId, due, status) => call(c, `dbInsert_('Orders', __a[0], {yearBe: 2570})`, { case_id: caseId, vendor_id: v.vendor_id, order_amount: 100, due_date: due, status });
    od(c2.case_id, add(-2), 'OPEN');
    od(c2.case_id, add(3), 'PARTIAL');
    od(c2.case_id, add(30), 'OPEN');
    od(c2.case_id, add(-9), 'CLOSED');
    const d = ok(api(c, c.t.director, 'dashboard.get'));
    assert.strictEqual(d.counts.total, 4);
    assert.strictEqual(d.counts.pendingApproval, 2);
    assert.strictEqual(d.counts.inProgress, 1);
    assert.strictEqual(d.counts.draft, 1);
    assert.strictEqual(d.counts.waitingInspection, 3);
    assert.strictEqual(d.counts.overdue, 1);
    assert.strictEqual(d.counts.dueSoon, 1);
    assert(d.todos.some(t => /เกินกำหนดส่งมอบ 1/.test(t.text)));
    assert.strictEqual(d.recent.length, 4);
    const s = ok(api(c, c.t.staff, 'dashboard.get'));
    assert.strictEqual(s.scope, 'OWN');
    assert.strictEqual(s.counts.total, 2, 'ครูเห็นเฉพาะของตน');
    assert.strictEqual(s.budget, null, 'ครูไม่เห็นงบ');
    assert.strictEqual(s.counts.waitingInspection, 0, 'ใบสั่งของแฟ้มคนอื่นไม่นับ');
    assert(!s.todos.some(t => /รออนุมัติ/.test(t.text)));
    assert.strictEqual(today.length, 10);
  });
  test('เลือกปีงบประมาณอื่นได้ และปีที่ไม่มี → ข้อผิดพลาด', () => {
    const c = world();
    assert.strictEqual(ok(api(c, c.t.admin, 'dashboard.get', { fy_id: 'FY2569' })).fiscalYear.be_year, 2569);
    assert.throws(() => { const r = api(c, c.t.admin, 'dashboard.get', { fy_id: 'FY1' }); if (!r.ok) throw new Error(r.message); }, /ปีงบประมาณ/);
  });
}

// ================================================================ 11. โลโก้ ผู้ลงนาม สำรองข้อมูล
section('11. โลโก้โรงเรียน ผู้ลงนามในเอกสาร และสำรองข้อมูล');
{
  const PNG = (n = 300) => 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(n, 7)]).toString('base64');
  const JPG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 3)]).toString('base64');
  const c = world();

  test('ตั้งต้น: bootstrap ส่งแบรนด์โรงเรียนไม่มีโลโก้', () => {
    const b = ok(api(c, c.t.admin, 'app.bootstrap'));
    assert.strictEqual(b.school.logo, null);
    assert(b.school.name_th);
  });
  test('อัปโหลดโลโก้ PNG สำเร็จ เก็บใน Drive และส่งกลับเป็น data URL', () => {
    const r = ok(api(c, c.t.admin, 'school.logoSet', { dataUrl: PNG() }));
    assert(/^data:image\/png;base64,/.test(r.logo));
    const sch = rows(c, 'Schools')[0];
    assert(sch.logo_file_id, 'ต้องมี logo_file_id');
    assert.strictEqual(ok(api(c, c.t.staff, 'app.bootstrap')).school.logo, r.logo, 'ผู้ใช้ทุกคนเห็นโลโก้');
    assert(auditRows(c).some(a => a.table_name === 'Schools' && /โลโก้/.test(a.note)));
  });
  test('เปลี่ยนโลโก้: ไฟล์เก่าถูกย้ายไปถังขยะ ไม่ทิ้งขยะใน Drive', () => {
    const before = rows(c, 'Schools')[0].logo_file_id;
    ok(api(c, c.t.admin, 'school.logoSet', { dataUrl: JPG }));
    const after = rows(c, 'Schools')[0].logo_file_id;
    assert.notStrictEqual(before, after);
    assert.strictEqual(c.__drive.files.get(before).trashed, true);
    assert.strictEqual(c.__drive.files.get(after).trashed, false);
  });
  test('ปฏิเสธ: ไม่ใช่ภาพ / ชนิดไม่รองรับ / เนื้อไฟล์ไม่ตรง / ใหญ่เกิน / ไม่ใช่ data URL', () => {
    fail(api(c, c.t.admin, 'school.logoSet', { dataUrl: 'data:text/html;base64,PGI+' }), 'VALIDATION');
    fail(api(c, c.t.admin, 'school.logoSet', { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }), 'VALIDATION');
    fail(api(c, c.t.admin, 'school.logoSet', { dataUrl: 'data:image/png;base64,' + Buffer.alloc(500, 1).toString('base64') }), 'VALIDATION', /ไม่ตรงกับชนิด/);
    fail(api(c, c.t.admin, 'school.logoSet', { dataUrl: PNG(70 * 1024) }), 'VALIDATION', /ใหญ่เกิน/);
    fail(api(c, c.t.admin, 'school.logoSet', { dataUrl: 'https://evil.example/a.png' }), 'VALIDATION');
    fail(api(c, c.t.admin, 'school.logoSet', {}), 'VALIDATION');
  });
  test('เฉพาะผู้มีสิทธิ์แก้ตั้งค่าเท่านั้นที่เปลี่ยน/ลบโลโก้ได้', () => {
    ['director', 'proc', 'fin', 'staff'].forEach(r => {
      fail(api(c, c.t[r], 'school.logoSet', { dataUrl: PNG() }), 'FORBIDDEN');
      fail(api(c, c.t[r], 'school.logoDelete'), 'FORBIDDEN');
    });
    fail(api(c, null, 'school.logoSet', { dataUrl: PNG() }), 'AUTH');
  });
  test('แก้ logo_file_id ผ่านฟอร์มทั่วไปไม่ได้ (ต้องผ่านเมนูอัปโหลด)', () => {
    const s = ok(api(c, c.t.admin, 'resource.list', { resource: 'schools' }))[0];
    const before = s.logo_file_id;
    ok(api(c, c.t.admin, 'resource.update', { resource: 'schools', id: s.school_id, data: { logo_file_id: 'hack', name_short: 'รร.ทดสอบ' } }));
    assert.strictEqual(rows(c, 'Schools')[0].logo_file_id, before);
    assert.strictEqual(rows(c, 'Schools')[0].name_short, 'รร.ทดสอบ');
    assert.strictEqual(ok(api(c, c.t.admin, 'school.brand')).name_short, 'รร.ทดสอบ');
  });
  test('ไฟล์โลโก้หายจาก Drive: ระบบไม่ล่ม แสดงเป็นไม่มีโลโก้', () => {
    const id = rows(c, 'Schools')[0].logo_file_id;
    c.__drive.files.delete(id); c.__cache.delete('logo:' + id);
    assert.strictEqual(ok(api(c, c.t.admin, 'app.bootstrap')).school.logo, null);
  });
  test('ลบโลโก้: ล้าง logo_file_id และลบซ้ำ → RULE', () => {
    ok(api(c, c.t.admin, 'school.logoSet', { dataUrl: PNG() }));
    const r = ok(api(c, c.t.admin, 'school.logoDelete'));
    assert.strictEqual(r.logo, null);
    assert.strictEqual(rows(c, 'Schools')[0].logo_file_id, '');
    fail(api(c, c.t.admin, 'school.logoDelete'), 'RULE');
  });
  test('โฟลเดอร์ Drive ถูกสร้างครั้งเดียวและใช้ซ้ำ', () => {
    ok(api(c, c.t.admin, 'school.logoSet', { dataUrl: PNG() }));
    ok(api(c, c.t.admin, 'school.logoSet', { dataUrl: JPG }));
    const roots = [...c.__drive.folders.values()].filter(f => f.parent === null);
    assert.strictEqual(roots.length, 1);
    const logoFolders = [...c.__drive.folders.values()].filter(f => f.name === 'โลโก้');
    assert.strictEqual(logoFolders.length, 1);
  });

  // ---------- ผู้ลงนาม ----------
  test('ผู้ลงนามตั้งต้น 4 หน้าที่ ตรงกับ duty_codes และชื่อยังว่าง', () => {
    const g = ok(api(c, c.t.admin, 'resource.list', { resource: 'signatories' }));
    assert.deepStrictEqual(g.map(x => x.sign_key), ['DIRECTOR', 'HEAD_OFFICER', 'PROCUREMENT_OFFICER', 'FINANCE_OFFICER']);
    assert(g.every(x => !x.full_name));
  });
  test('Admin กรอกชื่อผู้ลงนามได้ ผ่านรายการที่ต้องตั้งค่า (todo) ลดลง', () => {
    const before = ok(api(c, c.t.admin, 'setup.todo')).filter(t => /ผู้ลงนาม/.test(t.text)).length;
    ok(api(c, c.t.admin, 'resource.update', { resource: 'signatories', id: 'SG-01', data: { prefix: 'นาย', full_name: 'สมชาย ใจดี' } }));
    const after = ok(api(c, c.t.admin, 'setup.todo')).filter(t => /ผู้ลงนาม/.test(t.text)).length;
    assert.strictEqual(after, before - 1);
  });
  test('เปลี่ยน sign_key ไม่ได้ / sign_key ซ้ำไม่ได้ / ลบแล้วกู้คืนได้', () => {
    fail(api(c, c.t.admin, 'resource.update', { resource: 'signatories', id: 'SG-01', data: { sign_key: 'HEAD_OFFICER' } }), 'RULE');
    fail(api(c, c.t.admin, 'resource.create', { resource: 'signatories', data: { sign_key: 'DIRECTOR', position_title: 'ซ้ำ' } }), 'VALIDATION');
    fail(api(c, c.t.admin, 'resource.create', { resource: 'signatories', data: { sign_key: 'NOPE', position_title: 'x' } }), 'VALIDATION');
    ok(api(c, c.t.admin, 'resource.delete', { resource: 'signatories', id: 'SG-04' }));
    ok(api(c, c.t.admin, 'resource.restore', { resource: 'signatories', id: 'SG-04' }));
  });
  test('ผู้ลงนามเชื่อมผู้ใช้ได้ (อีเมลถูกทำเป็นตัวพิมพ์เล็ก) และอ้างผู้ใช้ที่ไม่มีไม่ได้', () => {
    ok(api(c, c.t.admin, 'resource.update', { resource: 'signatories', id: 'SG-02', data: { user_id: 'DIRECTOR@gmail.com' } }));
    assert.strictEqual(rows(c, 'Signatories').find(x => x.signatory_id === 'SG-02').user_id, 'director@gmail.com');
    fail(api(c, c.t.admin, 'resource.update', { resource: 'signatories', id: 'SG-02', data: { user_id: 'ghost@gmail.com' } }), 'VALIDATION');
  });
  test('ผู้ลงนาม: ผอ. ดูได้ แก้ไม่ได้ ส่วนครู/พัสดุ/การเงินที่ไม่มีสิทธิ์ตั้งค่าดูไม่ได้', () => {
    ok(api(c, c.t.director, 'resource.list', { resource: 'signatories' }));
    fail(api(c, c.t.director, 'resource.update', { resource: 'signatories', id: 'SG-01', data: { full_name: 'x' } }), 'FORBIDDEN');
    ['proc', 'fin', 'staff'].forEach(r => {
      const res = api(c, c.t[r], 'resource.list', { resource: 'signatories' });
      if (res.ok) assert.fail(r + ' ไม่ควรเห็นผู้ลงนาม'); else assert.strictEqual(res.code, 'FORBIDDEN');
    });
  });

  // ---------- สำรองข้อมูล ----------
  test('สำรองข้อมูล: สร้างสำเนาในโฟลเดอร์ "สำรองข้อมูล" บันทึก Audit และ Meta', () => {
    const r = ok(api(c, c.t.admin, 'backup.create'));
    assert(/^สำรอง \d{8}-\d{6} - /.test(r.name), r.name);
    const f = c.__drive.files.get(r.file_id);
    assert.strictEqual(f.parent.name, 'สำรองข้อมูล');
    assert(auditRows(c).some(a => a.action === 'BACKUP' && a.record_id === r.file_id));
    const l = ok(api(c, c.t.admin, 'backup.list'));
    assert.strictEqual(l.total, 1);
    assert.strictEqual(l.items[0].file_id, r.file_id);
    assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+07:00$/.test(l.items[0].created_at), l.items[0].created_at);
    assert.strictEqual(l.items[0]._ts, undefined);
    assert(l.last_backup_at);
  });
  test('สำรองซ้ำภายใน 1 นาทีถูกหน่วง (RATE_LIMIT) แต่ผ่านได้หลังครบเวลา และรายการเรียงใหม่ → เก่า', () => {
    fail(api(c, c.t.admin, 'backup.create'), 'RATE_LIMIT');
    c.__offsetMs += 61 * 1000;
    const r2 = ok(api(c, c.t.admin, 'backup.create'));
    const l = ok(api(c, c.t.admin, 'backup.list'));
    assert.strictEqual(l.total, 2);
    assert.strictEqual(l.items[0].file_id, r2.file_id);
  });
  test('สำเนาที่ถูกทิ้งถังขยะไม่แสดงในรายการ', () => {
    const l = ok(api(c, c.t.admin, 'backup.list'));
    c.__drive.files.get(l.items[1].file_id).trashed = true;
    assert.strictEqual(ok(api(c, c.t.admin, 'backup.list')).total, 1);
  });
  test('สำรอง/ดูรายการสำรองได้เฉพาะผู้มีสิทธิ์แก้ตั้งค่า', () => {
    ['director', 'proc', 'fin', 'staff'].forEach(r => {
      fail(api(c, c.t[r], 'backup.create'), 'FORBIDDEN');
      fail(api(c, c.t[r], 'backup.list'), 'FORBIDDEN');
    });
  });
  test('ตั้งค่าไม่ผ่านการ run: สร้างสำเนาล้มเหลวกลางทาง ไม่ทำให้ระบบล็อกค้าง', () => {
    c.__offsetMs += 61 * 1000;
    const orig = c.DriveApp.getFileById;
    c.DriveApp.getFileById = () => { throw new Error('Drive ล่ม'); };
    const res = api(c, c.t.admin, 'backup.create');
    c.DriveApp.getFileById = orig;
    assert.strictEqual(res.ok, false);
    c.__offsetMs += 61 * 1000;
    ok(api(c, c.t.admin, 'resource.update', { resource: 'schools', id: 'SCH-001', data: { phone: '0812345678' } }));
  });
}

section('12. แคชข้ามการเรียกและเลขเวอร์ชันข้อมูล (ความเร็ว)');
{
  const c = world();
  const A = (action, p) => api(c, c.t.admin, action, p);
  const countReads = () => {
    c.__run('var __rc = 0; if (!globalThis.__origRead) { globalThis.__origRead = readRows_; } readRows_ = function (s) { __rc++; return globalThis.__origRead(s); };');
    return () => c.__run('__rc');
  };
  test('ทุกคำตอบมีเลขเวอร์ชันข้อมูล (v) และเวลาที่เซิร์ฟเวอร์ใช้ (ms)', () => {
    const r = A('me');
    assert.strictEqual(r.ok, true);
    assert.match(String(r.v), /^\d+$/);
    assert.strictEqual(typeof r.ms, 'number');
    assert.strictEqual(ok(A('sys.version')).v, r.v);
  });
  test('อ่านอย่างเดียวไม่เปลี่ยนเลขเวอร์ชัน แต่การเขียนเพิ่มเลขเวอร์ชัน', () => {
    const v0 = ok(A('sys.version')).v;
    ok(A('resource.list', { resource: 'vendors' }));
    ok(A('dashboard.get'));
    assert.strictEqual(ok(A('sys.version')).v, v0);
    ok(A('resource.update', { resource: 'schools', id: 'SCH-001', data: { phone: '0811111111' } }));
    const v1 = ok(A('sys.version')).v;
    assert(Number(v1) > Number(v0), `v ควรเพิ่ม: ${v0} -> ${v1}`);
  });
  test('คำเรียกครั้งที่สองอ่านชีตน้อยลงมาก เพราะใช้แคช', () => {
    call(c, 'bumpDataVersion_()');   // เริ่มจากแคชว่าง
    const rc = countReads();
    ok(A('resource.list', { resource: 'users' }));
    const first = rc();
    c.__run('__rc = 0');
    ok(A('resource.list', { resource: 'users' }));
    const second = rc();
    assert(first > 0, 'ครั้งแรกต้องอ่านชีต');
    assert(second < first, `ครั้งที่สองควรอ่านน้อยกว่า: ${first} -> ${second}`);
    assert.strictEqual(second, 0, 'ข้อมูลไม่เปลี่ยน ไม่ควรอ่านชีตอีกเลย');
  });
  test('หลังมีการเขียน ข้อมูลที่อ่านต้องเป็นของใหม่เสมอ (ไม่ค้างแคช)', () => {
    ok(A('resource.list', { resource: 'schools' }));
    ok(A('resource.update', { resource: 'schools', id: 'SCH-001', data: { phone: '0899999999' } }));
    const list = ok(A('resource.list', { resource: 'schools' }));
    assert.strictEqual(list[0].phone, '0899999999');
    ok(A('resource.update', { resource: 'schools', id: 'SCH-001', data: { phone: '0877777777' } }));
    assert.strictEqual(ok(A('resource.list', { resource: 'schools' }))[0].phone, '0877777777');
  });
  test('แก้ชีตด้วยมือ: onEdit() ทำให้แคชเก่าใช้ไม่ได้ทันที', () => {
    ok(A('resource.list', { resource: 'schools' }));
    c.__run(`(function(){ var sh = dbSheet_('Schools'); var h = readHeaders_(sh); sh.getRange(2, h.indexOf('phone') + 1).setValues([['0800000000']]); })()`);
    c.__run('onEdit()');
    assert.strictEqual(ok(A('resource.list', { resource: 'schools' }))[0].phone, '0800000000');
  });
  test('เขียนผ่านตัวช่วยระดับล่าง (เช่น เวลาเข้าใช้ล่าสุด) ก็ทำให้เวอร์ชันเพิ่ม', () => {
    const v0 = ok(A('sys.version')).v;
    login(c, 'staff@gmail.com');
    assert(Number(ok(A('sys.version')).v) > Number(v0));
  });
  test('ข้อมูลที่เก็บในแคชไม่มีแฮชรหัสผ่านหลุดไปหน้าเว็บ และผู้ไม่มีสิทธิ์ยังถูกกัน', () => {
    ok(A('resource.list', { resource: 'users' }));
    c.t.staff = login(c, 'staff@gmail.com');
    fail(api(c, c.t.staff, 'resource.list', { resource: 'users' }), 'FORBIDDEN');
    const res = ok(A('resource.list', { resource: 'users' }));
    res.forEach(u => assert(!('password_hash' in u)));
  });
  test('ตารางใหญ่เกินเพดานแคชไม่ทำให้พัง (อ่านจากชีตตามปกติ)', () => {
    const big = 'x'.repeat(95000 * 11);
    c.__a = [big];
    c.__run('xcachePut_("Vendors", { headers: ["a"], rows: [{ a: __a[0] }] })');
    assert.strictEqual(c.__run('xcacheGet_("Vendors")'), null);
    assert.strictEqual(ok(A('resource.list', { resource: 'vendors' })).length >= 0, true);
  });
}

// ================================================================ สรุป
console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
if (failed) {
  console.log('\nรายการที่ไม่ผ่าน:');
  failures.forEach(f => console.log(' - ' + f.name + '\n   ' + (f.e.stack || f.e.message).split('\n').slice(0, 4).join('\n   ')));
  process.exit(1);
}

/**
 * tests/run-tests.js — ชุดทดสอบ Phase 2 (รันด้วย Node: node tests/run-tests.js)
 * จำลอง Google Sheets / LockService / PropertiesService ด้วย mock ในหน่วยความจำ
 * แล้วโหลดไฟล์ server/*.gs จริงเข้าไปทดสอบ
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { buildContext, SERVER } = require('./mock');

// ---------------------------------------------------------------- mini test runner
let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; failures.push({ name, e }); console.log('  ✗ ' + name + '\n      ' + String(e.message).split('\n').join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
function rowsOf(ctx, table) {
  return ctx.__run('readRows_')(ctx.__ss.getSheetByName(table)).rows;
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }

// ================================================================ 1. Schema
section('1. Schema');
{
  const ctx = buildContext();
  test('Schema ผ่านการตรวจทั้งหมด (PK/FK/enum/ชนิด/ลำดับพึ่งพา)', () => {
    const errs = ctx.__run('validateSchema_()');
    assert.deepStrictEqual(Array.from(errs), []);
  });
  test('มี 42 ตาราง (Meta 1 + ตารางงาน 41)', () => assert.strictEqual(ctx.__run('TABLES.length'), 42));
  test('ทุกตารางที่มี idPrefix ใช้ได้กับ pk เดี่ยว', () => {
    const bad = ctx.__run(`TABLES.filter(t => t.idPrefix && t.pk.length !== 1).map(t => t.name)`);
    assert.deepStrictEqual(Array.from(bad), []);
  });
  test('จำนวนคอลัมน์ไม่เกินที่ชีตใหม่รองรับ (ระบบขยายให้อัตโนมัติ) และไม่เกิน 60', () => {
    const max = ctx.__run(`Math.max.apply(null, TABLES.map(t => getFullColumns_(t).length))`);
    assert(max <= 60, 'max=' + max);
  });

  // ทดสอบว่าตัวตรวจจับข้อผิดพลาดได้จริง (negative tests)
  const neg = (label, mutate, expectText) => test('ตัวตรวจ Schema จับได้: ' + label, () => {
    const c = buildContext();
    const tables = c.__run('buildTables_()');
    mutate(tables);
    c.__tables = tables;
    const errs = Array.from(c.__run('validateSchema_(__tables)'));
    assert(errs.some(e => e.indexOf(expectText) >= 0), 'ไม่พบข้อความ "' + expectText + '" ใน ' + JSON.stringify(errs));
  });
  neg('FK ชี้ตารางที่ไม่มี', t => { t.find(x => x.name === 'Cases').cols.find(c => c.name === 'vendor_id').fk = 'Nope.id'; }, 'fk อ้างตารางที่ไม่มี');
  neg('FK ชี้คอลัมน์ที่ไม่มี', t => { t.find(x => x.name === 'Cases').cols.find(c => c.name === 'vendor_id').fk = 'Vendors.zzz'; }, 'fk อ้างคอลัมน์ที่ไม่มี');
  neg('pk อ้างคอลัมน์ที่ไม่มี', t => { t.find(x => x.name === 'Roles').pk = ['zzz']; }, 'pk อ้างคอลัมน์ที่ไม่มี');
  neg('ชื่อตารางซ้ำ', t => { t.push(Object.assign({}, t[1])); }, 'ชื่อตารางซ้ำ');
  neg('ชื่อคอลัมน์ซ้ำ', t => { const r = t.find(x => x.name === 'Roles'); r.cols.push(r.cols[1]); }, 'ชื่อคอลัมน์ซ้ำ');
  neg('enum ไม่มีค่า', t => { t.find(x => x.name === 'Cases').cols.find(c => c.name === 'status').values = []; }, 'enum ไม่มีค่า');
  neg('enum default ไม่อยู่ในรายการ', t => { t.find(x => x.name === 'Cases').cols.find(c => c.name === 'status').defaultValue = 'X'; }, 'defaultValue ไม่อยู่ใน enum');
  neg('ตารางปลายทาง FK อยู่ถัดไป (ลำดับพึ่งพา)', t => { const i = t.findIndex(x => x.name === 'Vendors'); const v = t.splice(i, 1)[0]; t.push(v); }, 'ต้องอยู่ก่อน');
  neg('ชนิดข้อมูลไม่ตรงกับ FK', t => { t.find(x => x.name === 'Projects').cols.find(c => c.name === 'fy_id').type = 'int'; }, 'ชนิดข้อมูลไม่ตรง');
  neg('คอลัมน์ pk ไม่ required', t => { t.find(x => x.name === 'Roles').cols[0].required = false; }, 'ต้อง required');
}

// ================================================================ 2. ข้อมูลตั้งต้น
section('2. ข้อมูลตั้งต้น (Seed)');
{
  const ctx = buildContext();
  const seed = ctx.__run(`buildSeedData_({adminEmail:'a@b.c', nowIso:'2026-12-11T10:00:00+07:00'})`);
  ctx.__seed = seed;
  test('Seed ผ่านการตรวจ (required/ชนิด/enum/pk ซ้ำ/FK)', () => {
    const errs = Array.from(ctx.__run(`validateSeed_(__seed, {nowIso:'2026-12-11T10:00:00+07:00'})`));
    assert.deepStrictEqual(errs, []);
  });
  test('ไม่มีวงเงิน/ยืนยันแล้วในวิธีจัดซื้อจัดจ้างตั้งต้น', () => {
    seed.ProcurementMethods.forEach(m => {
      assert.strictEqual(m.is_verified, false);
      assert.strictEqual(m.min_amount, undefined);
      assert.strictEqual(m.max_amount, undefined);
    });
  });
  test('Settings ที่เป็นกฎหมายทุกตัว verified = false และ vat.rate ว่าง', () => {
    const legal = seed.Settings.filter(s => s.is_legal);
    assert(legal.length >= 3);
    legal.forEach(s => assert.strictEqual(s.verified, false));
    assert.strictEqual(seed.Settings.find(s => s.key === 'vat.rate').value, '');
  });
  test('มี 5 บทบาท และสิทธิ์ครบตามตาราง Phase 1 (ตัวอย่างสำคัญ)', () => {
    assert.strictEqual(seed.Roles.length, 5);
    const perm = (r, m) => seed.Permissions.find(p => p.role_id === r && p.module === m);
    assert.strictEqual(perm('R_ADMIN', 'payments').can_edit, false, 'Admin ดูเบิกจ่ายได้อย่างเดียว');
    assert.strictEqual(perm('R_DIRECTOR', 'cases').can_approve, true);
    assert.strictEqual(perm('R_DIRECTOR', 'cases').can_add, false);
    assert.strictEqual(perm('R_FINANCE', 'payments').can_print, true);
    assert.strictEqual(perm('R_PROCUREMENT', 'payments').can_edit, false);
    assert.strictEqual(perm('R_PROCUREMENT', 'vendor_bank'), undefined, 'พัสดุไม่เห็นบัญชีธนาคาร');
    assert.strictEqual(perm('R_STAFF', 'cases').scope, 'OWN');
    assert.strictEqual(perm('R_STAFF', 'inspections').scope, 'COMMITTEE');
    assert.strictEqual(perm('R_STAFF', 'budget'), undefined);
    assert.strictEqual(perm('R_STAFF', 'vendors'), undefined);
  });
  test('ผู้ใช้ตั้งต้นเป็น R_ADMIN อีเมลตัวพิมพ์เล็ก', () => {
    assert.strictEqual(seed.Users.length, 1);
    assert.strictEqual(seed.Users[0].role_id, 'R_ADMIN');
    assert.strictEqual(seed.Users[0].user_id, 'a@b.c');
  });
  test('ลำดับอนุมัติ 5 ขั้นเรียงถูก และขั้นหัวหน้าเจ้าหน้าที่ยังไม่กำหนดผู้อนุมัติ', () => {
    assert.deepStrictEqual(Array.from(seed.ApprovalFlows.map(f => f.step_order)), [1, 2, 3, 4, 5]);
    const af4 = seed.ApprovalFlows[3];
    assert.strictEqual(af4.approver_type, 'USER');
    assert.strictEqual(af4.approver_ref, '');
  });
  test('ปีงบประมาณ: มี 2569, 2570 และปัจจุบันเพียงปีเดียว = 2570', () => {
    const cur = seed.FiscalYears.filter(f => f.is_current);
    assert.strictEqual(cur.length, 1);
    assert.strictEqual(cur[0].be_year, 2570);
    assert.strictEqual(cur[0].start_date, '2026-10-01');
    assert.strictEqual(cur[0].end_date, '2027-09-30');
  });
  test('DocTypes: รหัสไม่ซ้ำ, ใช้ชุดเลขที่มีอยู่จริง, ครอบคลุม 13 ขั้น + รายงาน', () => {
    const codes = seed.DocTypes.map(d => d.doc_type);
    assert.strictEqual(new Set(codes).size, codes.length);
    const seqIds = new Set(seed.DocSequences.map(s => s.seq_id));
    seed.DocTypes.filter(d => d.seq_id).forEach(d => assert(seqIds.has(d.seq_id), d.doc_type));
    const steps = new Set(seed.DocTypes.map(d => d.step));
    for (let i = 1; i <= 13; i++) assert(steps.has('S' + i), 'ขาดขั้น S' + i);
    assert(steps.has('REPORT'));
  });
  test('เอกสารซื้อกับจ้างแยกกันถูกต้อง (PO=BUY, WO=HIRE, REPORT_BUY/HIRE)', () => {
    const g = c => seed.DocTypes.find(d => d.doc_type === c);
    assert.strictEqual(g('PO').case_type, 'BUY');
    assert.strictEqual(g('WO').case_type, 'HIRE');
    assert.strictEqual(g('REPORT_BUY').case_type, 'BUY');
    assert.strictEqual(g('REPORT_HIRE').case_type, 'HIRE');
  });

  const negSeed = (label, mutate, expectText) => test('ตัวตรวจ Seed จับได้: ' + label, () => {
    const c = buildContext();
    const s = c.__run(`buildSeedData_({adminEmail:'a@b.c', nowIso:'x'})`);
    mutate(s);
    c.__s = s;
    const errs = Array.from(c.__run(`validateSeed_(__s, {nowIso:'x'})`));
    assert(errs.some(e => e.indexOf(expectText) >= 0), JSON.stringify(errs));
  });
  negSeed('FK ไม่มีอยู่จริง', s => { s.Users[0].role_id = 'R_NOPE'; }, 'FK Roles.role_id');
  negSeed('enum ผิด', s => { s.Permissions[0].scope = 'EVERYTHING'; }, 'ไม่อยู่ใน enum');
  negSeed('pk ซ้ำ', s => { s.Roles.push(Object.assign({}, s.Roles[0])); }, 'pk ซ้ำ');
  negSeed('ขาดคอลัมน์จำเป็น', s => { s.Roles[0].name_th = ''; }, 'จำเป็นต้องมีค่า');
  negSeed('ตั้งวงเงินวิธีจัดซื้อในข้อมูลตั้งต้น', s => { s.ProcurementMethods[0].max_amount = 100000; }, 'ห้ามตั้งวงเงิน');
  negSeed('ตั้ง verified = true ให้ค่ากฎหมาย', s => { s.Settings.find(x => x.is_legal).verified = true; }, 'ห้ามตั้ง verified');
  negSeed('วันที่ผิด', s => { s.FiscalYears[0].start_date = '2026-13-45'; }, 'วันที่ไม่ถูกต้อง');
  negSeed('ชนิด bool ผิด', s => { s.Roles[0].is_system = 'yes'; }, 'ต้องเป็น true/false');
}

// ================================================================ 3. ปี/เลขที่เอกสาร
section('3. ปีงบประมาณและเลขที่เอกสาร');
{
  const ctx = buildContext();
  const fy = d => ctx.__run(`fiscalYearBe_('${d}')`);
  test('ปีงบประมาณ: 30 ก.ย. 2026 = 2569, 1 ต.ค. 2026 = 2570, 11 ธ.ค. 2026 = 2570, 30 ก.ย. 2027 = 2570, 1 ต.ค. 2027 = 2571', () => {
    assert.strictEqual(fy('2026-09-30'), 2569);
    assert.strictEqual(fy('2026-10-01'), 2570);
    assert.strictEqual(fy('2026-12-11'), 2570);
    assert.strictEqual(fy('2027-09-30'), 2570);
    assert.strictEqual(fy('2027-10-01'), 2571);
    assert.strictEqual(ctx.__run(`calendarYearBe_('2026-09-30')`), 2569);
    assert.strictEqual(ctx.__run(`calendarYearBe_('2026-12-11')`), 2569);
  });
  test('วันที่ผิดรูปแบบโยนข้อผิดพลาด', () => {
    assert.throws(() => ctx.__run(`fiscalYearBe_('11/12/2026')`), /วันที่ไม่ถูกต้อง/);
    assert.throws(() => ctx.__run(`fiscalYearBe_('2026-13-01')`), /วันที่ไม่ถูกต้อง/);
  });
  const fmt = (seq, n, y) => { ctx.__q = { seq, n, y }; return ctx.__run('formatDocNumber_(__q.seq, __q.n, __q.y)'); };
  test('รูปแบบเลขที่ตามตัวอย่างใน Excel เดิม (16/2569, บจ. 33/69)', () => {
    assert.strictEqual(fmt({ format: '{seq}/{year}', year_digits: 4 }, 16, 2569), '16/2569');
    assert.strictEqual(fmt({ format: '{prefix} {seq}/{year}', prefix: 'บจ.', year_digits: 2 }, 33, 2569), 'บจ. 33/69');
    assert.strictEqual(fmt({ format: '{prefix}{seq}/{year}', prefix: 'ซ.', year_digits: 4 }, 18, 2570), 'ซ.18/2570');
  });
  test('เติมศูนย์ และค่าเริ่มต้นเมื่อไม่ระบุรูปแบบ', () => {
    assert.strictEqual(fmt({ format: '{seq}/{year}', year_digits: 4, pad_width: 3 }, 7, 2570), '007/2570');
    assert.strictEqual(fmt({ year_digits: 4 }, 5, 2570), '5/2570');
    assert.strictEqual(fmt({ format: '{seq}/{year}', year_digits: 4, pad_width: 2 }, 123, 2570), '123/2570');
  });
  const plan = (seq, date) => { ctx.__q = { seq, date }; return JSON.parse(JSON.stringify(ctx.__run('planNextNumber_(__q.seq, __q.date)'))); };
  const base = { year_type: 'FISCAL', reset_policy: 'YEARLY', start_number: 1, last_number: 0, current_year: '' };
  test('เลขแรกของชุด เริ่มที่ start_number', () => {
    assert.deepStrictEqual(plan(base, '2026-12-11'), { ok: true, year: 2570, number: 1, newYear: true });
    assert.strictEqual(plan(Object.assign({}, base, { start_number: 101 }), '2026-12-11').number, 101);
  });
  test('เลขต่อเนื่องในปีเดียวกัน', () => {
    assert.strictEqual(plan(Object.assign({}, base, { last_number: 15, current_year: 2570 }), '2026-12-11').number, 16);
  });
  test('ขึ้นปีงบใหม่ = เริ่มนับใหม่', () => {
    const r = plan(Object.assign({}, base, { last_number: 15, current_year: 2570 }), '2027-10-01');
    assert.deepStrictEqual(r, { ok: true, year: 2571, number: 1, newYear: true });
  });
  test('ย้อนปีที่ผ่านมา (YEARLY) ถูกปฏิเสธ', () => {
    const r = plan(Object.assign({}, base, { last_number: 15, current_year: 2570 }), '2026-09-30');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'PAST_YEAR');
  });
  test('NEVER ไม่รีเซ็ตเมื่อขึ้นปี', () => {
    const r = plan(Object.assign({}, base, { reset_policy: 'NEVER', last_number: 15, current_year: 2570 }), '2027-10-01');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.number, 16);
  });
  test('CALENDAR ใช้ปีปฏิทิน ไม่ใช่ปีงบ', () => {
    const r = plan(Object.assign({}, base, { year_type: 'CALENDAR' }), '2026-12-11');
    assert.strictEqual(r.year, 2569);
  });
}

// ================================================================ 4. ติดตั้งลง Spreadsheet (mock)
section('4. setupDatabase บน Spreadsheet จำลอง');
{
  const ctx = buildContext();
  let report;
  test('รัน setupDatabase ครั้งแรกสำเร็จ สร้างครบ 38 ชีต', () => {
    report = JSON.parse(JSON.stringify(ctx.__run('setupDatabase()')));
    assert.strictEqual(report.created.length, 42);
    assert.strictEqual(report.migrated.length, 0);
    assert.strictEqual(ctx.__ss.getSheets().length, 42, 'ชีต1 ต้องถูกลบ และเหลือเฉพาะชีตระบบ');
    assert.strictEqual(ctx.__ss.getSheetByName('ชีต1'), null);
  });
  test('ถอยหลัง: ช่องกาเครื่องหมายที่ Sheets เติม FALSE ทั้งคอลัมน์ ต้องไม่ทำให้ข้าม Seed หรือเห็นแถวผี', () => {
    const roles = ctx.__ss.getSheetByName('Roles');
    assert(roles.getLastRow() > 900, 'mock ต้องจำลองพฤติกรรมจริง: getLastRow ชี้ไปท้ายชีต');
    assert.strictEqual(rowsOf(ctx, 'Roles').length, 5);
    assert.strictEqual(ctx.__run('lastDataRow_')(roles), 6);
    assert.strictEqual(ctx.__run('lastDataRow_')(ctx.__ss.getSheetByName('Users')), 2);
  });
  test('บันทึก id สเปรดชีตใน Script Properties', () => {
    assert.strictEqual(ctx.__props.DB_SPREADSHEET_ID, 'mock-ss-id');
  });
  test('หัวตารางตรงตาม Schema ทุกตาราง (verifyDatabase = ok)', () => {
    const v = ctx.__run('verifyDatabase()');
    assert.deepStrictEqual(Array.from(v.problems), []);
    assert.strictEqual(v.ok, true);
  });
  test('ตารางที่มีข้อมูลตั้งต้นถูกใส่ครบ', () => {
    const seeded = new Set(report.seeded);
    ['Schools', 'Roles', 'Users', 'Permissions', 'Settings', 'FiscalYears', 'BudgetSources',
      'ProcurementMethods', 'ApprovalFlows', 'DocSequences', 'DocTypes'].forEach(t => assert(seeded.has(t), t));
    assert.strictEqual(rowsOf(ctx, 'Roles').length, 5);
    assert.strictEqual(rowsOf(ctx, 'DocSequences').length, 8);
    assert.strictEqual(rowsOf(ctx, 'FiscalYears').length, 2);
    assert.strictEqual(rowsOf(ctx, 'Cases').length, 0);
  });
  test('ผู้ติดตั้งกลายเป็นผู้ดูแลระบบ (อีเมลเป็นตัวพิมพ์เล็ก)', () => {
    const u = rowsOf(ctx, 'Users');
    assert.strictEqual(u.length, 1);
    assert.strictEqual(u[0].user_id, 'owner@school.example');
    assert.strictEqual(u[0].role_id, 'R_ADMIN');
    assert.strictEqual(u[0].is_deleted, false);
    assert.strictEqual(u[0].school_id, 'SCH-001');
    assert(/^2026|^20\d\d-\d\d-\d\dT/.test(u[0].created_at));
  });
  test('ค่าจริงในชีต: Permissions boolean จริง, ปีงบปัจจุบัน, ค่าตั้งต้น Settings', () => {
    const p = rowsOf(ctx, 'Permissions').find(r => r.role_id === 'R_FINANCE' && r.module === 'payments');
    assert.strictEqual(p.can_edit, true);
    assert.strictEqual(p.can_delete, false);
    const fy = rowsOf(ctx, 'FiscalYears').find(r => r.is_current === true);
    assert.strictEqual(fy.fy_id, 'FY2570');
    const wht = rowsOf(ctx, 'Settings').find(r => r.key === 'wht.rate');
    assert.strictEqual(wht.value, '1');
    assert.strictEqual(wht.verified, false);
  });
  test('Meta: เวอร์ชัน Schema และเวลาติดตั้ง', () => {
    const m = {}; rowsOf(ctx, 'Meta').forEach(r => { m[r.key] = r.value; });
    assert.strictEqual(m.schema_version, '9');
    assert(m.setup_at && m.last_setup_at);
  });
  test('Audit Log: มีบันทึก SETUP หนึ่งรายการ รหัส LOG-000001', () => {
    const a = rowsOf(ctx, 'AuditLog');
    assert.strictEqual(a.length, 1);
    assert.strictEqual(a[0].action, 'SETUP');
    assert.strictEqual(a[0].log_id, 'LOG-000001');
    assert.strictEqual(a[0].user_id, 'Owner@School.example');
  });
  test('ชีตทุกใบมีการป้องกันแบบเตือน, ตรึงแถวหัว, มีโน้ตหัวคอลัมน์', () => {
    ctx.__ss.getSheets().forEach(s => {
      assert.strictEqual(s.protections.length, 1, s.name);
      assert.strictEqual(s.protections[0].warning, true, s.name);
      assert.strictEqual(s.frozen, 1, s.name);
      assert(s.notes.length >= 1, s.name);
    });
  });
  test('Data validation: enum เป็น dropdown, bool เป็น checkbox, ตรงคอลัมน์', () => {
    const sh = ctx.__ss.getSheetByName('Cases');
    const headers = ctx.__run('readHeaders_')(sh);
    const st = sh.validations[headers.indexOf('status') + 1];
    assert.strictEqual(st.kind, 'list');
    assert.deepStrictEqual(Array.from(st.list), ['Draft', 'Submitted', 'Pending Approval', 'Approved', 'Rejected', 'In Progress', 'Completed', 'Cancelled']);
    assert.strictEqual(st.allowInvalid, false);
    const del = sh.validations[headers.indexOf('is_deleted') + 1];
    assert.strictEqual(del.kind, 'checkbox');
  });
  test('รูปแบบเลขของชีต: เงิน #,##0.00 / ข้อความ @ (กันชีตแปลงวันที่)', () => {
    const sh = ctx.__ss.getSheetByName('Activities');
    const h = ctx.__run('readHeaders_')(sh);
    assert.strictEqual(sh.formats[h.indexOf('allocated_amount') + 1], '#,##0.00');
    assert.strictEqual(sh.formats[h.indexOf('name_th') + 1], '@');
    const fy = ctx.__ss.getSheetByName('FiscalYears');
    const h2 = ctx.__run('readHeaders_')(fy);
    assert.strictEqual(fy.formats[h2.indexOf('start_date') + 1], '@');
  });
  test('ชีตใหม่ที่มีคอลัมน์เกิน 26 ถูกขยายอัตโนมัติ (ชีตใหม่ของ Google Sheets มีแค่ 26 คอลัมน์)', () => {
    const c = buildContext();
    const base = c.__run(`getFullColumns_(getTableDef_('Cases')).length`);
    for (let i = 1; i <= 6; i++) c.__run(`getTableDef_('Cases').cols.push(col_('extra_${i}', 'text', 'เพิ่ม ${i}'))`);
    c.__run('setupDatabase()');
    const sh = c.__ss.getSheetByName('Cases');
    assert.strictEqual(sh.getLastColumn(), base + 6);
    assert(sh.maxCols >= base + 6);
    assert.strictEqual(c.__run('verifyDatabase()').ok, true);
  });
  test('ย้ายโครงสร้างที่ต้องขยายคอลัมน์ (ชีตเต็ม 26 แล้วเพิ่มอีก) ทำงานได้', () => {
    const c = buildContext();
    c.__run('setupDatabase()');
    const sh = c.__ss.getSheetByName('Cases');
    const before = sh.maxCols;
    for (let i = 1; i <= before - sh.getLastColumn() + 3; i++) c.__run(`getTableDef_('Cases').cols.push(col_('more_${i}', 'text', 'เพิ่ม ${i}'))`);
    const r = JSON.parse(JSON.stringify(c.__run('setupDatabase()')));
    assert.deepStrictEqual(r.migrated, ['Cases']);
    assert(sh.maxCols > before);
    assert.strictEqual(c.__run('verifyDatabase()').ok, true);
  });

  // รันซ้ำ: ต้องไม่ซ้ำข้อมูล
  test('รัน setupDatabase ซ้ำ: ไม่สร้างชีตใหม่/ไม่ใส่ข้อมูลซ้ำ/ไม่ป้องกันซ้ำซ้อน', () => {
    const before = {};
    ctx.__ss.getSheets().forEach(s => { before[s.name] = s.getLastRow(); });
    const r2 = JSON.parse(JSON.stringify(ctx.__run('setupDatabase()')));
    assert.strictEqual(r2.created.length, 0);
    assert.strictEqual(r2.migrated.length, 0);
    assert.strictEqual(r2.seeded.length, 0);
    ctx.__ss.getSheets().forEach(s => {
      if (s.name === 'AuditLog' || s.name === 'Meta') return;
      assert.strictEqual(s.getLastRow(), before[s.name], s.name + ' จำนวนแถวเปลี่ยน');
      assert.strictEqual(s.protections.length, 1, s.name + ' ถูกป้องกันซ้ำ');
    });
    assert.strictEqual(rowsOf(ctx, 'AuditLog').length, 2, 'บันทึก SETUP ครั้งที่ 2');
  });

  // ข้อมูลที่ผู้ใช้กรอกไว้ต้องไม่หาย เมื่อรันซ้ำ
  test('รันซ้ำไม่ตั้งความกว้าง/โน้ตซ้ำ และตั้งรูปแบบแบบชุด (1 ครั้งต่อชีต)', () => {
    const sh = ctx.__ss.getSheetByName('Cases');
    sh.formatCalls = 0; sh.notes.length = 0; sh.widths = {};
    ctx.__run('setupDatabase()');
    assert.strictEqual(sh.formatCalls, 1);
    assert.strictEqual(sh.notes.length, 0);
    assert.strictEqual(Object.keys(sh.widths).length, 0);
  });
  test('รูปแบบคอลัมน์ที่ผู้ใช้เพิ่มเอง (นอก Schema) ไม่ถูกทับ', () => {
    const sh = ctx.__ss.getSheetByName('Roles');
    const lastCol = sh.getLastColumn();
    sh.getRange(1, lastCol + 1, 1, 1).setValues([['my_note']]);
    sh.formats[lastCol + 1] = '0.000%';
    ctx.__run('setupDatabase()');
    assert.strictEqual(sh.formats[lastCol + 1], '0.000%');
    // ลบคอลัมน์ทดลองออกเพื่อไม่กระทบการทดสอบถัดไป
    sh.data[0][lastCol] = ''; delete sh.formats[lastCol + 1];
  });
  test('รันซ้ำไม่ทับข้อมูลที่ผู้ใช้แก้ไว้ (ชื่อโรงเรียน)', () => {
    const sh = ctx.__ss.getSheetByName('Schools');
    const h = ctx.__run('readHeaders_')(sh);
    sh.getRange(2, h.indexOf('name_th') + 1, 1, 1).setValues([['โรงเรียนทดสอบ']]);
    ctx.__run('setupDatabase()');
    assert.strictEqual(rowsOf(ctx, 'Schools')[0].name_th, 'โรงเรียนทดสอบ');
  });

  // ย้ายโครงสร้าง
  test('ย้ายโครงสร้าง: เพิ่มคอลัมน์ใหม่ใน Schema → ต่อท้ายชีต ข้อมูลเดิมครบ ไม่ย้ายคอลัมน์เดิม', () => {
    // เพิ่มข้อมูลผู้ขายหนึ่งราย
    const vs = ctx.__ss.getSheetByName('Vendors');
    const vh = ctx.__run('readHeaders_')(vs);
    ctx.__run('appendRowObject_')(vs, vh, { vendor_id: 'VND-0001', vendor_type: 'PERSON', name: 'ผู้ขายทดสอบ', school_id: 'SCH-001', is_deleted: false });
    const headersBefore = Array.from(vh);

    ctx.__run(`getTableDef_('Vendors').cols.push(col_('line_id', 'text', 'LINE ID'))`);
    const r = JSON.parse(JSON.stringify(ctx.__run('setupDatabase()')));
    assert.deepStrictEqual(r.migrated, ['Vendors']);

    const after = Array.from(ctx.__run('readHeaders_')(vs));
    assert.deepStrictEqual(after.slice(0, headersBefore.length), headersBefore, 'ลำดับคอลัมน์เดิมต้องไม่เปลี่ยน');
    assert.strictEqual(after[after.length - 1], 'line_id');
    const row = rowsOf(ctx, 'Vendors').find(x => x.vendor_id === 'VND-0001');
    assert.strictEqual(row.name, 'ผู้ขายทดสอบ');
    assert.strictEqual(row.line_id, '');
    // การตรวจต้องผ่านอีกครั้ง
    assert.strictEqual(ctx.__run('verifyDatabase()').ok, true);
  });
  test('พบคอลัมน์ที่ผู้ใช้เพิ่มเองนอก Schema: เตือนแต่ไม่ลบ', () => {
    const vs = ctx.__ss.getSheetByName('Vendors');
    const lastCol = vs.getLastColumn();
    if (vs.getMaxColumns() < lastCol + 1) vs.insertColumnsAfter(vs.getMaxColumns(), 1);
    vs.getRange(1, lastCol + 1, 1, 1).setValues([['my_extra']]);
    const r = JSON.parse(JSON.stringify(ctx.__run('setupDatabase()')));
    assert(r.warnings.some(w => w.indexOf('my_extra') >= 0));
    assert(Array.from(ctx.__run('readHeaders_')(vs)).indexOf('my_extra') >= 0);
    const v = ctx.__run('verifyDatabase()');
    assert.strictEqual(v.ok, false);
    assert(Array.from(v.problems).some(p => p.indexOf('my_extra') >= 0));
  });
  test('verifyDatabase จับชีตที่หายไป/คอลัมน์ที่ถูกลบ', () => {
    const c = buildContext(); c.__run('setupDatabase()');
    const sh = c.__ss.getSheetByName('Roles');
    sh.data[0][1] = 'renamed_col'; // เปลี่ยนชื่อคอลัมน์ name_th
    c.__ss.deleteSheet(c.__ss.getSheetByName('Orders'));
    const v = c.__run('verifyDatabase()');
    assert.strictEqual(v.ok, false);
    const ps = Array.from(v.problems).join('|');
    assert(ps.indexOf('ไม่พบชีต Orders') >= 0, ps);
    assert(ps.indexOf('Roles: ขาดคอลัมน์ name_th') >= 0, ps);
  });
  test('Schema ผิด → setupDatabase ไม่แตะสเปรดชีตเลย', () => {
    const c = buildContext();
    c.__run(`getTableDef_('Cases').cols.find(col => col.name === 'vendor_id').fk = 'Nope.id'`);
    assert.throws(() => c.__run('setupDatabase()'), /Schema ไม่ถูกต้อง/);
    assert.strictEqual(c.__ss.getSheets().length, 1);
  });
  test('ติดตั้งแบบสคริปต์แยกอิสระ (ไม่มีสเปรดชีตที่ผูก): สร้างไฟล์ใหม่และจำ id', () => {
    const c = buildContext({ noActive: true });
    c.__run('setupDatabase()');
    assert.strictEqual(c.__props.DB_SPREADSHEET_ID, 'mock-ss-id');
    assert.strictEqual(c.__ss.getSheets().length, 42);
  });
  test('ผู้เรียกที่ไม่ใช่เจ้าของ (เช่นผู้เข้าชมเว็บ) เรียกฟังก์ชันติดตั้ง/ตรวจสอบไม่ได้', () => {
    const c = buildContext({ email: '' });
    ['setupDatabase()', 'verifyDatabase()', 'checkSetup()'].forEach(fn => {
      assert.throws(() => c.__run(fn), /เจ้าของระบบเท่านั้น/, fn);
    });
    assert.strictEqual(c.__ss.getSheets().length, 1, 'ต้องไม่สร้างอะไรเลย');
    const c2 = buildContext({ email: 'someone.else@gmail.com' });
    assert.throws(() => c2.__run('setupDatabase()'), /เจ้าของระบบเท่านั้น/);
  });

  // checkSetup
  test('checkSetup แจ้งรายการที่ต้องทำก่อนใช้งานครบ', () => {
    const c = buildContext(); c.__run('setupDatabase()');
    const todo = Array.from(c.__run('checkSetup()')).map(t => t.text).join('\n');
    assert(todo.indexOf('ข้อมูลโรงเรียน') >= 0, 'ชื่อโรงเรียน');
    assert(todo.indexOf('ผู้อำนวยการ') >= 0, 'duty ผอ.');
    assert(todo.indexOf('หัวหน้าเจ้าหน้าที่') >= 0, 'ขั้นอนุมัติ/duty หัวหน้า');
    assert(todo.indexOf('เฉพาะเจาะจง') >= 0, 'วิธีจัดซื้อยังไม่ยืนยัน');
    assert(todo.indexOf('vat.rate') >= 0 && todo.indexOf('wht.rate') >= 0, 'ค่ากฎหมาย');
    assert(todo.indexOf('โครงการและกิจกรรม') >= 0, 'ยังไม่มีโครงการ');
  });
  test('checkSetup: เมื่อตั้งค่าครบ รายการต้องทำหายไป', () => {
    const c = buildContext(); c.__run('setupDatabase()');
    const setCell = (table, rowMatch, col, val) => {
      const sh = c.__ss.getSheetByName(table);
      const d = c.__run('readRows_')(sh);
      const row = d.rows.find(rowMatch);
      sh.getRange(row._row, d.headers.indexOf(col) + 1, 1, 1).setValues([[val]]);
    };
    setCell('Schools', () => true, 'name_th', 'โรงเรียนทดสอบ');
    setCell('Users', () => true, 'duty_codes', 'DIRECTOR,HEAD_OFFICER,PROCUREMENT_OFFICER,FINANCE_OFFICER');
    setCell('Users', () => true, 'username', 'owner');
    setCell('Users', () => true, 'password_hash', 'v1$1$salt$hash');
    setCell('ApprovalFlows', r => r.flow_id === 'AF-04', 'approver_ref', 'owner@school.example');
    ['SG-01', 'SG-02', 'SG-03', 'SG-04'].forEach(id => setCell('Signatories', r => r.signatory_id === id, 'full_name', 'ทดสอบ ' + id));
    setCell('ProcurementMethods', () => true, 'is_verified', true);
    ['vat.rate', 'wht.rate', 'terms.late_fee_percent'].forEach(k => setCell('Settings', r => r.key === k, 'verified', true));
    const projects = c.__ss.getSheetByName('Projects');
    c.__run('appendRowObject_')(projects, c.__run('readHeaders_')(projects),
      { project_id: 'PRJ-2570-001', fy_id: 'FY2570', name_th: 'โครงการทดสอบ', school_id: 'SCH-001', is_deleted: false });
    const todo = Array.from(c.__run('checkSetup()'));
    assert.deepStrictEqual(todo.map(t => t.text), []);
  });
  test('checkSetup: ผู้ลงนามที่ยังไม่มีชื่อ = ควรทำ', () => {
    const c = buildContext(); c.__run('setupDatabase()');
    const todo = Array.from(c.__run('checkSetup()')).filter(t => /ผู้ลงนาม/.test(t.text));
    assert.strictEqual(todo.length, 4);
    assert(todo.every(t => t.level === 'ควรทำ'));
  });
}

// ================================================================ 5. ออกเลขที่เอกสาร / รหัสระเบียน
section('5. ออกเลขที่เอกสารและรหัสระเบียน (Lock + Audit)');
{
  const ctx = buildContext(); ctx.__run('setupDatabase()');
  const issue = (id, d) => JSON.parse(JSON.stringify(ctx.__run(`issueDocNumber_('${id}', '${d}')`)));
  test('ออกเลขต่อเนื่อง 1/2570, 2/2570, 3/2570', () => {
    assert.strictEqual(issue('SEQ_MEMO', '2026-12-11').doc_no, '1/2570');
    assert.strictEqual(issue('SEQ_MEMO', '2026-12-12').doc_no, '2/2570');
    assert.strictEqual(issue('SEQ_MEMO', '2026-12-13').doc_no, '3/2570');
  });
  test('แต่ละชุดเลขนับแยกกัน', () => {
    assert.strictEqual(issue('SEQ_COMMAND', '2026-12-11').doc_no, '1/2570');
    assert.strictEqual(issue('SEQ_MEMO', '2026-12-14').doc_no, '4/2570');
    assert.strictEqual(issue('SEQ_PO', '2026-12-11').doc_no, '1/2570');
    assert.strictEqual(issue('SEQ_WO', '2026-12-11').doc_no, '1/2570');
  });
  test('บจ./บค. ใช้คำนำหน้าและปี 2 หลัก (บจ. 1/70)', () => {
    assert.strictEqual(issue('SEQ_BJ', '2026-12-11').doc_no, 'บจ. 1/70');
    assert.strictEqual(issue('SEQ_BJ', '2026-12-11').doc_no, 'บจ. 2/70');
    assert.strictEqual(issue('SEQ_BC', '2026-12-11').doc_no, 'บค. 1/70');
  });
  test('ขึ้นปีงบประมาณใหม่ (1 ต.ค. 2027) เริ่มนับใหม่เป็น 1/2571', () => {
    assert.strictEqual(issue('SEQ_MEMO', '2027-10-01').doc_no, '1/2571');
    assert.strictEqual(issue('SEQ_MEMO', '2027-10-02').doc_no, '2/2571');
  });
  test('ออกเลขย้อนปีเก่า (2570) หลังเริ่มปี 2571 แล้ว → ปฏิเสธ และไม่ขยับตัวนับ', () => {
    assert.throws(() => issue('SEQ_MEMO', '2027-09-30'), /ย้อนปี/);
    assert.strictEqual(issue('SEQ_MEMO', '2027-10-03').doc_no, '3/2571');
  });
  test('ชุดเลขไม่มีอยู่/ปิดใช้งาน → ผิดพลาดชัดเจน', () => {
    assert.throws(() => issue('SEQ_NOPE', '2026-12-11'), /ไม่พบชุดเลขที่เอกสาร/);
    const sh = ctx.__ss.getSheetByName('DocSequences');
    const d = ctx.__run('readRows_')(sh);
    const row = d.rows.find(r => r.seq_id === 'SEQ_ANNOUNCE');
    sh.getRange(row._row, d.headers.indexOf('is_active') + 1, 1, 1).setValues([[false]]);
    assert.throws(() => issue('SEQ_ANNOUNCE', '2026-12-11'), /ปิดใช้งาน/);
  });
  test('ตัวนับถูกบันทึกลงชีตจริง (last_number/current_year)', () => {
    const r = rowsOf(ctx, 'DocSequences').find(x => x.seq_id === 'SEQ_MEMO');
    assert.strictEqual(r.last_number, 3);
    assert.strictEqual(r.current_year, 2571);
    assert.strictEqual(r.updated_by, 'Owner@School.example');
  });
  test('ทุกครั้งที่ออกเลขมี Audit NUMBER_ISSUED และ Lock ถูกปล่อยเสมอ (ไม่ขอซ้อน)', () => {
    const a = rowsOf(ctx, 'AuditLog').filter(x => x.action === 'NUMBER_ISSUED');
    assert(a.length >= 10, 'จำนวน=' + a.length);
    assert(a.some(x => x.note === 'ออกเลขที่ บจ. 1/70'));
    const ids = rowsOf(ctx, 'AuditLog').map(x => x.log_id);
    assert.strictEqual(new Set(ids).size, ids.length, 'log_id ต้องไม่ซ้ำ');
  });
  test('ล้มเหลวกลางทาง Lock ต้องถูกปล่อย (ออกเลขครั้งต่อไปไม่ค้าง)', () => {
    assert.throws(() => issue('SEQ_NOPE', '2026-12-11'));
    assert.strictEqual(issue('SEQ_INSPECT', '2026-12-11').doc_no, '1/2570');
  });

  const rid = (t, y) => ctx.__run(`nextRecordId_('${t}', ${y === null ? 'null' : y})`);
  test('รหัสระเบียน: CASE-2570-0001, 0002 และแยกตามปี', () => {
    assert.strictEqual(rid('Cases', 2570), 'CASE-2570-0001');
    assert.strictEqual(rid('Cases', 2570), 'CASE-2570-0002');
    assert.strictEqual(rid('Cases', 2571), 'CASE-2571-0001');
    assert.strictEqual(rid('Cases', 2570), 'CASE-2570-0003');
  });
  test('รหัสระเบียนไม่แยกปี: ACT-0001, VND-0001 และความกว้างตาม Schema', () => {
    assert.strictEqual(rid('Activities', null), 'ACT-0001');
    assert.strictEqual(rid('Activities', null), 'ACT-0002');
    assert.strictEqual(rid('Vendors', null), 'VND-0001');
    assert.strictEqual(rid('CaseItems', null), 'ITM-00001');
    assert.strictEqual(rid('BudgetSources', null), 'SRC-001');
  });
  test('ตารางที่ต้องระบุปีแต่ไม่ส่งปี / ตารางไม่มีรูปแบบรหัส / ตารางไม่รู้จัก → ผิดพลาด', () => {
    assert.throws(() => rid('Cases', null), /ต้องระบุปี/);
    assert.throws(() => rid('Roles', null), /ไม่ได้กำหนดรูปแบบรหัส/);
    assert.throws(() => rid('Nope', null), /ไม่รู้จักตาราง/);
  });
  test('ตัวนับรหัสเก็บใน Meta และอยู่รอดหลังรัน setupDatabase ซ้ำ', () => {
    ctx.__run('setupDatabase()');
    assert.strictEqual(rid('Cases', 2570), 'CASE-2570-0004');
  });
}

// ================================================================ สรุป
console.log('\n' + '='.repeat(60));
console.log(`ผ่าน ${passed} | ไม่ผ่าน ${failed}`);
if (failed) { console.log('\nรายการที่ไม่ผ่าน:'); failures.forEach(f => console.log(' - ' + f.name)); process.exit(1); }

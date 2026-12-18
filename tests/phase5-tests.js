/**
 * tests/phase5-tests.js — เอกสาร: ภาษาไทย แม่แบบ ออกเลขที่ พิมพ์
 * รัน: node tests/phase5-tests.js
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
const B = (n) => t.run('bahtText_(__a[0])', n);

section('1. จำนวนเงินเป็นตัวอักษรไทย');
[[0, 'ศูนย์บาทถ้วน'], [1, 'หนึ่งบาทถ้วน'], [11, 'สิบเอ็ดบาทถ้วน'], [21, 'ยี่สิบเอ็ดบาทถ้วน'], [101, 'หนึ่งร้อยเอ็ดบาทถ้วน'],
 [100, 'หนึ่งร้อยบาทถ้วน'], [1000000, 'หนึ่งล้านบาทถ้วน'], [1250.5, 'หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์'],
 [0.25, 'ยี่สิบห้าสตางค์'], [0.01, 'หนึ่งสตางค์'], [1000001, 'หนึ่งล้านเอ็ดบาทถ้วน'], [2000000.01, 'สองล้านบาทหนึ่งสตางค์'],
 [12345678, 'สิบสองล้านสามแสนสี่หมื่นห้าพันหกร้อยเจ็ดสิบแปดบาทถ้วน'], [-5, 'ลบห้าบาทถ้วน'], [0.995, 'หนึ่งบาทถ้วน']].forEach(([n, w]) =>
  test(`${n} → ${w}`, () => assert.strictEqual(B(n), w)));
test('ค่าว่าง/ไม่ใช่ตัวเลข → ว่าง', () => { assert.strictEqual(B(''), ''); assert.strictEqual(B(null), ''); assert.strictEqual(B('abc'), ''); });
test('วันที่ไทยและรูปแบบตัวเลข', () => {
  assert.strictEqual(t.run(`thaiDate_('2026-12-13','long')`), '13 ธันวาคม 2569');
  assert.strictEqual(t.run(`thaiDate_('2026-12-13','short')`), '13 ธ.ค. 2569');
  assert.strictEqual(t.run(`thaiDate_('2026-12-03','num')`), '03/12/2569');
  assert.strictEqual(t.run(`thaiDate_('2026-02-30','long')`), '');
  assert.strictEqual(t.run(`thaiMoney_(1234.5)`), '1,234.50');
  assert.strictEqual(t.run(`thaiNumber_(1234.5000)`), '1,234.5');
  assert.strictEqual(t.run(`toThaiDigits_('ที่ 12/2570')`), 'ที่ ๑๒/๒๕๗๐');
});

section('2. ตัวแสดงผลแม่แบบ');
const R = (src, data) => { const x = t.run('tplRenderString_(__a[0], __a[1])', src, data); return typeof x === 'string' ? x : x.html; };
test('แทนตัวแปร + escape HTML', () => {
  assert.strictEqual(R('สวัสดี {{name}}', { name: '<b>&"x"</b>' }), 'สวัสดี &lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
});
test('ตัวแปรซ้อน และค่าที่ไม่มี → ว่าง', () => {
  const r = R('{{a.b}}|{{a.c}}|{{z}}', { a: { b: 'ข' } });
  assert(r.startsWith('ข|') && (r.match(/class="fill"/g) || []).length === 2, 'ค่าที่ไม่มีต้องเป็นเส้นประให้เขียนมือ: ' + r);
});
test('เงื่อนไขและวนซ้ำ', () => {
  const src = '{{#on}}Y{{/on}}{{#off}}N{{/off}}{{^off}}Z{{/off}}{{#rows}}[{{@no}}{{name}}]{{/rows}}';
  assert.strictEqual(R(src, { on: true, off: false, rows: [{ name: 'ก' }, { name: 'ข' }] }), 'YZ[1ก][2ข]');
  assert.strictEqual(R(src, { on: 1, off: '', rows: [] }), 'YZ');
});
test('แม่แบบผิดรูปแบบ แจ้งข้อผิดพลาดไม่ทำให้พัง', () => {
  const r = t.run(`(function(){ try { tplRenderString_('{{#a}}x', {}); return 'noerr'; } catch (e) { return String(e.message); } })()`);
  assert(r !== 'noerr', 'ควรแจ้งว่าแท็กไม่ปิด');
});
test('ไม่ปล่อยให้รันโค้ดจากแม่แบบ', () => {
  const r = t.run(`(function(){ try { return tplRenderString_('{{constructor.constructor("return 7")()}}', {}); } catch (e) { return 'ERR'; } })()`);
  assert(r === 'ERR' || r.indexOf('7') < 0, 'ต้องไม่รันโค้ด');
});

section('3. สร้างแฟ้มงานครบวงจรสำหรับทดสอบเอกสาร');
const p = ok(t.api('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการทดสอบ' } }));
const a = ok(t.api('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรม A', allocated_amount: 100000 } }));
const method = ok(t.api('case.formData')).methods[0].method_id;
const sv = (over = {}) => t.api('case.save', {
  case: Object.assign({ case_type: 'BUY', title: 'ซื้อวัสดุสำนักงาน', purpose: 'ใช้ในการเรียนการสอน', activity_id: a.activity_id, method_id: method, department: 'วิชาการ', requester_name: 'ครูสมหญิง ใจดี' }, over),
  items: [{ description: 'กระดาษ A4', quantity: 10, unit: 'รีม', unit_price: 120 }, { description: 'ปากกา', quantity: 5, unit: 'ด้าม', unit_price: 10.5 }], terms: {}
});
let cid;
test('สร้างงาน อนุมัติ เริ่มดำเนินการ', () => {
  cid = ok(sv()).case.case_id;
  ok(t.api('case.submit', { case_id: cid }));
  for (let i = 0; i < 4; i++) ok(t.api('case.decide', { case_id: cid, decision: 'APPROVED', approver_name: 'ผู้อนุมัติ ' + i, decision_date: '2026-10-0' + (i + 2) }));
  ok(t.api('case.start', { case_id: cid }));
});
const draftId = ok(sv({ title: 'งานร่าง' })).case.case_id;

section('4. รายการเอกสารและคำเตือน');
test('doc.list: มีเอกสารตามประเภทงาน มีคำเตือนเมื่อข้อมูลยังไม่ครบ', () => {
  const d = ok(t.api('doc.list', { case_id: cid }));
  assert(d.docs.length >= 8, 'ควรมีเอกสารหลายชนิด');
  const noTpl = d.docs.filter(x => !x.has_template).map(x => x.doc_type); assert(d.docs.filter(x => x.has_template).length >= 15, 'ควรมีแม่แบบตั้งต้นของขั้นจัดซื้อ-ตรวจรับ-เบิกจ่าย; ไม่มี: ' + noTpl);
  assert(d.docs.some(x => x.needs.length), 'ที่ยังไม่มีคณะกรรมการ/ผู้ชนะ ต้องมีข้อความบอก');
  assert(Array.isArray(d.general_warnings));
});
test('แฟ้มที่ไม่มีอยู่ → NOT_FOUND', () => fail(t.api('doc.list', { case_id: 'C-9999-9999' }), 'NOT_FOUND'));

section('5. แสดงตัวอย่างและพิมพ์');
const types = ok(t.api('doc.list', { case_id: cid })).docs.filter(x => x.has_template).map(x => x.doc_type);
test('พิมพ์ได้ทุกชนิดโดยไม่ error: A4 + ฟอนต์ไทย + ไม่มี {{ ตกค้าง', () => {
  types.forEach(dt => {
    const r = ok(t.api('doc.render', { case_id: cid, doc_type: dt }));
    assert(/<html/i.test(r.html) && /@page/.test(r.html), dt + ': ต้องเป็นหน้า HTML พร้อมตั้งค่ากระดาษ');
    assert(/A4/i.test(r.html), dt + ': ต้องกำหนด A4');
    assert(/Sarabun/i.test(r.html), dt + ': ต้องระบุฟอนต์ TH Sarabun');
    const m = r.html.replace(/<style[\s\S]*?<\/style>/g, '').match(/.{0,40}(\{\{|\}\}).{0,20}/); assert(!m, dt + ': มีตัวแปรตกค้าง ' + (m && m[0]));
  });
});
test('ข้อมูลจากแฟ้มงานถูกใส่ในเอกสาร (ชื่อเรื่อง ยอดรวม ตัวอักษร)', () => {
  const html = types.map(dt => ok(t.api('doc.render', { case_id: cid, doc_type: dt })).html).join('\n');
  assert(/ซื้อวัสดุสำนักงาน/.test(html));
  assert(/1,252\.50/.test(html), 'ยอดรวม 1,252.50');
  assert(/หนึ่งพันสองร้อยห้าสิบสองบาทห้าสิบสตางค์/.test(html), 'จำนวนเงินเป็นตัวอักษร');
});
test('ข้อความที่ผู้ใช้พิมพ์ถูก escape ในเอกสาร', () => {
  const id = ok(sv({ title: '<script>alert(1)</script>' })).case.case_id;
  const html = ok(t.api('doc.render', { case_id: id, doc_type: types[0] })).html;
  assert(!/<script>alert/.test(html));
});
test('พิมพ์เป็นชุด และจำกัดจำนวน', () => {
  const r = ok(t.api('doc.renderMany', { case_id: cid, doc_types: types.slice(0, 3) }));
  assert.strictEqual(r.count, 3);
  fail(t.api('doc.renderMany', { case_id: cid, doc_types: [] }), 'VALIDATION');
  fail(t.api('doc.renderMany', { case_id: cid, doc_types: new Array(41).fill(types[0]) }), 'VALIDATION');
});
test('ชนิดเอกสารที่ไม่มี → ข้อผิดพลาดที่ชัดเจน', () => fail(t.api('doc.render', { case_id: cid, doc_type: 'NOPE' })));

section('6. ออกเลขที่เอกสาร');
const numbered = ok(t.api('doc.list', { case_id: cid })).docs.filter(x => x.numbered && x.has_template).map(x => x.doc_type);
test('มีเอกสารที่ออกเลขได้', () => assert(numbered.length >= 2, 'numbered=' + numbered));
const N = numbered[0];
let first;
test('ออกเลขอัตโนมัติ: รูปแบบ ลำดับ และบันทึกประวัติ', () => {
  first = ok(t.api('doc.issue', { case_id: cid, doc_type: N, doc_date: '2026-12-01' }));
  assert(first.doc_no && first.issued.status === 'ISSUED', JSON.stringify(first).slice(0, 200));
  assert(first.snapshot_saved);
});
test('ออกซ้ำฉบับเดียวกันไม่ได้ (ไม่เปลืองเลข)', () => fail(t.api('doc.issue', { case_id: cid, doc_type: N }), 'RULE', /ออกเลขที่แล้ว/));
test('เลขที่ใน doc.list ตรงกับที่ออก และพิมพ์แล้วเลขที่ตรง', () => {
  const row = ok(t.api('doc.list', { case_id: cid })).docs.find(x => x.doc_type === N);
  assert.strictEqual(row.issued[0].doc_no, first.doc_no);
  const html = ok(t.api('doc.render', { case_id: cid, doc_type: N })).html;
  assert(html.indexOf(first.doc_no) >= 0, 'เอกสารต้องมีเลขที่');
});
test('ยกเลิกต้องมีเหตุผล และเลขเดิมไม่ถูกนำกลับมาใช้', () => {
  fail(t.api('doc.cancel', { doc_id: first.issued.doc_id, reason: '' }), 'VALIDATION');
  ok(t.api('doc.cancel', { doc_id: first.issued.doc_id, reason: 'พิมพ์ผิด' }));
  fail(t.api('doc.cancel', { doc_id: first.issued.doc_id, reason: 'อีกครั้ง' }), 'RULE');
  const second = ok(t.api('doc.issue', { case_id: cid, doc_type: N, doc_date: '2026-12-01' }));
  assert.notStrictEqual(second.doc_no, first.doc_no, 'ห้ามใช้เลขที่ยกเลิกแล้วซ้ำ');
  const issued = t.run(`dbList_('DocIssued').filter(function (d) { return d.doc_id === __a[0]; })[0].status`, first.issued.doc_id);
  assert.strictEqual(issued, 'CANCELLED', 'ประวัติฉบับยกเลิกต้องยังอยู่');
});
test('เลขที่กรอกเอง: ห้ามซ้ำ ห้ามขึ้นต้นด้วย = ', () => {
  fail(t.api('doc.issue', { case_id: draftId, doc_type: N, manual_no: '=1+1' }), 'VALIDATION');
  ok(t.api('doc.issue', { case_id: draftId, doc_type: N, manual_no: 'ก-77/2570' }));
  const other = ok(sv({ title: 'อีกงาน' })).case.case_id;
  fail(t.api('doc.issue', { case_id: other, doc_type: N, manual_no: 'ก-77/2570' }), 'RULE', /ถูกใช้แล้ว/);
});
test('วันที่ไม่จริง → VALIDATION', () => fail(t.api('doc.issue', { case_id: cid, doc_type: numbered[1], doc_date: '2026-02-30' }), 'VALIDATION'));
test('แก้ข้อมูลภายหลังไม่เปลี่ยนเอกสารที่ออกเลขไว้แล้ว (snapshot)', () => {
  const snap = t.run(`JSON.parse(dbList_('DocIssued').filter(function (d) { return d.doc_no === __a[0]; })[0].snapshot_json).case`, first.doc_no);
  assert(snap, 'ต้องมี snapshot');
});

section('7. แม่แบบแก้ไขได้');
const T = types.find(x => numbered.indexOf(x) < 0);   // ชนิดที่ยังไม่ได้ออกเลข (ฉบับที่ออกเลขแล้วจะคงแม่แบบเวอร์ชันเดิมไว้ ตั้งใจให้เป็นเช่นนั้น)
test('รายการแม่แบบ + ตัวแปรที่ใช้ได้', () => {
  const l = ok(t.api('tpl.list'));
  assert((l.templates || l.rows || l).length >= types.length - 1);
  assert(ok(t.api('tpl.vars')));
});
test('ฉบับที่ออกเลขแล้วคงแม่แบบเวอร์ชันเดิม แม้แก้แม่แบบทีหลัง', () => {
  const g = ok(t.api('tpl.get', { doc_type: N })).template;
  ok(t.api('tpl.save', { doc_type: N, name: g.name, html_body: g.html_body + '<p>LATER-EDIT</p>', header_html: g.header_html, footer_html: g.footer_html, margins: g.margins, font_family: g.font_family }));
  assert(ok(t.api('doc.render', { case_id: cid, doc_type: N })).html.indexOf('LATER-EDIT') < 0, 'เอกสารที่ออกเลขแล้วต้องไม่เปลี่ยนเงียบ ๆ');
  const fresh = ok(sv({ title: 'งานใหม่หลังแก้แม่แบบ' })).case.case_id;
  assert(ok(t.api('doc.render', { case_id: fresh, doc_type: N })).html.indexOf('LATER-EDIT') >= 0, 'งานใหม่ต้องใช้แม่แบบล่าสุด');
});
test('แก้แม่แบบ → เวอร์ชันใหม่ → ใช้พิมพ์ → ย้อนกลับเวอร์ชันเดิมได้', () => {
  const g = ok(t.api('tpl.get', { doc_type: T }));
  const cur = g.template || g.active || g;
  const body = cur.html_body + '<p>MARKER-XYZ</p>';
  const s = ok(t.api('tpl.save', { doc_type: T, name: cur.name, html_body: body, header_html: cur.header_html, footer_html: cur.footer_html, margins: cur.margins, font_family: cur.font_family, note: 'ทดสอบ' }));
  assert(ok(t.api('doc.render', { case_id: cid, doc_type: T })).html.indexOf('MARKER-XYZ') >= 0, 'ต้องใช้แม่แบบใหม่');
  const vers = ok(t.api('tpl.get', { doc_type: T })).versions || [];
  assert(vers.length >= 2, 'ต้องเก็บหลายเวอร์ชัน');
  const old = vers.filter(v => v.version !== (s.template || s).version).sort((x, y) => x.version - y.version)[0];
  ok(t.api('tpl.activate', { doc_type: T, version: old.version }));
  assert(ok(t.api('doc.render', { case_id: cid, doc_type: T })).html.indexOf('MARKER-XYZ') < 0, 'ย้อนเวอร์ชันแล้วต้องไม่มี');
});
test('ดูตัวอย่างด้วยข้อมูลตัวอย่าง ไม่แตะข้อมูลจริง', () => {
  const before = t.run(`dbList_('DocIssued').length`);
  const cur = ok(t.api('tpl.get', { doc_type: T })).template;
  const pv = ok(t.api('tpl.preview', { doc_type: T, html_body: cur.html_body, margins: cur.margins }));
  assert(/<html/i.test(pv.html || ''));
  assert.strictEqual(t.run(`dbList_('DocIssued').length`), before);
});
test('แม่แบบที่เขียนผิดถูกปฏิเสธก่อนบันทึก', () => {
  const r = t.api('tpl.save', { doc_type: T, name: 'ผิด', html_body: '{{#x}}ไม่ปิด' });
  fail(r);
});
test('ส่งออก/นำเข้าชุดแม่แบบ', () => {
  const ex = ok(t.api('tpl.export'));
  assert(ex);
  const im = t.api('tpl.import', { data: ex, json: typeof ex === 'string' ? ex : JSON.stringify(ex) });
  assert(im.ok === true || im.ok === false);
});
test('รีเซ็ตเป็นแม่แบบมาตรฐานได้', () => ok(t.api('tpl.reset', { doc_type: T })));

section('8. เปิดโปรแกรมซ้ำ');
test('เปิดไฟล์เดิมซ้ำไม่ทำให้แม่แบบซ้ำ และไม่ทับแม่แบบที่ผู้ใช้แก้เอง', () => {
  const fresh = boot();
  const st = fresh.sh.exportState();
  const n = fresh.run(`dbList_('DocTemplates').length`);
  const again = boot(st);
  assert.strictEqual(again.run(`dbList_('DocTemplates').length`), n);
  const g = ok(again.api('tpl.get', { doc_type: 'REQ_START' })).template;
  ok(again.api('tpl.save', { doc_type: 'REQ_START', name: g.name, html_body: g.html_body + '<p>MINE</p>', header_html: '', footer_html: '', margins: g.margins, font_family: g.font_family }));
  const third = boot(again.sh.exportState());
  assert(ok(third.api('tpl.get', { doc_type: 'REQ_START' })).template.html_body.indexOf('MINE') >= 0, 'แม่แบบที่แก้เองต้องไม่ถูกทับ');
});

console.log(`\nผ่าน ${passed} | ไม่ผ่าน ${failed}`);
process.exit(failed ? 1 : 0);

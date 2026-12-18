/**
 * tests/ui-test-phase4.js — ทดสอบหน้าเว็บของ Phase 4 บน Chromium จริง (เชื่อมกับโค้ด .gs ผ่าน mock)
 * ไล่ตั้งแต่ครูสร้างคำขอด้วย Wizard → ส่งอนุมัติ → ผู้อนุมัติ 4 คนพิจารณา → พัสดุรับเรื่อง/ใบเสนอราคา/ใบสั่ง
 * รัน: node tests/ui-test-phase4.js [โฟลเดอร์เก็บภาพหน้าจอ]
 */
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('playwright');
const { buildContext, ALL_FILES } = require('./mock');

const SHOTS = process.argv[2] || path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const INDEX = 'file://' + path.join(__dirname, '..', 'client', 'index.html');

(async () => {
  const opts = { files: ALL_FILES };
  const c = buildContext(opts);
  c.__run('setupDatabase()');
  opts.email = '';
  const run = (src, ...a) => { c.__a = a; return clone(c.__run(src)); };
  const PW = 'Test-pass-1234';
  const unameOf = (email) => email.split('@')[0].toLowerCase();
  const add = (email, role, name) => {
    run(`dbInsert_('Users', __a[0])`, { user_id: email, username: unameOf(email), display_name: name, role_id: role });
    run(`userSetPassword_(__a[0], __a[1], { mustChange: false })`, email, PW);
  };
  add('staff@gmail.com', 'R_STAFF', 'นางสาวสมหญิง ครูดี');
  add('proc@gmail.com', 'R_PROCUREMENT', 'นางพัสดุ ใจดี');
  add('fin@gmail.com', 'R_FINANCE', 'นางการเงิน รอบคอบ');
  add('head@gmail.com', 'R_FINANCE', 'นายหัวหน้า เจ้าหน้าที่');
  add('director@gmail.com', 'R_DIRECTOR', 'นายผู้อำนวยการ ใจกว้าง');
  run(`dbUpdate_('ApprovalFlows', 'AF-04', {approver_ref: 'head@gmail.com'})`);
  const prj = run(`dbInsert_('Projects', {fy_id:'FY2570', name_th:'โครงการพัฒนาการเรียนการสอน'}, {yearBe: 2570})`);
  run(`dbInsert_('Activities', {project_id: __a[0], source_id:'SRC-001', name_th:'จัดซื้อวัสดุการเรียน', allocated_amount: 100000})`, prj.project_id);
  run(`dbInsert_('Vendors', {name:'ร้านเอ การค้า', tax_id:'1234567890123'})`);

  const browser = await chromium.launch();
  await (async () => {})();
  const problems = [];
  let passed = 0;
  async function session(email, viewport) {
    const ctxB = await browser.newContext({ viewport: viewport || { width: 1360, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctxB.newPage();
    page.on('pageerror', e => problems.push(email + ' pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) problems.push(email + ' console: ' + m.text()); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await page.exposeFunction('__api', (token, action, payload) => { c.__a = [token, action, payload]; return clone(c.__run('apiCall(__a[0], __a[1], __a[2])')); });
    await page.addInitScript(() => {
      const mk = (ok, bad) => new Proxy({}, { get(_, name) {
        if (name === 'withSuccessHandler') return (f) => mk(f, bad);
        if (name === 'withFailureHandler') return (f) => mk(ok, f);
        return (...args) => { window.__api(...args).then(r => setTimeout(() => ok && ok(r), 5), e => bad && bad(e)); };
      } });
      window.google = { script: { run: mk(null, null) } };
    });
    await page.goto(INDEX);
    await page.fill('#un', unameOf(email));
    await page.fill('#pw', PW);
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
    await page.waitForSelector('.app');
    page.vis = (t, o) => page.getByText(t, o).first().waitFor({ state: 'visible', timeout: 6000 });
    page.nav = (label) => page.locator('.nav a', { hasText: label }).first().click();
    return page;
  }
  const step = async (name, fn) => {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.log('  ✗ ' + name + '\n      ' + e.message.split('\n').slice(0, 6).join('\n      ')); throw e; }
  };
  const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, n) });

  console.log('ทดสอบหน้าเว็บ Phase 4 บน Chromium');
  const staff = await session('staff@gmail.com');
  await step('ครู: เมนูแฟ้มงานปรากฏ และสร้างคำขอด้วย Wizard 4 ขั้นจนส่งขออนุมัติได้', async () => {
    await staff.nav('คำขอซื้อ/ขอจ้าง');
    await staff.vis('คำขอซื้อ/ขอจ้าง', { exact: true });
    await staff.getByRole('button', { name: /สร้างคำขอใหม่/ }).click();
    await staff.vis('สร้างคำขอซื้อ/ขอจ้างใหม่');
    await staff.fill('[data-k=title]', 'ซื้อวัสดุสำนักงาน');
    await staff.fill('[data-k=purpose]', 'ใช้ในการเรียนการสอน');
    await staff.fill('[data-o=case][data-k=department]', 'วิชาการ');
    await shot(staff, 'p4-01-wizard-step1.png');
    await staff.click('#next');
    await staff.fill('input[data-i="0"][data-k=description]', 'กระดาษ A4');
    await staff.fill('input[data-i="0"][data-k=quantity]', '10');
    await staff.fill('input[data-i="0"][data-k=unit]', 'รีม');
    await staff.fill('input[data-i="0"][data-k=unit_price]', '120');
    await staff.click('#addrow');
    await staff.fill('input[data-i="1"][data-k=description]', 'ปากกา');
    await staff.fill('input[data-i="1"][data-k=quantity]', '20');
    await staff.fill('input[data-i="1"][data-k=unit]', 'ด้าม');
    await staff.fill('input[data-i="1"][data-k=unit_price]', '15.5');
    assert.strictEqual((await staff.locator('#tot').innerText()).trim(), '1,510.00');
    await shot(staff, 'p4-02-wizard-items.png');
    await staff.click('#next');
    await staff.vis('ค่าเริ่มต้นมาจาก');
    assert.strictEqual(await staff.locator('[data-k=wht_rate]').inputValue(), '1');
    await staff.click('#next');
    await staff.vis('ตรวจสอบก่อนส่ง');
    await staff.vis('ข้อมูลครบถ้วน พร้อมส่งขออนุมัติ');
    await shot(staff, 'p4-03-wizard-review.png');
    await staff.click('#submit');
    await staff.locator('.modal').getByRole('button', { name: 'ส่งขออนุมัติ' }).click();
    await staff.vis('ซื้อวัสดุสำนักงาน');
    await staff.getByText('รออนุมัติ', { exact: true }).first().waitFor({ timeout: 6000 });
    assert(await staff.getByText('CASE-2570-0001').count() > 0);
    await shot(staff, 'p4-04-detail-pending.png');
  });
  await step('ครู: ฉบับที่ส่งแล้วไม่มีปุ่มแก้ไข และขั้นตอนต่อไปบอกว่ารอใคร', async () => {
    assert.strictEqual(await staff.locator('#edit').count(), 0);
    await staff.vis('รอ');
    assert.strictEqual(await staff.locator('#decide').count(), 0);
  });
  await step('ครู: ไม่เห็นยอดงบในหน้ารายละเอียด', async () => {
    assert.strictEqual(await staff.getByText('งบประมาณของกิจกรรม').count(), 0);
  });

  const approve = async (email, label) => {
    const p = await session(email);
    await p.waitForSelector('[data-go=approvals] .qbadge', { timeout: 6000 });
    await p.nav('รออนุมัติของฉัน');
    await p.vis('ซื้อวัสดุสำนักงาน');
    await p.getByRole('button', { name: 'พิจารณา' }).click();
    await p.vis('ซื้อวัสดุสำนักงาน');
    await p.click('#decide');
    await p.locator('textarea[name=cm]').fill('ผ่าน ' + label);
    await p.click('#dok');
    await p.vis('บันทึกผลอนุมัติแล้ว');
    return p;
  };
  await step('ผู้อนุมัติ 4 ขั้น (พัสดุ→การเงิน→หัวหน้า→ผอ.) เห็นเมื่อถึงคิว และอนุมัติครบ', async () => {
    const p1 = await approve('proc@gmail.com', 'พัสดุ');
    await shot(p1, 'p4-05-approve-proc.png');
    const fin = await session('fin@gmail.com');
    assert.strictEqual(await fin.locator('[data-go=approvals] .qbadge').innerText(), '1');
    await fin.close();
    await approve('fin@gmail.com', 'การเงิน');
    await approve('head@gmail.com', 'หัวหน้า');
    const dir = await approve('director@gmail.com', 'ผอ.');
    await dir.getByText('อนุมัติแล้ว', { exact: true }).first().waitFor({ timeout: 6000 });
    assert.strictEqual(run(`dbGet_('Cases', 'CASE-2570-0001').status`), 'Approved');
    assert.strictEqual(run('reservedNetForCase_(__a[0])', 'CASE-2570-0001'), 1510);
    await shot(dir, 'p4-06-detail-approved.png');
  });

  const proc = await session('proc@gmail.com');
  await step('พัสดุ: รับเรื่อง → เพิ่มใบเสนอราคา → เลือกผู้ได้รับคัดเลือก → ออกใบสั่ง', async () => {
    await proc.nav('คำขอซื้อ/ขอจ้าง');
    await proc.locator('tr[data-id]').first().click();
    await proc.vis('รับเรื่องเข้าดำเนินการจัดซื้อจัดจ้าง');
    await proc.click('#nextbtn');
    await proc.locator('.modal input[name=v]').fill('1/2570');
    await proc.locator('.modal').getByRole('button', { name: 'รับเรื่อง' }).click();
    await proc.vis('บันทึกผู้เสนอราคา/ใบเสนอราคา');
    await proc.click('#nextbtn');
    await proc.locator('.modal select[name=v]').selectOption({ label: 'ร้านเอ การค้า' });
    await proc.locator('.modal input[name=p]').fill('1500');
    await proc.locator('.modal input[name=n]').fill('1450');
    await proc.locator('.modal').getByRole('button', { name: 'บันทึก', exact: true }).click();
    await proc.vis('เลือกผู้ได้รับการคัดเลือกพร้อมเหตุผล');
    await proc.click('#nextbtn');   // มีใบเดียว เปิดฟอร์มเลือกให้เลย
    await proc.locator('.modal textarea[name=r]').fill('เสนอราคาเหมาะสม');
    await proc.locator('.modal').getByRole('button', { name: 'เลือก', exact: true }).click();
    await proc.vis('ออกใบสั่งซื้อ/ใบสั่งจ้าง');
    await proc.click('#nextbtn');
    await proc.locator('.modal').getByRole('button', { name: 'ออกใบสั่ง', exact: true }).click();
    await proc.vis('1,450.00');
    assert.strictEqual(run('reservedNetForCase_(__a[0])', 'CASE-2570-0001'), 1450);
    await shot(proc, 'p4-07-detail-order.png');
  });
  await step('พัสดุ: แต่งตั้งกรรมการตรวจรับ และตั้งวันที่ของขั้นตอน', async () => {
    await proc.locator('[data-cmt=INSPECT]').click();
    await proc.locator('.modal input[data-k=person_name]').first().fill('นายประธาน ตรวจดี');
    await proc.locator('.modal input[name=no]').fill('9/2570');
    await proc.locator('.modal').getByRole('button', { name: 'บันทึก', exact: true }).click();
    await proc.vis('นายประธาน ตรวจดี');
    await proc.locator('[data-date=REPORT]').click();
    await proc.locator('.modal').getByRole('button', { name: 'บันทึก', exact: true }).click();
    await proc.getByText('รายงานขอซื้อ/ขอจ้าง').first().waitFor({ timeout: 6000 });
  });
  await step('Dashboard: นับตามสถานะ และกดแถวแฟ้มล่าสุดเข้าไปที่แฟ้มได้', async () => {
    await proc.nav('แดชบอร์ด');
    await proc.vis('แฟ้มงานล่าสุด');
    await proc.locator('tr[data-case]').first().click();
    await proc.vis('ซื้อวัสดุสำนักงาน');
  });
  await step('มือถือ: หน้ารายละเอียดและ Wizard ไม่ล้นแนวนอน', async () => {
    const m = await session('proc@gmail.com', { width: 390, height: 800 });
    await m.click('#mbtn');
    await m.locator('.nav a', { hasText: 'คำขอซื้อ/ขอจ้าง' }).first().click();
    await m.locator('tr[data-id]').first().click();
    await m.vis('ซื้อวัสดุสำนักงาน');
    const bad = async (name) => {
      const ov = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov > 1) {
        const culprits = await m.evaluate(() => Array.from(document.querySelectorAll('body *')).filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !e.closest('.tbl-wrap') && !e.closest('.side') && !e.closest('.stepper') && !e.closest('.wiz')).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right)));
        assert.fail(name + ' ล้นแนวนอน ' + ov + 'px: ' + culprits.join(' | '));
      }
    };
    await bad('รายละเอียด');
    await shot(m, 'p4-08-mobile-detail.png');
    await m.click('#mbtn');
    await m.locator('.nav a', { hasText: 'คำขอซื้อ/ขอจ้าง' }).first().click();
    await m.getByRole('button', { name: /สร้างคำขอใหม่/ }).click();
    await m.vis('สร้างคำขอซื้อ/ขอจ้างใหม่');
    await bad('Wizard');
    await shot(m, 'p4-09-mobile-wizard.png');
    await m.close();
  });

  assert.deepStrictEqual(problems, [], 'พบข้อผิดพลาดในคอนโซลเบราว์เซอร์');
  console.log(`\nผ่าน ${passed} ขั้นตอน | ไม่พบข้อผิดพลาดในคอนโซล`);
  await browser.close();
})().catch(e => { console.error('\nล้มเหลว:', e.message); process.exit(1); });

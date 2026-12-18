/**
 * tests/ui-test.js — ทดสอบหน้าเว็บจริงด้วย Chromium เชื่อมกับโค้ดเซิร์ฟเวอร์ (.gs) ผ่าน mock ของ Google
 * รัน: node tests/ui-test.js [โฟลเดอร์เก็บภาพหน้าจอ]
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


// สร้างไฟล์ PNG จริง (สีไล่ระดับ) เพื่อทดสอบอัปโหลดโลโก้ที่ต้องย่อภาพในเบราว์เซอร์
function makePng(w, h) {
  const zlib = require('zlib');
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 30 + (x * 200 / w) | 0; raw[o + 1] = 90 + (y * 120 / h) | 0; raw[o + 2] = 200; } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const opts = { files: ALL_FILES };
  const c = buildContext(opts);
  c.__run('setupDatabase()');
  opts.email = '';
  const PW = 'Test-pass-1234';
  const unameOf = (email) => email.split('@')[0].toLowerCase();
  const add = (email, role, name) => {
    c.__a = [{ user_id: email, username: unameOf(email), display_name: name, role_id: role }]; c.__run(`dbInsert_('Users', __a[0])`);
    c.__run(`userSetPassword_('${email}', '${PW}', { mustChange: false })`);
  };
  add('staff@gmail.com', 'R_STAFF', 'นางสาวสมหญิง ครูดี');
  c.__run(`dbUpdate_('Users', 'owner@school.example', {display_name: 'นายผู้ดูแล ระบบดี', duty_codes: 'HEAD_OFFICER', username: 'owner'})`);
  c.__run(`userSetPassword_('owner@school.example', '${PW}', { mustChange: false })`);
  let patTemp = null;

  const browser = await chromium.launch();
  const ctxB = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctxB.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) problems.push('console: ' + m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());

  await page.exposeFunction('__api', (token, action, payload) => { c.__a = [token, action, payload]; return clone(c.__run('apiCall(__a[0], __a[1], __a[2])')); });
  await page.addInitScript(() => {
    window.google = { script: { run: new Proxy({}, { get: () => null }) } };
    const mk = (ok, bad) => new Proxy({}, { get(_, name) {
      if (name === 'withSuccessHandler') return (f) => mk(f, bad);
      if (name === 'withFailureHandler') return (f) => mk(ok, f);
      return (...args) => { window.__api(...args).then(r => setTimeout(() => ok && ok(r), 5), e => bad && bad(e)); };
    } });
    window.google.script.run = mk(null, null);
  });

  let passed = 0;
  const step = async (name, fn) => {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.log('  ✗ ' + name + '\n      ' + e.message.split('\n').slice(0, 6).join('\n      ')); await page.screenshot({ path: path.join(SHOTS, 'FAIL-' + passed + '.png') }); throw e; }
  };
  const vis = (t, o) => page.getByText(t, o).first().waitFor({ state: 'visible', timeout: 6000 });
  const nav = (label) => page.locator('.nav a', { hasText: label }).first().click();
  const login = async (email, pw) => {
    await page.goto('file://' + path.join(__dirname, '..', 'client', 'index.html'));
    await page.fill('#un', unameOf(email));
    await page.fill('#pw', pw || PW);
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  };

  console.log('ทดสอบหน้าเว็บบน Chromium');
  await step('ล็อกอินด้วยชื่อผู้ใช้ + รหัสผ่าน และเห็น Dashboard', async () => {
    await page.goto('file://' + path.join(__dirname, '..', 'client', 'index.html'));
    await page.screenshot({ path: path.join(SHOTS, '01-login.png') });
    await login('owner@school.example');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    await vis('กรอกข้อมูลโรงเรียน');
  });
  await step('รหัสผิดแสดงข้อความ (ไม่บอกว่าผิดที่ชื่อหรือรหัส) และไม่เข้าระบบ แล้วใส่ถูกเข้าได้', async () => {
    await page.evaluate(() => { sessionStorage.clear(); });
    await page.goto('file://' + path.join(__dirname, '..', 'client', 'index.html'));
    await page.fill('#un', 'owner');
    await page.fill('#pw', 'wrong-password-1');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
    await vis('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    assert.strictEqual(await page.locator('.app').count(), 0);
    assert.strictEqual(await page.inputValue('#pw'), '', 'ล้างช่องรหัสผ่านหลังผิด');
    await page.fill('#pw', PW);
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
  });
  await step('ข้อมูลโรงเรียน: แก้ไขแล้วชื่อขึ้นที่เมนูและรายการตั้งค่าหายไป', async () => {
    await nav('ข้อมูลโรงเรียน');
    await page.getByRole('button', { name: 'แก้ไขข้อมูลโรงเรียน' }).click();
    await page.fill('[name=name_th]', 'โรงเรียนบ้านทดสอบ');
    await page.fill('[name=name_short]', 'รร.บ้านทดสอบ');
    await page.fill('[name=tax_id]', '0-9940-00123-45-6');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('โรงเรียนบ้านทดสอบ');
    await page.waitForFunction(() => { const e = document.querySelector('.top .sch-name'); return e && e.innerText === 'โรงเรียนบ้านทดสอบ'; }, null, { timeout: 5000 })
      .catch(async () => { throw new Error('ชื่อโรงเรียนอยู่ที่แถบบน แต่พบ: ' + (await page.locator('.top .sch-name').first().innerText())); });
    await nav('แดชบอร์ด');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    assert.strictEqual(await page.getByText('กรอกข้อมูลโรงเรียน').count(), 0);
  });
  await step('โลโก้: ไม่มีโลโก้แสดงไอคอนสำรอง → อัปโหลด PNG ใหญ่ ระบบย่อภาพ → ขึ้นที่แถบบนก่อนช่องค้นหา', async () => {
    await nav('ข้อมูลโรงเรียน');
    await vis('ตราโรงเรียน (โลโก้)');
    assert.strictEqual(await page.locator('.top .sch img').count(), 0);
    assert.strictEqual(await page.locator('.top .sch .sch-ic').count(), 1);
    await page.locator('#logoFile').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makePng(900, 600) });
    await vis('เปลี่ยนโลโก้แล้ว');
    await page.locator('.top .sch img').waitFor({ state: 'visible', timeout: 6000 });
    const natural = await page.locator('.top .sch img').evaluate(i => [i.naturalWidth, i.naturalHeight]);
    assert(Math.max(...natural) <= 256 && Math.max(...natural) > 100, 'ภาพต้องถูกย่อไม่เกิน 256 px: ' + natural);
    // ลำดับในแถบบน: ปุ่มเมนู → โลโก้/ชื่อ → ปุ่มค้นหา
    const order = await page.evaluate(() => [...document.querySelector('.top').children].map(e => e.id || e.className.split(' ')[0]));
    assert(order.indexOf('mbtn') < order.indexOf('sch') && order.indexOf('sch') < order.indexOf('kbtn'), order.join(','));
    assert.strictEqual(c.__run(`dbList_('Schools')[0].logo_file_id`) ? true : false, true);
    await page.screenshot({ path: path.join(SHOTS, '10-topbar-logo.png') });
    await page.screenshot({ path: path.join(SHOTS, '10b-school-page.png'), fullPage: true });
  });
  await step('โลโก้: ไฟล์ที่ไม่ใช่ภาพถูกปฏิเสธด้วยข้อความที่เข้าใจได้ และลบโลโก้ได้', async () => {
    await page.locator('#logoFile').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await vis('เลือกไฟล์ภาพ');
    await page.getByRole('button', { name: 'ลบโลโก้' }).click();
    await page.locator('#modals').getByRole('button', { name: 'ลบโลโก้' }).click();
    await vis('ลบโลโก้แล้ว');
    await page.waitForFunction(() => !document.querySelector('.top .sch img'), null, { timeout: 5000 });
    assert.strictEqual(await page.locator('.top .sch img').count(), 0);
    await page.locator('#logoFile').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makePng(400, 400) });
    await vis('เปลี่ยนโลโก้แล้ว');
  });
  await step('ผู้ลงนาม: เห็น 4 ตำแหน่งตั้งต้น กรอกชื่อได้ และรายการค้างลดลง', async () => {
    await nav('ผู้ลงนามในเอกสาร');
    await vis('เจ้าหน้าที่พัสดุ');
    assert.strictEqual(await page.locator('tbody tr').count(), 4);
    await page.locator('tr', { hasText: 'ผู้อำนวยการโรงเรียน' }).getByRole('button', { name: 'แก้ไข' }).click();
    assert.strictEqual(await page.locator('[name=sign_key]').count(), 0, 'หน้าที่ผู้ลงนามแก้ไม่ได้');
    await page.fill('[name=prefix]', 'นาย');
    await page.fill('[name=full_name]', 'สมชาย ใจดี');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('สมชาย ใจดี');
    await page.screenshot({ path: path.join(SHOTS, '11-signatories.png') });
  });
  await step('สำรองข้อมูล: กดสำรอง ยืนยัน แล้วเห็นไฟล์ในรายการ และสำรองซ้ำทันทีถูกหน่วง', async () => {
    await nav('สำรองข้อมูล');
    await vis('ยังไม่เคยสำรอง');
    await page.getByRole('button', { name: /สำรองข้อมูลตอนนี้/ }).click();
    await page.locator('#modals').getByRole('button', { name: 'สำรองเลย' }).click();
    await vis('สำรองข้อมูลแล้ว');
    await vis('สำรอง 2');
    const shown = await page.locator('tbody tr td').nth(1).innerText();
    const lastTxt = await page.getByText('สำรองล่าสุด').locator('xpath=following-sibling::div').innerText();
    assert.strictEqual(shown, lastTxt, 'เวลาในรายการต้องตรงกับเวลาสำรองล่าสุด (เขตเวลาไทย)');
    assert.strictEqual(await page.locator('tbody tr').count(), 1);
    await page.getByRole('button', { name: /สำรองข้อมูลตอนนี้/ }).click();
    await page.locator('#modals').getByRole('button', { name: 'สำรองเลย' }).click();
    await vis('เพิ่งสำรองข้อมูลไป');
    await page.screenshot({ path: path.join(SHOTS, '12-backup.png'), fullPage: true });
  });
  await step('ผู้ขาย: เพิ่ม, ตรวจข้อผิดพลาดรายช่อง, ค้นหา, แก้ไข, ลบ + เลิกทำ', async () => {
    await nav('ผู้ขาย/ผู้รับจ้าง');
    await page.getByRole('button', { name: /เพิ่มผู้ขาย/ }).click();
    await page.fill('[name=name]', 'ร้านทดสอบ');
    await page.fill('[name=tax_id]', '123');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('13 หลัก');
    await page.fill('[name=tax_id]', '0-1055-12345-67-8');
    await page.fill('[name=phone]', '0812345678');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('บันทึกแล้ว');
    await vis('ร้านทดสอบ');
    await page.fill('#q', 'ไม่มีอยู่จริง');
    await vis('ยังไม่มีข้อมูล');
    await page.fill('#q', 'ทดสอบ');
    await page.locator('tr', { hasText: 'ร้านทดสอบ' }).getByRole('button', { name: 'แก้ไข' }).click();
    await page.fill('[name=phone]', '029998888');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('029998888');
    await page.locator('tr', { hasText: 'ร้านทดสอบ' }).getByRole('button', { name: 'ลบ' }).click();
    await page.locator('#modals').getByRole('button', { name: 'ลบ', exact: true }).click();
    await vis('ยังไม่มีข้อมูล');
    await page.getByRole('button', { name: 'เลิกทำ' }).click();
    await vis('ร้านทดสอบ');
  });
  await step('กัน XSS: ชื่อที่เป็นแท็ก HTML แสดงเป็นข้อความ ไม่ทำงาน', async () => {
    await page.getByRole('button', { name: /เพิ่มผู้ขาย/ }).click();
    await page.fill('[name=name]', '<img src=x onerror="window.__xss=1">');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('บันทึกแล้ว');
    await page.fill('#q', '');
    await page.waitForTimeout(300);
    assert.strictEqual(await page.evaluate(() => window.__xss), undefined);
    await vis('<img src=x');
  });
  await step('งบประมาณ: เพิ่มโครงการ/กิจกรรม ปรับวงเงิน ดูรายการเคลื่อนไหว', async () => {
    await nav('งบประมาณ');
    await page.getByRole('button', { name: /เพิ่มโครงการ/ }).click();
    await page.fill('[name=name_th]', 'โครงการพัฒนาคุณภาพผู้เรียน');
    await page.fill('[name=department]', 'ฝ่ายวิชาการ');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('โครงการพัฒนาคุณภาพผู้เรียน');
    await page.getByRole('button', { name: /เพิ่มกิจกรรม/ }).click();
    await page.selectOption('[name=project_id]', { index: 1 });
    await page.selectOption('[name=source_id]', { label: 'เงินอุดหนุน' });
    await page.fill('[name=name_th]', 'ซื้อวัสดุการเรียนการสอน');
    await page.fill('[name=allocated_amount]', '50,000');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('ซื้อวัสดุการเรียนการสอน');
    await vis('50,000.00');
    await page.getByRole('button', { name: 'ปรับวงเงิน' }).click();
    await page.fill('[name=amount]', '1000');
    await page.getByRole('button', { name: 'บันทึกการปรับปรุง' }).click();
    await vis('ต้องระบุเหตุผล');
    await page.fill('[name=note]', 'ได้รับจัดสรรเพิ่ม');
    await page.getByRole('button', { name: 'บันทึกการปรับปรุง' }).click();
    await vis('51,000.00');
    await page.getByRole('button', { name: 'รายการ', exact: true }).click();
    await vis('ปรับวงเงิน');
    await vis('ได้รับจัดสรรเพิ่ม');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'ปรับวงเงิน' }).click();
    await page.fill('[name=amount]', '-60000');
    await page.fill('[name=note]', 'ลองลดเกิน');
    await page.getByRole('button', { name: 'บันทึกการปรับปรุง' }).click();
    await vis('ลดวงเงินไม่ได้');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(SHOTS, '03-budget.png'), fullPage: true });
  });
  await step('Dashboard แสดงงบรวม โครงการ และแถบสัดส่วน (ธีมสว่าง)', async () => {
    await nav('แดชบอร์ด');
    await vis('51,000.00');
    await vis('โครงการพัฒนาคุณภาพผู้เรียน');
    await page.screenshot({ path: path.join(SHOTS, '02-dashboard-light.png'), fullPage: true });
  });
  await step('ตั้งค่า: ยืนยันค่าตามกฎหมายต้องระบุแหล่งอ้างอิง', async () => {
    await nav('ตั้งค่าระบบ');
    await vis('ยังไม่ได้ยืนยัน');
    const row = page.locator('.prow', { hasText: 'อัตราภาษีมูลค่าเพิ่ม' });
    assert.strictEqual(await row.getByRole('button', { name: 'ยืนยัน' }).count(), 0, 'ยังว่างอยู่ ต้องยืนยันไม่ได้');
    await row.getByRole('button', { name: 'แก้ไข' }).click();
    await page.fill('[name=v]', '7');
    await page.getByRole('button', { name: 'ตกลง' }).click();
    await vis('บันทึกแล้ว');
    await page.locator('.prow', { hasText: 'อัตราภาษีมูลค่าเพิ่ม' }).getByRole('button', { name: 'ยืนยัน' }).click();
    await page.fill('[name=v]', 'ประกาศทดสอบ');
    await page.getByRole('button', { name: 'ยืนยันความถูกต้อง' }).click();
    await vis('ยืนยันแล้ว');
    await page.screenshot({ path: path.join(SHOTS, '04-settings.png'), fullPage: true });
  });
  await step('วิธีจัดซื้อจัดจ้าง: กดยืนยันแล้วสถานะเปลี่ยน', async () => {
    await nav('วิธีจัดซื้อจัดจ้าง');
    await vis('ยังไม่ยืนยัน');
    await page.getByRole('button', { name: 'ยืนยัน', exact: true }).click();
    await page.fill('[name=v]', 'ระเบียบทดสอบ ข้อ 1');
    await page.getByRole('button', { name: 'ยืนยันความถูกต้อง' }).click();
    await vis('ยืนยันแล้ว');
  });
  await step('ผู้ใช้งาน: เพิ่มผู้ใช้ใหม่ ปรับสิทธิ์บทบาท แล้วผู้ใช้นั้นเห็นเมนูตามสิทธิ์ทันที', async () => {
    await nav('ผู้ใช้งาน');
    await page.getByRole('button', { name: /เพิ่มผู้ใช้/ }).click();
    assert.strictEqual(await page.locator('[name=user_id]').count(), 0, 'ไม่ต้องกรอกรหัสผู้ใช้ ระบบสร้างให้');
    await page.fill('[name=email]', 'Pat.Finance@Gmail.com');   // อีเมลไม่บังคับ
    await page.fill('[name=username]', 'Pat.Finance');
    await page.fill('[name=display_name]', 'นายพัฒน์ การเงิน');
    await page.selectOption('[name=role_id]', { label: 'เจ้าหน้าที่การเงิน' });
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await vis('สร้างบัญชีแล้ว');
    patTemp = (await page.locator('#cp').innerText()).trim();
    assert(/^[A-Za-z0-9]{12}$/.test(patTemp), patTemp);
    assert.strictEqual((await page.locator('#cu').innerText()).trim(), 'pat.finance');
    await page.screenshot({ path: path.join(SHOTS, '05a-credential.png') });
    await page.getByRole('button', { name: 'ปิด', exact: true }).click();
    await vis('pat.finance');
    await nav('สิทธิ์ตามบทบาท');
    await page.locator('#rt button', { hasText: 'ครูและบุคลากร' }).click();
    await page.locator('input[data-m=vendors][data-f=can_view]').check();
    await vis('บันทึกสิทธิ์แล้ว');
    await page.locator('#rt button', { hasText: 'ผู้ดูแลระบบ' }).click();
    assert.strictEqual(await page.locator('#pb input[type=checkbox]:not([disabled])').count(), 0, 'สิทธิ์ผู้ดูแลระบบต้องถูกล็อก');
    await page.screenshot({ path: path.join(SHOTS, '05-permissions.png'), fullPage: true });
  });
  await step('ผู้ใช้ใหม่: เข้าด้วยรหัสชั่วคราวแล้วถูกบังคับตั้งรหัสใหม่ก่อนใช้งาน (รหัสไม่ตรง/อ่อนถูกปฏิเสธ)', async () => {
    await page.click('#usr');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).click();
    await vis('เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านที่ผู้ดูแลระบบกำหนดให้');
    await login('pat.finance@gmail.com', patTemp);
    await vis('ตั้งรหัสผ่านใหม่ก่อนเริ่มใช้งาน');
    assert.strictEqual(await page.locator('.nav').count(), 0, 'ยังไม่เห็นเมนูระบบ');
    await page.screenshot({ path: path.join(SHOTS, '05b-force-change.png') });
    await page.fill('#op', patTemp); await page.fill('#np', 'Brand-new-pass-9'); await page.fill('#np2', 'Different-pass-9');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
    await vis('ไม่ตรงกัน');
    await page.fill('#np', 'short'); await page.fill('#np2', 'short');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
    await vis('อย่างน้อย 8');
    await page.fill('#np', 'Brand-new-pass-9'); await page.fill('#np2', 'Brand-new-pass-9');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    assert((await page.locator('.nav a').count()) > 0);
    await page.reload();
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
  });
  await step('เปลี่ยนรหัสผ่านเองจากเมนูผู้ใช้ แล้วล็อกอินด้วยรหัสใหม่ได้ ส่วนรหัสเก่าใช้ไม่ได้', async () => {
    await page.click('#usr');
    await page.getByRole('button', { name: /เปลี่ยนรหัสผ่าน/ }).click();
    await page.fill('#op', 'Brand-new-pass-9'); await page.fill('#np', 'Second-new-pass-7'); await page.fill('#np2', 'Second-new-pass-7');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
    await vis('เปลี่ยนรหัสผ่านแล้ว');
    await page.click('#usr');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).click();
    await login('pat.finance@gmail.com', 'Brand-new-pass-9');
    await vis('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    await login('pat.finance@gmail.com', 'Second-new-pass-7');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    await page.click('#usr');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).click();
    await login('owner@school.example');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
  });
  await step('ผู้ดูแลกด "รีเซ็ตรหัสผ่าน" ได้รหัสชั่วคราวใหม่ และรหัสเดิมของผู้ใช้นั้นใช้ไม่ได้อีก', async () => {
    await nav('ผู้ใช้งาน');
    await page.locator('tr', { hasText: 'pat.finance' }).getByRole('button', { name: 'รีเซ็ตรหัสผ่าน' }).click();
    await vis('รหัสผ่านชั่วคราวใหม่');
    await page.locator('#modals button[type=submit]').click();
    await vis('รีเซ็ตรหัสผ่านแล้ว');
    const t2 = (await page.locator('#cp').innerText()).trim();
    assert(/^[A-Za-z0-9]{12}$/.test(t2));
    await page.getByRole('button', { name: 'ปิด', exact: true }).click();
    assert.strictEqual(await page.locator('tr', { hasText: 'owner' }).getByRole('button', { name: 'รีเซ็ตรหัสผ่าน' }).count(), 0, 'รีเซ็ตรหัสของตนเองไม่ได้จากตาราง');
    const r = await page.evaluate(() => window.__api(null, 'auth.login', { username: 'pat.finance', password: 'Second-new-pass-7' }));
    assert.strictEqual(r.ok, false);
  });
  await step('ประวัติการใช้งาน: เห็นรายการและดูรายละเอียดก่อน/หลังแก้ไข', async () => {
    await nav('ประวัติการใช้งาน');
    await vis('เข้าสู่ระบบสำเร็จ');
    await page.locator('#fa').selectOption('UPDATE');
    await vis('รายละเอียด');
    await page.getByText('รายละเอียด', { exact: true }).first().click();
    await vis('ค่าใหม่');
    await page.keyboard.press('Escape');
  });
  await step('Ctrl+K เปิดค้นหาเมนู พิมพ์แล้วกด Enter ไปหน้านั้น', async () => {
    await page.keyboard.press('Control+k');
    await page.fill('#pq', 'ผู้ขาย');
    await page.keyboard.press('Enter');
    await vis('ผู้ขาย/ผู้รับจ้าง', { exact: true });
    assert.strictEqual(await page.locator('.pal').count(), 0);
  });
  await step('สลับธีมมืด + ปรับขนาดตัวอักษร และจำค่าไว้ในระบบ', async () => {
    await nav('แดชบอร์ด');
    await page.click('#thm');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.click('#fsp');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, '06-dashboard-dark.png'), fullPage: true });
    const prefs = await page.evaluate(() => window.__api(sessionStorage.getItem('tk'), 'prefs.get', {}));
    assert.strictEqual(prefs.data['ui.theme'], 'dark');
    assert.strictEqual(prefs.data['ui.font_scale'], '105');
  });
  await step('ครู: เห็นเมนูเท่าที่มีสิทธิ์ ไม่เห็นงบ/ผู้ใช้/ตั้งค่า', async () => {
    await page.click('#usr');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).click();
    await vis('เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านที่ผู้ดูแลระบบกำหนดให้');
    await login('staff@gmail.com');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    const items = await page.locator('.nav a').allInnerTexts();
    assert.deepStrictEqual(items.map(s => s.trim()), ['หน้าแรก', 'คำขอซื้อ/ขอจ้าง', 'รออนุมัติของฉัน', 'ผู้ขาย/ผู้รับจ้าง'], 'ครูเห็นแฟ้มงาน+ผู้ขาย (ที่แก้สิทธิ์ในขั้นก่อนหน้า) แต่ไม่เห็นงบ/ผู้ใช้/ตั้งค่า');
    assert.strictEqual(await page.locator('.qbadge:visible').count(), 0, 'ป้ายจำนวนรออนุมัติต้องซ่อนเมื่อเป็น 0');
    assert.strictEqual(await page.getByText('งบทั้งหมด').count(), 0);
    await page.screenshot({ path: path.join(SHOTS, '07-staff.png'), fullPage: true });
  });
  await step('Session ถูกยกเลิกฝั่งเซิร์ฟเวอร์: หน้าเว็บเด้งกลับหน้า Login พร้อมแจ้งเหตุผล', async () => {
    c.__run(`dbUpdate_('Users', 'staff@gmail.com', {is_active: false})`);
    await nav('ผู้ขาย/ผู้รับจ้าง');
    await vis('ไม่ได้รับอนุญาต');
    assert.strictEqual(await page.evaluate(() => sessionStorage.getItem('tk')), null);
  });
  await step('มือถือ: เมนูซ่อนอยู่และเปิดได้ด้วยปุ่ม, ไม่มีแถบเลื่อนแนวนอนของทั้งหน้า', async () => {
    c.__run(`dbUpdate_('Users', 'staff@gmail.com', {is_active: true})`);
    await page.setViewportSize({ width: 390, height: 844 });
    await login('owner@school.example');
    await vis('แดชบอร์ดงานพัสดุ ปีงบประมาณ 2570');
    await page.screenshot({ path: path.join(SHOTS, '08a-mobile-top.png') });
    assert.strictEqual(await page.locator('#side').evaluate(el => el.getBoundingClientRect().right <= 0), true);
    await page.click('#mbtn');
    await page.waitForTimeout(300);
    assert.strictEqual(await page.locator('#side').evaluate(el => el.getBoundingClientRect().left >= 0), true);
    const topOk = await page.evaluate(() => {
      const vis = (e) => e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
      const names = [...document.querySelectorAll('.top .sch-name')].filter(vis).map(e => e.textContent);
      const img = document.querySelector('.top .sch img');
      const nm = [...document.querySelectorAll('.top .sch-name')].find(vis);
      return { names, nameW: nm ? Math.round(nm.getBoundingClientRect().width) : 0, img: vis(img), right: document.querySelector('.top').scrollWidth - document.querySelector('.top').clientWidth };
    });
    if (!topOk.names.length) console.log('DEBUG', await page.evaluate(() => document.querySelector('.top').outerHTML.slice(0, 900) + ' css=' + [...document.querySelectorAll('.sch-name')].map(e => getComputedStyle(e).display + '/' + e.getBoundingClientRect().width).join(',')));
    assert.deepStrictEqual(topOk.names, ['รร.บ้านทดสอบ'], 'มือถือแสดงชื่อย่อ');
    assert.strictEqual(topOk.img, true, 'มือถือยังเห็นโลโก้');
    assert(topOk.nameW >= 60, 'ชื่อย่อบนมือถือต้องกว้างพออ่านได้ (>=60px) แต่ได้ ' + topOk.nameW);
    assert(topOk.right <= 1, 'แถบบนล้นแนวนอน ' + topOk.right);
    await page.screenshot({ path: path.join(SHOTS, '08-mobile-menu.png') });
    await page.locator('.nav a', { hasText: 'ผู้ขาย' }).first().click();
    await vis('ผู้ขาย/ผู้รับจ้าง', { exact: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) {
      const culprits = await page.evaluate(() => Array.from(document.querySelectorAll('body *')).filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !e.closest('.tbl-wrap') && !e.closest('.side')).slice(0, 5).map(e => e.tagName + '#' + e.id + '.' + e.className + ' right=' + Math.round(e.getBoundingClientRect().right)));
      assert.fail('หน้าล้นแนวนอน ' + overflow + 'px โดย: ' + culprits.join(' | '));
    }
    await page.screenshot({ path: path.join(SHOTS, '09-mobile-vendors.png') });
  });

  assert.deepStrictEqual(problems, [], 'พบข้อผิดพลาดในคอนโซลเบราว์เซอร์');
  console.log(`\nผ่าน ${passed} ขั้นตอน | ไม่พบข้อผิดพลาดในคอนโซล`);
  await browser.close();
})().catch(e => { console.error('\nล้มเหลว:', e.message); process.exit(1); });

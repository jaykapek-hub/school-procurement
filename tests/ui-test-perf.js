/**
 * tests/ui-test-perf.js — ทดสอบแคชฝั่งหน้าเว็บ ตัวตรวจเวอร์ชันข้อมูล และคิวบันทึกเบื้องหลัง บน Chromium จริง
 * รัน: node tests/ui-test-perf.js
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');
const { buildContext, ALL_FILES } = require('./mock');

const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const INDEX = 'file://' + path.join(__dirname, '..', 'client', 'index.html');

(async () => {
  const opts = { files: ALL_FILES };
  const c = buildContext(opts);
  c.__run('setupDatabase()');
  opts.email = '';
  const run = (src, ...a) => { c.__a = a; return clone(c.__run(src)); };
  const PW = 'Test-pass-1234';
  run(`dbInsert_('Users', __a[0])`, { user_id: 'proc@gmail.com', username: 'proc', display_name: 'นางพัสดุ ใจดี', role_id: 'R_PROCUREMENT' });
  run(`userSetPassword_(__a[0], __a[1], { mustChange: false })`, 'proc@gmail.com', PW);
  run(`dbInsert_('Vendors', {name:'ร้านเดิม การค้า', tax_id:'1234567890123'})`);

  const browser = await chromium.launch();
  const problems = [];
  const calls = [];
  let passed = 0;
  const ctxB = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctxB.newPage();
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) problems.push('console: ' + m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.exposeFunction('__api', (token, action, payload) => { calls.push(action); c.__a = [token, action, payload]; return clone(c.__run('apiCall(__a[0], __a[1], __a[2])')); });
  await page.addInitScript(() => {
    window.__offline = false;
    const mk = (ok, bad) => new Proxy({}, { get(_, name) {
      if (name === 'withSuccessHandler') return (f) => mk(f, bad);
      if (name === 'withFailureHandler') return (f) => mk(ok, f);
      return (...args) => {
        if (window.__offline) { setTimeout(() => bad && bad(new Error('offline')), 5); return; }
        window.__api(...args).then(r => setTimeout(() => ok && ok(r), 5), e => bad && bad(e));
      };
    } });
    window.google = { script: { run: mk(null, null) } };
  });
  const vis = (t, o) => page.getByText(t, o).first().waitFor({ state: 'visible', timeout: 6000 });
  const nav = (label) => page.locator('.nav a', { hasText: label }).first().click();
  const count = (a) => calls.filter(x => x === a).length;
  const step = async (name, fn) => {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.log('  ✗ ' + name + '\n      ' + e.message.split('\n').slice(0, 6).join('\n      ')); throw e; }
  };

  console.log('ทดสอบความเร็วหน้าเว็บบน Chromium');
  await page.goto(INDEX);
  await page.fill('#un', 'proc'); await page.fill('#pw', PW);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await page.waitForSelector('.app');
  await page.waitForTimeout(1500);   // รอโหลดล่วงหน้า

  await step('โหลดล่วงหน้า: หลังเข้าระบบหน้าแรก/คำขอ/งบถูกดึงไว้แล้ว กดเมนูไม่ต้องถามเซิร์ฟเวอร์อีก', async () => {
    const before = { d: count('dashboard.get'), c: count('case.list'), b: count('budget.overview') };
    assert(before.d >= 1 && before.c >= 1, JSON.stringify(before));
    await nav('คำขอซื้อ/ขอจ้าง'); await vis('คำขอซื้อ/ขอจ้าง', { exact: true });
    await nav('หน้าแรก'); await vis('หน้าแรก', { exact: true });
    await nav('คำขอซื้อ/ขอจ้าง'); await vis('คำขอซื้อ/ขอจ้าง', { exact: true });
    assert.strictEqual(count('case.list'), before.c, 'case.list ต้องไม่ถูกเรียกซ้ำ');
    assert.strictEqual(count('dashboard.get'), before.d, 'dashboard.get ต้องไม่ถูกเรียกซ้ำ');
  });

  await step('ผู้ขาย: เปิดครั้งแรกถามเซิร์ฟเวอร์ ครั้งต่อไปขึ้นทันทีจากแคช', async () => {
    await nav('ผู้ขาย'); await vis('ร้านเดิม การค้า');
    const n = count('resource.list');
    await nav('หน้าแรก'); await nav('ผู้ขาย'); await vis('ร้านเดิม การค้า');
    assert.strictEqual(count('resource.list'), n, 'ไม่ควรเรียก resource.list ซ้ำ');
  });

  await step('มีคนอื่นแก้ข้อมูล: กลับมาที่แท็บแล้วหน้าที่เปิดอยู่รีเฟรชเองเป็นข้อมูลใหม่ (ไม่ต้องกดอะไร)', async () => {
    run(`dbInsert_('Vendors', {name:'ร้านใหม่ ทดสอบ', tax_id:'9876543210987'})`);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await vis('ร้านใหม่ ทดสอบ');
  });

  await step('เขียนเอง: ข้อมูลที่แคชไว้ถูกล้าง และเห็นผลทันทีโดยไม่ต้องรีเฟรช', async () => {
    await page.evaluate(() => rpc('resource.update', { resource: 'vendors', id: 'VND-0001', data: { phone: '0812223333' } }));
    await page.evaluate(() => go('vendors', true));
    await vis('0812223333');
  });

  await step('ค่าตั้งส่วนตัว: ออฟไลน์แล้วเปลี่ยนค่า → เก็บคิวในเครื่อง เตือนก่อนปิดหน้า → กลับออนไลน์แล้วส่งเอง', async () => {
    await page.evaluate(() => { window.__offline = true; savePref({ 'ui.font_scale': 110 }); });
    await page.waitForTimeout(300);
    const q = await page.evaluate(() => localStorage.getItem('pq:proc@gmail.com'));
    assert(q && q.includes('110'), 'คิวต้องค้างอยู่: ' + q);
    const prevented = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    assert.strictEqual(prevented, true, 'ต้องเตือนก่อนปิดหน้าเมื่อมีงานค้าง');
    await vis('บันทึกไม่สำเร็จ');
    await page.evaluate(() => { window.__offline = false; window.dispatchEvent(new Event('online')); });
    await page.waitForTimeout(800);
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('pq:proc@gmail.com')), null, 'ส่งสำเร็จแล้วคิวต้องว่าง');
    const saved = run(`dbList_('UserPrefs').filter(function(r){ return r.pref_key === 'ui.font_scale'; })[0].pref_value`);
    assert.strictEqual(String(saved), '110');
    const prevented2 = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    assert.strictEqual(prevented2, false, 'ไม่มีงานค้างแล้ว ไม่ต้องเตือน');
  });

  await step('หน้า "ความเร็วระบบ" แสดงเวลาจริงและอัตราการตอบจากแคช', async () => {
    await page.click('#usr');
    await page.getByRole('button', { name: 'ความเร็วระบบ' }).click();
    await vis('ตอบจากแคช');
    await vis('เซิร์ฟเวอร์ทำงาน (ms)');
    await page.keyboard.press('Escape');
  });

  await step('ออกจากระบบแล้วแคชถูกล้าง: คนใหม่ที่เข้าเครื่องเดียวกันไม่เห็นข้อมูลของคนก่อน', async () => {
    await page.click('#usr');
    await page.getByRole('button', { name: /ออกจากระบบ/ }).click();
    await vis('เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านที่ผู้ดูแลระบบกำหนดให้');
    assert.strictEqual(await page.evaluate(() => rcache.map.size), 0);
    assert.strictEqual(await page.evaluate(() => rcache.v), null);
  });

  await browser.close();
  console.log(`\nผ่าน ${passed} ขั้นตอน | ` + (problems.length ? 'พบข้อผิดพลาดในคอนโซล:\n' + problems.join('\n') : 'ไม่พบข้อผิดพลาดในคอนโซล'));
  if (problems.length) process.exit(1);
})().catch(e => { console.log('ล้มเหลว: ' + e.message); process.exit(1); });

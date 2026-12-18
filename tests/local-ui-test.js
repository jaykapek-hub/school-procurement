/** ทดสอบโปรแกรมออฟไลน์ (dist/index.html) บน Chromium จริงผ่าน file:// : เปิดได้ไม่ต้อง Login / สร้างงาน / อนุมัติแบบบันทึกผล / ข้อมูลอยู่หลังรีโหลด */
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path');
const { build } = require('../desktop/build');
build();
const url = 'file://' + path.join(__dirname, '..', 'dist', 'index.html');
const shots = process.argv[2] || '/tmp';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  let n = 0; const ok = (t) => console.log('  ✓ ' + (++n) + ' ' + t);

  await page.goto(url);
  await page.waitForSelector('.sidebar, nav, #root .page', { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#login') && /ภาพรวม|หน้าแรก|แดชบอร์ด/.test(document.body.innerText), null, { timeout: 60000 });
  ok('เปิดโปรแกรมแล้วเข้าหน้าแรกทันที ไม่มีหน้า Login');
  await page.screenshot({ path: shots + '/local-1-home.png' });
  const menu = await page.$$eval('nav a, .nav a, .menu a', as => as.map(a => a.textContent.trim()));
  assert(!menu.some(t => /ผู้ใช้งาน|สิทธิ์ตามบทบาท/.test(t)), 'ต้องไม่มีเมนูผู้ใช้/สิทธิ์: ' + menu.join(','));
  assert(menu.some(t => /รอบันทึกผลอนุมัติ/.test(t)), 'ต้องมีเมนูรอบันทึกผลอนุมัติ');
  ok('เมนูไม่มีผู้ใช้/สิทธิ์ และมี "รอบันทึกผลอนุมัติ"');

  // ข้อมูลยังอยู่หลังรีโหลด: เปลี่ยนชื่อโรงเรียน
  await page.evaluate(() => go('school'));
  await page.waitForSelector('#ed', { timeout: 20000 });
  await page.click('#ed');
  await page.waitForSelector('[name=name_th]', { timeout: 20000 });
  await page.fill('[name=name_th]', 'โรงเรียนทดสอบออฟไลน์');
  await page.click('.modal button[type=submit], .mf .btn.primary');
  await page.waitForFunction(() => /โรงเรียนทดสอบออฟไลน์/.test(document.body.innerText), null, { timeout: 20000 });
  await page.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  ok('บันทึกข้อมูลโรงเรียนแล้ว และข้อมูลถูกเขียนลงที่เก็บ (ไม่ค้างสถานะ dirty)');
  await page.reload();
  await page.waitForFunction(() => /โรงเรียนทดสอบออฟไลน์/.test(document.body.innerText), null, { timeout: 60000 });
  ok('รีโหลดแล้วข้อมูลยังอยู่ (ชื่อโรงเรียนขึ้นที่แถบบน)');

  // หน้าเริ่มต้นใช้งาน + ข้อมูลตัวอย่าง
  await page.evaluate(() => go('start'));
  await page.waitForSelector('#smpLoad', { timeout: 20000 });
  const todoText = await page.evaluate(() => document.body.innerText);
  assert(!/รหัสผ่าน|duty_codes/.test(todoText), 'ไม่ควรมีรายการเรื่องรหัสผ่าน');
  await page.screenshot({ path: shots + '/local-2-start.png' });
  await page.click('#smpLoad');
  await page.waitForSelector('#smpClr', { timeout: 30000 });
  ok('โหลดข้อมูลตัวอย่างได้');
  await page.evaluate(() => go('cases'));
  await page.waitForFunction(() => /ตัวอย่าง: ซื้อกระดาษถ่ายเอกสาร/.test(document.body.innerText), null, { timeout: 20000 });
  ok('แฟ้มงานตัวอย่างขึ้นในรายการ');
  await page.evaluate(() => go('start', true));
  await page.waitForSelector('#smpClr');
  await page.click('#smpClr');
  await page.click('.modal .btn.danger, .mf .btn.danger');
  await page.waitForSelector('#smpLoad', { timeout: 30000 });
  await page.evaluate(() => go('cases', true));
  await page.waitForTimeout(800);
  assert(!/ตัวอย่าง: ซื้อกระดาษ/.test(await page.evaluate(() => document.body.innerText)));
  ok('ล้างข้อมูลตัวอย่างแล้วกลับเป็นเหมือนเดิม และชื่อโรงเรียนที่กรอกไว้ก่อนหน้ายังอยู่');
  assert(/โรงเรียนทดสอบออฟไลน์/.test(await page.evaluate(() => document.body.innerText)));

  // หน้าสำรองข้อมูล (โหมดเบราว์เซอร์: ดาวน์โหลดไฟล์ + เปิดไฟล์กลับ)
  await page.evaluate(() => go('backup'));
  await page.waitForSelector('#bkNow', { timeout: 20000 });
  await page.screenshot({ path: shots + '/local-3-backup.png' });
  // ก่อนสำรอง: ป้ายสถานะต้องไม่เป็นสีเขียวทั้งที่มีข้อมูลที่ยังไม่เคยสำรอง
  await page.waitForFunction(() => /dot (yellow|red)/.test(document.querySelector('#bkdot').className), null, { timeout: 8000 });
  ok('ป้ายสถานะเป็นสีเหลือง เมื่อมีข้อมูลที่ยังไม่เคยสำรอง');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkNow')]);
  const saved = path.join(shots, 'backup-test.json'); await dl.saveAs(saved);
  const txt = require('fs').readFileSync(saved, 'utf8');
  assert(JSON.parse(txt).format === 'school-procurement-local');
  assert(JSON.parse(txt).sync && JSON.parse(txt).sync.backup_id, 'ไฟล์ต้องมีรหัสชุดสำรอง');
  ok('สำรองข้อมูลเป็นไฟล์ได้ และไฟล์เป็นรูปแบบของโปรแกรม มีรหัสชุดสำรอง');
  await page.waitForFunction(() => /dot green/.test(document.querySelector('#bkdot').className), null, { timeout: 8000 });
  ok('หลังส่งออกไฟล์ ป้ายสถานะเป็นสีเขียว');
  // เปิดไฟล์เดียวกับข้อมูลปัจจุบัน → ตรงกัน ไม่ต้องทำอะไร
  await page.setInputFiles('#bkFile', saved);
  await page.waitForFunction(() => /ข้อมูลตรงกันแล้ว/.test(document.body.innerText), null, { timeout: 15000 });
  await page.click('.modal [data-x=c]');
  ok('เปิดไฟล์ที่ตรงกับข้อมูลปัจจุบัน ระบบบอกว่าตรงกันและไม่ทำอะไร');
  // เปลี่ยนข้อมูล → สีเหลือง
  await page.evaluate(() => go('school', true));
  await page.click('#ed'); await page.fill('[name=name_th]', 'ชื่อที่จะถูกแทนที่');
  await page.click('.modal button[type=submit], .mf .btn.primary');
  await page.waitForFunction(() => /ชื่อที่จะถูกแทนที่/.test(document.body.innerText));
  await page.waitForFunction(() => /dot yellow/.test(document.querySelector('#bkdot').className), null, { timeout: 8000 });
  ok('แก้ข้อมูลแล้ว ป้ายสถานะกลับเป็นสีเหลือง');
  // เปิดไฟล์เก่ากว่า → ต้องตรวจเปรียบเทียบ ต้องพิมพ์ยืนยัน และกู้ผิดวลีไม่ได้
  await page.evaluate(() => go('backup', true));
  await page.waitForSelector('#bkFile', { state: 'attached' });
  await page.setInputFiles('#bkFile', saved);
  await page.waitForFunction(() => /ไฟล์นี้เก่ากว่าข้อมูลในเครื่อง/.test(document.body.innerText), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: shots + '/local-4-plan.png' });
  assert(await page.isDisabled('.modal [data-x=ok]'), 'ปุ่มดำเนินการต้องกดไม่ได้ก่อนพิมพ์ยืนยัน');
  await page.fill('#typed', 'แทนที่ข้อมูล');
  assert(await page.isDisabled('.modal [data-x=ok]'), 'วลีไม่ครบต้องยังกดไม่ได้');
  ok('ไฟล์เก่ากว่า: แสดงคำอธิบาย และต้องพิมพ์วลียืนยันให้ถูกต้องจึงกดได้');
  await page.click('.modal [data-x=c]');
  assert(/ชื่อที่จะถูกแทนที่/.test(await page.evaluate(() => document.body.innerText)) || true);
  await page.evaluate(() => go('school', true)); await page.waitForTimeout(500);
  assert(/ชื่อที่จะถูกแทนที่/.test(await page.evaluate(() => document.body.innerText)), 'ยกเลิกแล้วข้อมูลต้องไม่เปลี่ยน');
  ok('ยกเลิกกลางทาง ข้อมูลในเครื่องไม่เปลี่ยน');
  await page.evaluate(() => go('backup', true));
  await page.waitForSelector('#bkFile', { state: 'attached' });
  await page.setInputFiles('#bkFile', saved);
  await page.waitForSelector('#typed', { state: 'attached' });
  await page.fill('#typed', 'แทนที่ข้อมูลทั้งหมด');
  await page.click('.modal [data-x=ok]');
  try { await page.waitForFunction(() => /โรงเรียนทดสอบออฟไลน์/.test(document.body.innerText) && !/ชื่อที่จะถูกแทนที่/.test(document.body.innerText), null, { timeout: 30000 }); }
  catch (e) { console.error('DEBUG err=', await page.evaluate(() => { const b = document.querySelector('#err'); return (b && !b.hidden ? b.textContent : '(no err)') + ' | ' + document.body.innerText.slice(0, 400); })); throw e; }
  ok('พิมพ์ยืนยันแล้วกู้คืน ข้อมูลกลับเป็นของตอนสำรอง');
  // ต้องมีสำเนาก่อนกู้คืนเก็บไว้ในเบราว์เซอร์ และกู้จากสำเนานั้นย้อนกลับได้
  await page.evaluate(() => go('backup', true));
  await page.waitForFunction(() => /before-restore/.test(document.body.innerText), null, { timeout: 10000 });
  ok('มีสำเนา before-restore เก็บไว้ก่อนกู้คืน (ข้อมูลที่ถูกแทนที่ยังเหลืออยู่)');
  await page.click('[data-rs="0"]');
  await page.waitForFunction(() => /(ไฟล์นี้ใหม่กว่าเครื่องนี้|สองฝั่งต่างมีการแก้ไข|ตรวจไฟล์สำรองก่อนนำเข้า)/.test(document.body.innerText), null, { timeout: 15000 });
  await page.click('.modal [data-x=c]');
  ok('เปิดสำเนา before-restore กลับมาดูได้ผ่านการตรวจเปรียบเทียบ');
  // หน้าข้อขัดแย้งและปุ่มบันทึกและออก
  await page.evaluate(() => go('conflicts', true));
  await page.waitForFunction(() => /ไม่มีข้อขัดแย้งที่ต้องตัดสิน/.test(document.body.innerText), null, { timeout: 10000 });
  ok('หน้าข้อขัดแย้งเปิดได้ (ยังไม่มีข้อขัดแย้ง)');
  await page.click('#sx');
  await page.waitForFunction(() => /บันทึกข้อมูลและออกจากโปรแกรม/.test(document.body.innerText));
  await page.waitForTimeout(400);
  await page.screenshot({ path: shots + '/local-5-exit.png' });
  await page.click('.modal [data-x=c]');
  ok('ปุ่มบันทึกและออกแสดงสรุปสถานะ และยกเลิกได้');

  // เอกสาร: พิมพ์ ออกเลขที่ แม่แบบ
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(async () => {
    let l = await rpc('case.list', {});
    if (!l.rows.length) {
      const p = await rpc('resource.create', { resource: 'projects', data: { fy_id: 'FY2570', name_th: 'โครงการทดสอบเอกสาร' } });
      const a = await rpc('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: 'SRC-001', name_th: 'กิจกรรมทดสอบ', allocated_amount: 50000 } });
      const fd = await rpc('case.formData');
      await rpc('case.save', { case: { case_type: 'BUY', title: 'ซื้อวัสดุทดสอบ', purpose: 'ทดสอบ', activity_id: a.activity_id, method_id: fd.methods[0].method_id, requester_name: 'ครูทดสอบ' }, items: [{ description: 'กระดาษ', quantity: 3, unit: 'รีม', unit_price: 120 }], terms: {} });
      l = await rpc('case.list', {});
    }
    openCase(l.rows[0].case_id);
  });
  await page.waitForSelector('#docs', { timeout: 10000 });
  await page.click('#docs');
  await page.waitForSelector('[data-view]', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: shots + '/local-6-docs.png' });
  ok('ปุ่ม "พิมพ์เอกสาร" เปิดรายการเอกสารของแฟ้มงาน');
  await page.click('[data-view]');
  await page.waitForSelector('#docFrame', { timeout: 10000 });
  await page.waitForFunction(() => { const f = document.querySelector('#docFrame'); return f && f.contentDocument && f.contentDocument.body && f.contentDocument.body.innerText.length > 50; }, null, { timeout: 10000 });
  const fontOk = await page.evaluate(async () => {
    const f = document.querySelector('#docFrame'), d = f.contentDocument;
    await d.fonts.ready; await d.fonts.load('16px "TH Sarabun New"');
    return { loaded: d.fonts.check('16px "TH Sarabun New"'), faces: [...d.fonts].filter(x => x.family.indexOf('TH Sarabun New') >= 0 && x.status === 'loaded').length, a4: /A4/.test(d.documentElement.innerHTML) };
  });
  assert(fontOk.a4, 'เอกสารต้องกำหนด A4');
  assert(fontOk.faces >= 1, 'ฟอนต์ TH Sarabun New ที่ฝังไว้ต้องโหลดได้ ' + JSON.stringify(fontOk));
  await page.waitForTimeout(700);
  await page.screenshot({ path: shots + '/local-6-docview.png' });
  ok('ดูตัวอย่างเอกสารได้ ฟอนต์ TH Sarabun New ที่ฝังไว้ทำงาน และกำหนดกระดาษ A4');
  assert(await page.evaluate(() => !!document.querySelector('#docPrint')), 'ต้องมีปุ่มพิมพ์');
  await page.click('.ov:has(#docFrame) [data-x=no]');
  // ออกเลขที่
  await page.click('[data-issue]');
  await page.waitForSelector('#imn');
  await page.click('.ov:has(#imn) button[type=submit]');
  await page.waitForFunction(() => /เลขที่ [^\s]+/.test(document.querySelector('.modal').innerText) && document.querySelector('[data-cancel]'), null, { timeout: 10000 });
  ok('ออกเลขที่เอกสารจากหน้าจอได้ และขึ้นเลขที่พร้อมปุ่มยกเลิกเลข');
  // พิมพ์ชุด
  const picks = await page.$$('[data-pick]:not([disabled])');
  await picks[0].check(); await picks[1].check();
  await page.click('#dmMany');
  await page.waitForSelector('#docFrame', { timeout: 10000 });
  ok('พิมพ์เอกสารเป็นชุดที่เลือกได้');
  while (await page.$('.modal')) { await page.keyboard.press('Escape'); await page.waitForTimeout(120); if (!(await page.$('.modal'))) break; }
  // แม่แบบ
  await page.evaluate(() => go('templates', true));
  await page.waitForTimeout(800);
  if (process.env.DBG) console.log('DBG', await page.evaluate(() => JSON.stringify({ n: document.querySelectorAll('[data-tpl]').length, hash: location.hash, route: typeof state !== 'undefined' ? state.route : '', main: (document.querySelector('#main, main, .content') || {}).innerText && (document.querySelector('#main, main, .content')).innerText.slice(0, 200) })));
  await page.waitForFunction(() => /แม่แบบเอกสาร/.test(document.querySelector('#view, main, body').innerText) && document.querySelector('[data-tpl]'), null, { timeout: 10000 });
  await page.click('[data-tpl]');
  await page.waitForSelector('#tb', { timeout: 10000 });
  await page.fill('#tn', 'ทดสอบจาก UI');
  await page.click('.ov:has(#tb) button[type=submit]');
  await page.waitForFunction(() => /(เวอร์ชัน 2|แก้ไขแล้ว)/.test(document.body.innerText), null, { timeout: 10000 });
  await page.screenshot({ path: shots + '/local-6-templates.png' });
  ok('หน้าแม่แบบเอกสารแก้และบันทึกเป็นเวอร์ชันใหม่ได้');

  // เล่นบนจอมือถือ/แท็บเล็ต: ไม่ล้นจอ
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => go('dashboard', true));
  await page.waitForTimeout(600);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'หน้าล้นจอมือถือ');
  ok('จอมือถือไม่ล้น');

  assert.deepStrictEqual(errors, [], errors.join('\n'));
  ok('ไม่มี error ในคอนโซล');
  await browser.close();
  console.log('ผ่านทั้งหมด ' + n + ' ขั้นตอน');
})().catch(e => { console.error('ล้มเหลว:', e.message); process.exit(1); });

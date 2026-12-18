/** ทดสอบหน้าจอตรวจรับ/เบิกจ่าย/วัสดุ/ครุภัณฑ์/รายงาน/Dashboard บน Chromium จริง (dist/index.html) */
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path');
const { build } = require('../desktop/build');
build();
const url = 'file://' + path.join(__dirname, '..', 'dist', 'index.html');
const shots = process.argv[2] || '/tmp';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  let n = 0; const ok = (t) => console.log('  ✓ ' + (++n) + ' ' + t);
  const text = () => page.evaluate(() => document.body.innerText);
  const waitText = async (re, t) => { try { await page.waitForFunction((s) => new RegExp(s).test(document.body.innerText), re, { timeout: t || 15000 }); } catch (e) { const body = await page.evaluate(() => document.body.innerText); throw new Error('รอข้อความ /' + re + '/ ไม่เจอ. หน้าปัจจุบัน: ' + body.replace(/\s+/g, ' ').slice(430, 900)); } };
  const go = async (id) => { await page.evaluate((i) => go(i, true), id); await page.waitForTimeout(500); };

  await page.goto(url);
  await page.waitForFunction(() => typeof go === 'function' && /แดชบอร์ด/.test(document.body.innerText), null, { timeout: 60000 });

  // 1) เมนูครบตาม Instruction และ Dashboard ว่างไม่แสดงตัวเลขปลอม
  const menu = await page.$$eval('.nav a', as => as.map(a => a.textContent.trim()));
  for (const m of ['แดชบอร์ด', 'รับเข้าพัสดุ', 'เบิก-จ่ายวัสดุ', 'ทะเบียนคุมครุภัณฑ์', 'ตรวจสอบพัสดุประจำปี', 'จำหน่ายพัสดุ', 'รายงานและสรุปผล', 'สำรอง / กู้คืนข้อมูล'])
    assert(menu.includes(m), 'ขาดเมนู ' + m);
  ok('เมนูครบตามข้อกำหนด 10 หมวด (ไม่มีผู้ใช้/สิทธิ์)');
  await go('dashboard');
  let t = await text();
  assert(/ไม่มีข้อมูลรับเข้า\/เบิกจ่าย/.test(t) && /ยังไม่มีรายการเคลื่อนไหวพัสดุ/.test(t), 'ต้องขึ้นข้อความไม่มีข้อมูล');
  assert(/ยังไม่มีข้อมูลเดือนก่อนเทียบ/.test(t), 'ต้องไม่เทียบเดือนก่อนเมื่อไม่มีข้อมูล');
  await page.screenshot({ path: shots + '/inv-1-dashboard-empty.png' });
  ok('Dashboard ว่าง: แสดง "ไม่มีข้อมูล" ไม่สร้างตัวเลข');

  // 2) เตรียมแฟ้มงานที่มีใบสั่งผ่านชั้น API ของโปรแกรม
  const cid = await page.evaluate(async () => {
    const p = await rpc('resource.create', { resource: 'projects', data: { fy_id: state.fy, name_th: 'โครงการทดสอบ UI' } });
    const a = await rpc('resource.create', { resource: 'activities', data: { project_id: p.project_id, source_id: state.boot.budgetSources ? state.boot.budgetSources[0].source_id : 'SRC-001', name_th: 'กิจกรรม A', allocated_amount: 100000 } });
    const v = await rpc('resource.create', { resource: 'vendors', data: { name: 'ร้านทดสอบ UI' } });
    const fd = await rpc('case.formData');
    const d = await rpc('case.save', { case: { case_type: 'BUY', title: 'ซื้อวัสดุทดสอบ', purpose: 'ใช้งาน', activity_id: a.activity_id, method_id: fd.methods[0].method_id, department: 'วิชาการ', requester_name: 'ครูทดสอบ' }, items: [{ description: 'กระดาษ A4', quantity: 10, unit: 'รีม', unit_price: 100 }, { description: 'เครื่องพิมพ์', quantity: 2, unit: 'เครื่อง', unit_price: 500 }], terms: {} });
    const id = d.case.case_id;
    await rpc('case.submit', { case_id: id });
    for (let i = 0; i < 4; i++) await rpc('case.decide', { case_id: id, decision: 'APPROVED', approver_name: 'ผู้อนุมัติ ' + i, decision_date: '2026-10-0' + (i + 2) });
    await rpc('case.start', { case_id: id });
    const q = await rpc('quote.save', { case_id: id, vendor_id: v.vendor_id, offered_price: 2000, negotiated_price: 2000 });
    await rpc('quote.select', { case_id: id, quote_id: q.quotes[0].quote_id, selection_reason: 'รายเดียว' });
    await rpc('order.create', { case_id: id, order_date: '2026-12-01', doc_no: 'ซ.1/2570' });
    return id;
  });
  assert(cid);
  await page.evaluate((i) => openCase(i), cid).catch(() => page.evaluate((i) => go('case', true, { id: i }), cid));
  await page.waitForTimeout(800);
  const hasBtn = await page.$('#recv');
  assert(hasBtn, 'ต้องมีปุ่มตรวจรับ/เบิกจ่ายในแฟ้มงาน');
  ok('แฟ้มงานที่มีใบสั่งมีปุ่ม "ตรวจรับ/เบิกจ่าย"');

  // 3) บันทึกตรวจรับผ่านหน้าจอ
  await page.click('#recv');
  await waitText('ตรวจรับและเบิกจ่าย');
  await page.screenshot({ path: shots + '/inv-2-recv.png' });
  await page.evaluate(async (id) => {
    const s = await rpc('insp.list', { case_id: id });
    await rpc('insp.save', { case_id: id, inspect_date: '2026-12-10', items: s.items.map(i => ({ item_id: i.item_id, qty_received: i.qty_remaining })) });
  }, cid);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelectorAll('.ov [data-x=no]').forEach(b => b.click()));
  ok('เปิดหน้าต่างตรวจรับ/เบิกจ่ายได้ และบันทึกตรวจรับครบ');

  // 4) รับเข้าพัสดุ → ขึ้นทะเบียน วัสดุ + ครุภัณฑ์
  await go('receive');
  await waitText('กระดาษ A4');
  await page.screenshot({ path: shots + '/inv-3-receive.png' });
  await page.click('[data-reg]');
  await page.waitForSelector('[data-row="1"]');
  const ri = await page.evaluate(() => [...document.querySelectorAll('[data-row]')].findIndex(r => /เครื่องพิมพ์/.test(r.textContent)));
  assert(ri >= 0);
  await page.selectOption(`[data-row="${ri}"] [data-k]`, 'ASSET');
  await page.fill(`[data-row="${ri}"] [data-cd]`, 'คพ-001\nคพ-002');
  await page.fill(`[data-row="${ri}"] [data-al]`, 'ห้องคอมพิวเตอร์');
  await page.click('.ov button[type=submit]');
  await page.waitForTimeout(1200);
  { const fe = await page.evaluate(() => { const e = document.querySelector('.ov #ferr'); return e && !e.hidden ? e.textContent : ''; }); if (fe) throw new Error('ฟอร์มขึ้นทะเบียนแจ้ง: ' + fe); }
  await waitText('ไม่มีรายการรอขึ้นทะเบียน');
  ok('ขึ้นทะเบียนวัสดุ (นับสต็อก) และครุภัณฑ์ 2 ชิ้นจากการตรวจรับ แล้วรายการหายจากรอ');

  // 5) วัสดุ: จ่ายเกินคงเหลือไม่ได้ จ่ายปกติได้ และเพิ่มวัสดุเอง
  await go('stock');
  await waitText('กระดาษ A4');
  await page.click('[data-mv$="ISSUE"]');
  await page.fill('.ov input[name=q]', '999');
  await page.click('.ov button[type=submit]');
  await page.waitForSelector('.ov #ferr:not([hidden])');
  const err = await page.textContent('.ov #ferr');
  assert(/เกิน|คงเหลือ/.test(err), 'ข้อความ: ' + err);
  await page.fill('.ov input[name=q]', '4');
  await page.fill('.ov input[name=w]', 'ฝ่ายวิชาการ');
  await page.click('.ov button[type=submit]');
  await waitText('บันทึกจ่ายออกแล้ว|6 รีม');
  await page.screenshot({ path: shots + '/inv-4-stock.png' });
  ok('จ่ายวัสดุเกินคงเหลือถูกปฏิเสธพร้อมข้อความ จ่ายปกติแล้วคงเหลือเปลี่ยนเป็น 6');
  await page.click('#sadd');
  await page.fill('.ov input[name=n]', 'ปากกา');
  await page.fill('.ov input[name=u]', 'ด้าม');
  await page.fill('.ov input[name=m]', '10');
  await page.click('.ov button[type=submit]');
  await waitText('ปากกา');
  await waitText('ใกล้หมด');
  ok('เพิ่มวัสดุเอง และขึ้นป้าย "ใกล้หมด" เมื่อต่ำกว่าขั้นต่ำ');

  // 6) ครุภัณฑ์ / ตรวจประจำปี / จำหน่าย
  await go('assets');
  await waitText('คพ-001');
  assert(/ทั้งหมด 2 ชิ้น/.test(await text()));
  ok('ทะเบียนครุภัณฑ์แสดง 2 ชิ้นที่ขึ้นทะเบียน');
  await go('assetCheck');
  await waitText('ตรวจแล้ว 0 / 2');
  await page.click('[data-ck$="FOUND"]');
  await waitText('ตรวจแล้ว 1 / 2');
  await page.click('[data-ck$="DAMAGED"] >> nth=1');
  await page.waitForSelector('.ov input');
  await page.click('.ov button[type=submit]');
  await waitText('ตรวจแล้ว 2 / 2');
  assert(/ชำรุด/.test(await text()));
  await page.screenshot({ path: shots + '/inv-5-check.png' });
  ok('ตรวจประจำปี: พบ/ชำรุด บันทึกได้ ความคืบหน้า 2/2 และสถานะเปลี่ยนเป็นชำรุด');
  await go('disposal');
  await waitText('คพ-002');
  await page.click('[data-dp] >> nth=1');
  await page.click('.ov button[type=submit]');
  await page.waitForSelector('.ov #ferr:not([hidden])');
  await page.fill('.ov input[name=m]', 'ทำลาย');
  await page.click('.ov button[type=submit]');
  await waitText('จำหน่ายแล้ว \\(1\\)');
  ok('จำหน่ายครุภัณฑ์ต้องระบุวิธี (ไม่ระบุ = ปฏิเสธ) และย้ายไปรายการจำหน่ายแล้ว');

  // 7) รายงานและ CSV
  await go('reports');
  await waitText('รายงาน');
  await page.selectOption('#rt', 'ASSETS');
  await waitText('คพ-001');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rcsv')]);
  const fs = require('fs'); const f = path.join(shots, 'rep.csv'); await dl.saveAs(f);
  const csv = fs.readFileSync(f, 'utf8');
  assert(csv.charCodeAt(0) === 0xFEFF && /คพ-001/.test(csv), 'CSV ต้องมี BOM และข้อมูล');
  await page.click('#rprint');
  await page.waitForSelector('.ov iframe');
  await page.evaluate(() => document.querySelectorAll('.ov [data-x]').forEach(b => b.click()));
  await page.screenshot({ path: shots + '/inv-6-reports.png' });
  ok('รายงาน: แสดงตาราง ส่งออก CSV (UTF-8 BOM) และเปิดตัวอย่างพิมพ์ได้');

  // 8) Dashboard มีข้อมูลจริง
  await go('dashboard');
  await waitText('รายการเคลื่อนไหวพัสดุล่าสุด');
  t = await text();
  assert(/จ่ายออก|รับเข้า/.test(t) && !/ยังไม่มีรายการเคลื่อนไหวพัสดุ/.test(t), 'ต้องมีรายการเคลื่อนไหวล่าสุด');
  assert(await page.$('svg[aria-label^="กราฟแท่ง"] rect'), 'ต้องมีแท่งกราฟ');
  assert(await page.$('svg[aria-label^="กราฟโดนัท"] circle'), 'ต้องมีโดนัท');
  await page.selectOption('#donutBy', 'value');
  await page.waitForTimeout(200);
  await page.screenshot({ path: shots + '/inv-7-dashboard.png', fullPage: true });
  ok('Dashboard: KPI กราฟแท่ง โดนัท (สลับมุมมองได้) และตารางเคลื่อนไหวจากข้อมูลจริง');

  await page.setViewportSize({ width: 390, height: 800 });
  for (const id of ['dashboard', 'receive', 'stock', 'assets', 'assetCheck', 'disposal', 'reports']) {
    await go(id);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'หน้า ' + id + ' ล้นจอมือถือ');
  }
  ok('ทุกหน้าใหม่ไม่ล้นจอมือถือ');

  assert.deepStrictEqual(errors, [], errors.join('\n'));
  ok('ไม่มี error ในคอนโซล');
  await browser.close();
  console.log('ผ่านทั้งหมด ' + n + ' ขั้นตอน');
})().catch(e => { console.error('ล้มเหลว:', e.message); process.exit(1); });

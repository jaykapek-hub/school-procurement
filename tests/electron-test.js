/**
 * ทดสอบโปรแกรมเดสก์ท็อปจริง (Electron) บน Linux ผ่าน xvfb : เก็บข้อมูลเป็นไฟล์, ไฟล์ .bak, สำรอง 2 ที่, กู้คืน, ปิดแล้วข้อมูลไม่หาย
 * รัน: xvfb-run -a node tests/electron-test.js <โฟลเดอร์ electron ที่ติดตั้งไว้>
 */
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const nm = process.argv[2];
const { _electron } = require('playwright');
const { stage } = require('../desktop/stage');
const electronBin = require(path.join(nm, 'node_modules', 'electron'));
const expectReject = async (p, re) => { let e = null; try { await p; } catch (x) { e = x; } assert(e && re.test(e.message), 'ต้องปฏิเสธด้วยข้อความ ' + re + ' แต่ได้ ' + (e && e.message)); };
(async () => {
  const appDir = stage(fs.mkdtempSync(path.join(os.tmpdir(), 'sp-app-')));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-data-'));
  const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-drive-'));
  let n = 0; const ok = (t) => console.log('  ✓ ' + (++n) + ' ' + t);
  const launch = () => _electron.launch({ executablePath: electronBin, args: [appDir, '--no-sandbox'], env: Object.assign({}, process.env, { SP_DATA_DIR: data }) });

  let app = await launch(); let win = await app.firstWindow();
  const errs = []; win.on('pageerror', e => errs.push(e.message));
  await win.waitForFunction(() => /ภาพรวม/.test(document.body.innerText), null, { timeout: 90000 });
  ok('เปิดโปรแกรมบน Electron ได้ ไม่มี Login');
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 20000 });
  assert(fs.existsSync(path.join(data, 'data.json')), 'ต้องมีไฟล์ data.json');
  ok('สร้างไฟล์ข้อมูลในโฟลเดอร์ข้อมูลตั้งแต่เปิดครั้งแรก');

  await win.evaluate(() => go('school'));
  await win.click('#ed'); await win.fill('[name=name_th]', 'โรงเรียนบนเดสก์ท็อป');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.waitForFunction(() => /โรงเรียนบนเดสก์ท็อป/.test(document.body.innerText));
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  assert(/โรงเรียนบนเดสก์ท็อป/.test(fs.readFileSync(path.join(data, 'data.json'), 'utf8')));
  ok('แก้ข้อมูลแล้วถูกเขียนลง data.json ทันที');
  assert(fs.existsSync(path.join(data, 'data.json.bak')));
  ok('มีไฟล์ .bak (สถานะก่อนหน้า)');

  // สำรอง 2 ที่
  await win.evaluate((d) => { /* ตั้งโฟลเดอร์ Drive โดยตรงผ่านไฟล์ config ในขั้นถัดไป */ }, drive);
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ driveDir: drive }));
  await win.evaluate(() => go('backup', true));
  await win.waitForSelector('#bkNow');
  await win.click('#bkNow');
  await win.waitForFunction(() => /สำรองในเครื่องและ Google Drive แล้ว/.test(document.body.innerText), null, { timeout: 20000 }).catch(async (e) => { console.log('หน้าจอตอนนั้น:', (await win.evaluate(() => document.body.innerText)).slice(0, 700)); console.log(fs.readdirSync(data), fs.readdirSync(drive)); throw e; });
  const lb = fs.readdirSync(path.join(data, 'backups')).filter(f => /^backup-.*manual\.json$/.test(f));
  const db = fs.existsSync(path.join(drive, 'SchoolProcurement_Backup', 'current_data.json')) && fs.existsSync(path.join(drive, 'SchoolProcurement_Backup', 'manifest.json'));
  assert(lb.length === 1 && db, 'ต้องสำรองทั้งในเครื่องและโฟลเดอร์ Drive');
  ok('สำรองข้อมูลลงเครื่องและโฟลเดอร์ Google Drive พร้อมกัน');

  // ปิดโปรแกรมด้วยการปิดหน้าต่าง แล้วเปิดใหม่ ข้อมูลต้องอยู่
  await win.evaluate(() => go('school', true));
  await win.click('#ed'); await win.fill('[name=name_th]', 'ชื่อสุดท้ายก่อนปิด');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.waitForFunction(() => /ชื่อสุดท้ายก่อนปิด/.test(document.body.innerText));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await new Promise(r => setTimeout(r, 2500));
  assert(/ชื่อสุดท้ายก่อนปิด/.test(fs.readFileSync(path.join(data, 'data.json'), 'utf8')));
  ok('ปิดหน้าต่างทันทีหลังแก้ ข้อมูลล่าสุดถูกเขียนก่อนปิด');
  await app.close().catch(() => {});

  app = await launch(); win = await app.firstWindow();
  await win.waitForFunction(() => /ชื่อสุดท้ายก่อนปิด/.test(document.body.innerText), null, { timeout: 90000 });
  ok('เปิดใหม่แล้วข้อมูลยังอยู่');

  // ซองข้อมูล v2: ตัวโปรแกรม (main) ประทับ checksum ลงไฟล์ และตรวจตอนเปิด
  await app.close().catch(() => {});
  const cryptoN = require('crypto');
  const jd = JSON.parse(fs.readFileSync(path.join(data, 'data.json'), 'utf8'));
  assert.strictEqual(jd.version, 2); assert(/^[0-9a-f]{8}-/.test(jd.dataset_id));
  assert.strictEqual(jd.integrity.hash, cryptoN.createHash('sha256').update(JSON.stringify(jd.sheets), 'utf8').digest('hex'));
  ok('data.json เป็นซองข้อมูล v2 มี dataset_id และ checksum ที่ตรงกับเนื้อหา');
  const cfg = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'));
  assert(/^[0-9a-f]{8}-/.test(cfg.deviceId), 'ต้องมีรหัสเครื่อง');
  ok('มีรหัสเครื่อง (device_id) ถาวรใน config');

  // ไฟล์ถูกแก้ด้วยมือแต่ยังเป็น JSON ถูกต้อง (checksum ไม่ตรง) → ต้องไม่ใช้ ให้ใช้ .bak และเก็บไฟล์ที่ถูกแก้ไว้เป็นหลักฐาน
  const goodBak = fs.readFileSync(path.join(data, 'data.json.bak'), 'utf8');
  fs.writeFileSync(path.join(data, 'data.json'), fs.readFileSync(path.join(data, 'data.json'), 'utf8').replace('ชื่อสุดท้ายก่อนปิด', 'ชื่อถูกแก้ด้วยมือ'));
  app = await launch(); win = await app.firstWindow();
  await win.waitForFunction(() => /ภาพรวม/.test(document.body.innerText), null, { timeout: 90000 });
  assert(!/ชื่อถูกแก้ด้วยมือ/.test(await win.evaluate(() => document.body.innerText)), 'ห้ามใช้ไฟล์ที่ checksum ไม่ตรง');
  assert(fs.readdirSync(data).some(f => /^data\.corrupt-/.test(f)), 'ต้องเก็บไฟล์ที่ถูกแก้ไว้เป็นหลักฐาน');
  ok('ไฟล์ที่ถูกแก้ (checksum ไม่ตรง) ไม่ถูกใช้ ใช้ .bak แทน และเก็บไฟล์เดิมไว้เป็นหลักฐาน');
  await win.evaluate(() => go('school', true));
  await win.click('#ed'); await win.fill('[name=name_th]', 'บันทึกหลังกู้จาก bak');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  assert.strictEqual(fs.readFileSync(path.join(data, 'data.json.bak'), 'utf8'), goodBak, 'ไฟล์เสียต้องไม่ไปทับ .bak ที่ดี');
  ok('บันทึกครั้งแรกหลังใช้ .bak ไม่เอาไฟล์เสียไปทับ .bak ที่ดี');

  // ไฟล์หลักเสีย → ใช้ .bak
  await app.close().catch(() => {});
  fs.writeFileSync(path.join(data, 'data.json'), '{ ไฟล์เสีย');
  app = await launch(); win = await app.firstWindow();
  await win.waitForFunction(() => /ภาพรวม/.test(document.body.innerText), null, { timeout: 90000 });
  ok('ไฟล์ข้อมูลหลักเสีย โปรแกรมยังเปิดได้โดยใช้ไฟล์ .bak');

  // กู้คืนจากรายการสำเนา: ต้องผ่านหน้าตรวจเปรียบเทียบ (ข้อมูลปัจจุบันถูกแก้หลังสำเนา จึงต้องพิมพ์ยืนยัน)
  const planConfirm = async () => {
    await win.waitForSelector('.modal [data-x=ok]', { timeout: 20000 });
    const rep = await win.$('input[name=act][value=replace]'); if (rep) await rep.check();
    if (await win.$('#typed')) await win.fill('#typed', 'แทนที่ข้อมูลทั้งหมด');
    await win.click('.modal [data-x=ok]');
  };
  await win.evaluate(() => go('backup', true));
  await win.waitForSelector('[data-rs]', { timeout: 20000 });
  const beforeSnaps = fs.readdirSync(path.join(data, 'backups')).filter(f => /before-restore/.test(f)).length;
  await win.click('[data-rs]');
  await win.waitForSelector('.modal [data-x=ok]', { timeout: 20000 });
  assert.strictEqual(fs.readdirSync(path.join(data, 'backups')).filter(f => /before-restore/.test(f)).length, beforeSnaps, 'แค่เปิดดูตัวอย่าง ห้ามเขียนไฟล์ใดเพิ่ม');
  ok('เปิดดูตัวอย่างก่อนกู้คืน ยังไม่แตะข้อมูลและไม่สร้างไฟล์เพิ่ม');
  await planConfirm();
  await win.waitForFunction(() => /โรงเรียนบนเดสก์ท็อป/.test(document.body.innerText), null, { timeout: 30000 });
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  assert(JSON.parse(fs.readFileSync(path.join(data, 'data.json'), 'utf8')).format === 'school-procurement-local');
  assert.strictEqual(fs.readdirSync(path.join(data, 'backups')).filter(f => /before-restore/.test(f)).length, beforeSnaps + 1, 'ต้องมีสำเนาก่อนกู้คืนเพิ่ม 1 ฉบับ (ไม่ซ้ำซ้อน)');
  ok('กู้คืนจากสำเนาได้ ไฟล์ข้อมูลหลักถูกเขียนใหม่ถูกต้อง และเก็บสำเนาก่อนกู้คืนไว้ 1 ฉบับ');

  // สำรองสองที่: รายงานผลแยกที่เก็บ และแจ้งสำเร็จเฉพาะที่ปลายทางยืนยันแล้ว
  await app.close().catch(() => {});
  const cfg2 = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')); cfg2.driveDir = drive;
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify(cfg2));
  app = await launch(); win = await app.firstWindow(); win.on('pageerror', e => errs.push(e.message));
  await win.waitForFunction(() => /ภาพรวม/.test(document.body.innerText), null, { timeout: 90000 });
  await win.evaluate(() => go('school', true));
  await win.click('#ed'); await win.fill('[name=name_th]', 'ก่อนสำรองสองที่');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  await win.waitForFunction(() => /dot (yellow|red)/.test(document.querySelector('#bkdot').className), null, { timeout: 8000 });
  const r1 = await win.evaluate(() => localHost.backupNow());
  assert.strictEqual(r1.local, true); assert.strictEqual(r1.drive, true);
  assert(fs.existsSync(path.join(drive, 'SchoolProcurement_Backup', 'current_data.json')), 'ต้องมีไฟล์ในโฟลเดอร์ Drive');
  const st1 = await win.evaluate(() => localHost.status());
  assert.strictEqual(st1.level, 'green'); assert.strictEqual(st1.reason, 'MATCH');
  assert(st1.providers.find(p => p.provider === 'local').at && st1.providers.find(p => p.provider === 'drive').at);
  ok('สำรองสองที่สำเร็จ: ที่เก็บทั้งสองมีเวลาและสถานะเป็นสีเขียว');
  // Drive ใช้ไม่ได้ (เช่นปิด Google Drive): ในเครื่องสำเร็จ Drive ไม่สำเร็จ → สีแดง และไม่โกหกว่าสำเร็จ
  fs.renameSync(drive, drive + '-gone');
  await win.evaluate(() => go('school', true));
  await win.click('#ed'); await win.fill('[name=name_th]', 'หลังโฟลเดอร์ Drive หาย');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  const r2 = await win.evaluate(() => localHost.backupNow());
  assert.strictEqual(r2.local, true); assert.strictEqual(r2.drive, false); assert(r2.driveError);
  const st2 = await win.evaluate(() => localHost.status());
  assert.strictEqual(st2.level, 'red'); assert.strictEqual(st2.reason, 'BACKUP_FAILED');
  assert(st2.providers.find(p => p.provider === 'drive').error);
  assert(st2.providers.find(p => p.provider === 'local').at && !st2.providers.find(p => p.provider === 'local').error);
  ok('Drive เขียนไม่ได้: ในเครื่องสำเร็จ แต่สถานะเป็นสีแดงพร้อมข้อความ ไม่รายงานว่าสำเร็จ');
  fs.renameSync(drive + '-gone', drive);
  await win.evaluate(() => localHost.backupNow());
  const st3 = await win.evaluate(() => localHost.status());
  assert.strictEqual(st3.level, 'green');
  ok('Drive กลับมาใช้ได้ สำรองใหม่แล้วสถานะกลับเป็นสีเขียว');
  // ชื่อไฟล์สำรองต้องไม่ซ้ำ แม้สำรองติดกันในวินาทีเดียว
  const files = fs.readdirSync(path.join(data, 'backups')).filter(f => /-manual\.json$/.test(f));
  assert.strictEqual(new Set(files).size, files.length); assert(files.length >= 3);
  ok('สำรองติด ๆ กัน ชื่อไฟล์ไม่ซ้ำ ไม่มีไฟล์ถูกเขียนทับ');

  // ===== ขั้น 3 =====
  const D = path.join(drive, 'SchoolProcurement_Backup'), cur = path.join(D, 'current_data.json');
  const ready = () => win.waitForFunction(() => /ภาพรวม|สำรอง/.test(document.body.innerText) && window.localHost, null, { timeout: 90000 });
  // ประวัติสะสม ไม่ลบ
  await win.evaluate(() => localHost.backupNow()); await win.evaluate(() => localHost.backupNow());
  const hist = fs.readdirSync(path.join(D, '_History'));
  assert(hist.length >= 3, 'ต้องมีประวัติสะสมใน _History: ' + hist.length);
  const man = JSON.parse(fs.readFileSync(path.join(D, 'manifest.json'), 'utf8'));
  assert.strictEqual(man.status, 'OK'); assert(man.backup_id && man.dataset_id && man.checksum);
  assert.strictEqual(fs.readdirSync(path.join(data, 'backups')).filter(f => /-auto\.json$/.test(f)).length, 0, 'ไม่มีไฟล์สำรองอัตโนมัติ');
  ok('ฉบับเดิมถูกเก็บใน _History สะสมไม่ลบ มี manifest และไม่มีการสำรองอัตโนมัติ');
  // ส่งต่อไปเครื่องอื่น
  const h = await win.evaluate(() => localHost.handoff());
  assert.strictEqual(h.drive, true);
  assert((await win.evaluate(() => localHost.info())).handoffAt, 'ต้องจำว่าส่งต่อแล้ว');
  await win.evaluate(() => go('backup', true));
  await win.waitForFunction(() => /ถูกส่งต่อไปเครื่องอื่นเมื่อ/.test(document.body.innerText), null, { timeout: 10000 });
  await win.click('#bkHand0');
  await win.waitForFunction(() => !/ถูกส่งต่อไปเครื่องอื่นเมื่อ/.test(document.body.innerText), null, { timeout: 10000 });
  assert(!(await win.evaluate(() => localHost.info())).handoffAt);
  ok('ส่งต่อไปเครื่องอื่น: สำรองขึ้น Drive สำเร็จก่อนจึงจดไว้ มีข้อความเตือน และปิดข้อความได้');
  // ข้อมูลคนละสายใน Drive: ไม่ทับ
  const keep = JSON.parse(fs.readFileSync(cur, 'utf8')); keep.dataset_id = 'DS-OTHER-00000000'; keep.sync.device_id = 'DEV-OTHER'; keep.sync.backup_id = 'other-backup-0001';
  const keepText = JSON.stringify(keep); fs.writeFileSync(cur, keepText);
  const rb = await win.evaluate(() => localHost.backupNow());
  assert.strictEqual(rb.local, true); assert.strictEqual(rb.drive, 'branch');
  assert.strictEqual(fs.readFileSync(cur, 'utf8'), keepText, 'ไฟล์หลักบน Drive ต้องไม่ถูกทับ');
  const brs = fs.readdirSync(path.join(D, '_Branches')); assert.strictEqual(brs.length, 1);
  const stb = await win.evaluate(() => localHost.status());
  assert.strictEqual(stb.level, 'red'); assert(/_Branches/.test(stb.providers.find(p => p.provider === 'drive').error));
  ok('Drive มีข้อมูลคนละสาย: ไม่ทับ เก็บฉบับนี้แยกใน _Branches และสถานะเป็นสีแดงพร้อมคำอธิบาย');
  // เปิดเป็นชุดข้อมูลที่สอง
  await win.evaluate(() => localHost.flush());
  await win.waitForFunction(() => window.__localDirty === false, null, { timeout: 15000 });
  const mainBefore = fs.readFileSync(path.join(data, 'data.json'), 'utf8');
  const sheetOf = (t, n) => JSON.stringify((JSON.parse(t).sheets.find(x => x.name === n) || {}).data);
  const plan = await win.evaluate((t) => localHost.planImport(t), keepText);
  assert.strictEqual(plan.kase, 'DIFFERENT_DATASET');
  await win.evaluate((t) => { startImport(t, 'ข้อมูลอีกเครื่อง.json'); }, keepText);
  await win.waitForSelector('.modal input[name=act][value=second]', { timeout: 10000 });
  assert(await win.evaluate(() => document.querySelector('.modal input[name=act][value=second]').checked), 'ชุดที่สองต้องเป็นตัวเลือกเริ่มต้น');
  assert(!(await win.evaluate(() => !!document.querySelector('#typedBox') && !document.querySelector('#typedBox').hidden)), 'ไม่ต้องพิมพ์ยืนยันเพราะไม่ทับข้อมูล');
  await win.click('.modal [data-x=ok]').catch(() => { /* หน้าโหลดใหม่ */ });
  await win.waitForFunction(() => window.__slot === 'second', null, { timeout: 90000 });
  await ready();
  assert(fs.existsSync(path.join(data, 'data-2.json')), 'ต้องมี data-2.json');
  assert.strictEqual(fs.readFileSync(path.join(data, 'data.json'), 'utf8'), mainBefore, 'ชุดหลักต้องไม่ถูกแตะเลยแม้แต่ไบต์เดียว');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')).slot, 'second');
  assert.strictEqual((await win.evaluate(() => localHost.info())).slot, 'second');
  await win.evaluate(() => go('backup', true));
  await win.waitForFunction(() => /ชุดข้อมูลที่สอง/.test(document.body.innerText) && document.querySelector('#bkSlot'), null, { timeout: 10000 });
  const r3 = await win.evaluate(() => localHost.backupNow());
  assert.strictEqual(r3.local, true);
  assert(fs.readdirSync(path.join(data, 'backups-2')).some(f => /-manual\.json$/.test(f)), 'ชุดที่สองสำรองแยกโฟลเดอร์');
  await expectReject(win.evaluate((t) => localHost.openAsSecond(t), keepText), /มีชุดข้อมูลที่สองอยู่แล้ว/);
  ok('เปิดเป็นชุดข้อมูลที่สอง: ชุดหลักไม่ถูกแตะ สำรองแยกโฟลเดอร์ ไม่ทับชุดที่สองที่มีอยู่');
  await win.evaluate(() => localHost.switchSlot('main')).catch(() => { /* หน้าโหลดใหม่ */ });
  await win.waitForFunction(() => window.__slot === 'main', null, { timeout: 90000 });
  await ready();
  const mainAfter = fs.readFileSync(path.join(data, 'data.json'), 'utf8');
  assert.strictEqual(JSON.parse(mainAfter).props.DATASET_ID, JSON.parse(mainBefore).props.DATASET_ID);
  ['Schools', 'Cases', 'Vendors', 'Budgets'].forEach(n => assert.strictEqual(sheetOf(mainAfter, n), sheetOf(mainBefore, n), 'ข้อมูลชุดหลักเปลี่ยน: ' + n));
  await win.evaluate(() => go('school', true));
  await win.waitForFunction(() => /หลังโฟลเดอร์ Drive หาย|ก่อนสำรองสองที่|โรงเรียน/.test(document.body.innerText), null, { timeout: 10000 });
  ok('สลับกลับชุดหลักได้ ข้อมูลชุดหลักเหมือนเดิม');
  // บันทึกและออก: รอเขียนข้อมูลเสร็จแล้วปิดโปรแกรมเอง
  await win.evaluate(() => go('school', true));
  await win.click('#ed'); await win.fill('[name=name_th]', 'ค่าสุดท้ายก่อนบันทึกและออก');
  await win.click('.modal button[type=submit], .mf .btn.primary');
  await win.click('#sx');
  await win.waitForSelector('.modal [data-x=go]', { timeout: 10000 });
  const closed = new Promise(res => app.process().once('exit', res));
  await win.click('.modal [data-x=go]');
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error('โปรแกรมไม่ปิดหลังกดบันทึกและออก')), 20000))]);
  assert(/ค่าสุดท้ายก่อนบันทึกและออก/.test(fs.readFileSync(path.join(data, 'data.json'), 'utf8')), 'ข้อมูลล่าสุดต้องอยู่ในไฟล์ก่อนปิด');
  ok('ปุ่มบันทึกและออก: ข้อมูลล่าสุดถูกเขียนลงไฟล์แล้วโปรแกรมปิดเอง');
  app = null;

  assert.deepStrictEqual(errs, [], errs.join('\n'));
  ok('ไม่มี error ในหน้าจอ');
  console.log('ผ่านทั้งหมด ' + n + ' ขั้นตอน');
})().catch(e => { console.error('ล้มเหลว:', e.message); process.exit(1); });

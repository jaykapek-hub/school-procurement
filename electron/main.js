/**
 * electron/main.js — โปรแกรมเดสก์ท็อป Windows (ไม่ต้องใช้สิทธิ์ Admin)
 * หน้าที่: เปิดหน้าต่าง เก็บข้อมูลเป็นไฟล์ (เขียนแบบปลอดภัย มีไฟล์ .bak) และสำรองข้อมูล 2 ที่ (ในเครื่อง + โฟลเดอร์ Google Drive)
 */
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Envelope = require('./envelope.js');
const Drive = require('./drive-adapter.js');

if (process.env.SP_DATA_DIR) app.setPath('userData', process.env.SP_DATA_DIR);   // ใช้ตอนทดสอบ/ย้ายที่เก็บข้อมูล

const BACKUP_RE = /^backup-\d{8}-\d{6}-(auto|manual|before-restore|before-merge|before-migration|before-reset)\.json$/;
// ไม่มีการสำรองหรือลบไฟล์อัตโนมัติ: สำรองเมื่อผู้ใช้สั่งเท่านั้น และไม่ลบสำเนาใดเลย (ไฟล์ -auto จากรุ่นเก่ายังเปิดดูได้)

const dataDir = () => app.getPath('userData');
const slot = () => (readConfig().slot === 'second' ? 'second' : 'main');   // ชุดข้อมูลที่ใช้อยู่: หลัก หรือ "ชุดที่สอง" (ข้อมูลคนละสายที่เปิดแยกไว้)
const dataFile = () => path.join(dataDir(), slot() === 'second' ? 'data-2.json' : 'data.json');
const backupDir = () => path.join(dataDir(), slot() === 'second' ? 'backups-2' : 'backups');
const configFile = () => path.join(dataDir(), 'config.json');

function readConfig() { try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch (e) { return {}; } }
function writeConfig(c) { fs.mkdirSync(dataDir(), { recursive: true }); fs.writeFileSync(configFile(), JSON.stringify(c, null, 2), 'utf8'); }

const sha256 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
/** ตรวจไฟล์ข้อมูล: รูปแบบ + (ถ้าเป็นซอง v2) จำนวนรายการและ checksum. ไฟล์รุ่นเก่า (v1) ยังเปิดได้ */
function checkData(text) {
  try {
    const j = JSON.parse(text);
    if (!j || j.format !== 'school-procurement-local' || !Array.isArray(j.sheets)) return { ok: false, message: 'ไม่ใช่ไฟล์ข้อมูลของโปรแกรม' };
    const v = Envelope.verify(j, { sha256hex: sha256 });   // schema รุ่นใหม่กว่า ตรวจโดย Worker (รู้เวอร์ชันของโปรแกรม)
    return v.ok ? { ok: true } : { ok: false, message: v.message };
  } catch (e) { return { ok: false, message: 'อ่านไฟล์ไม่ได้ (รูปแบบ JSON เสีย)' }; }
}
const validData = (text) => checkData(text).ok;
/** ประทับ checksum ลงซอง v2 (Worker ไม่คำนวณตอนบันทึกประจำ เพื่อไม่ให้หน่วง) */
function stampHash(text) {
  const j = JSON.parse(text);
  if (Number(j.version || 1) >= 2 && j.integrity) { j.integrity.hash = Envelope.hashSheets(j.sheets, sha256); return JSON.stringify(j); }
  return text;
}
function deviceId() {
  const c = readConfig();
  if (!c.deviceId) { c.deviceId = crypto.randomUUID(); writeConfig(c); }
  return c.deviceId;
}
const p2 = (n) => String(n).padStart(2, '0');
function stampNow() { const d = new Date(); return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()); }

/** ชื่อไฟล์สำรองที่ไม่ซ้ำ: ถ้าชื่อนี้มีอยู่แล้ว (ในวินาทีเดียวกัน) ขยับวินาทีไปเรื่อย ๆ ไม่เขียนทับของเดิมเด็ดขาด */
function uniqueBackupName(dirs, tag) {
  const base = Date.now();
  for (let i = 0; i < 600; i++) {
    const d = new Date(base + i * 1000);
    const st = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
    const name = 'backup-' + st + '-' + tag + '.json';
    if (!dirs.some((dir) => dir && fs.existsSync(path.join(dir, name)))) return name;
  }
  throw new Error('สร้างชื่อไฟล์สำรองที่ไม่ซ้ำไม่ได้');
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** สำรอง: ในเครื่องเสมอ (ไม่ลบเก่า) + โฟลเดอร์ Google Drive ถ้าตั้งไว้ (ผ่านตัวเชื่อม ไม่ทับของอีกเครื่อง) */
function doBackup(text, backupId) {
  const cfg = readConfig();
  const name = uniqueBackupName([backupDir()], 'manual');
  const out = { name, local: false, drive: null, driveError: '', driveNote: '' };
  fs.mkdirSync(backupDir(), { recursive: true });
  writeAtomic(path.join(backupDir(), name), text);
  out.local = true;
  if (cfg.driveDir) {
    try {
      const r = Drive.backup({ driveDir: cfg.driveDir, text, deviceId: deviceId(), seen: cfg.driveSeen || [], checkData });
      if (r.mode === 'current') { out.drive = true; const c = readConfig(); c.driveSeen = (c.driveSeen || []).concat(r.backup_id).slice(-100); writeConfig(c); }
      else { out.drive = 'branch'; out.driveNote = 'ใน Google Drive มีข้อมูลของอีกเครื่องที่เครื่องนี้ยังไม่เคยตรวจหรือรวม จึงไม่ทับ และเก็บฉบับนี้แยกไว้ในโฟลเดอร์ _Branches แทน'; }
    } catch (e) { out.drive = false; out.driveError = (e && e.message) || String(e); }
  }
  const c = readConfig(); c.lastBackupAt = Date.now(); writeConfig(c);
  return out;
}

function listBackups() {
  const rows = [];
  try { fs.readdirSync(backupDir()).filter((f) => BACKUP_RE.test(f)).forEach((f) => rows.push({ name: f, rel: f, where: 'ในเครื่อง', at: fs.statSync(path.join(backupDir(), f)).mtime.toISOString() })); } catch (e) { /* ข้าม */ }
  Drive.list(readConfig().driveDir).forEach((r) => rows.push(r));
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
}

/* ---------------- IPC ---------------- */
ipcMain.handle('desk:load', () => {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tryRead = (f) => { try { const t = fs.readFileSync(f, 'utf8'); return checkData(t).ok ? t : null; } catch (e) { return null; } };
  if (!fs.existsSync(dataFile()) && !fs.existsSync(dataFile() + '.bak')) return null;     // เครื่องใหม่
  const main = tryRead(dataFile());
  if (main) return main;
  const bak = tryRead(dataFile() + '.bak');
  if (bak) {
    // ไฟล์หลักเสีย/ถูกแก้: ย้ายไปเก็บเป็นหลักฐาน (ไม่ลบ) เพื่อไม่ให้การบันทึกครั้งถัดไปเอาไฟล์เสียไปทับ .bak ที่ดีอยู่
    if (fs.existsSync(dataFile())) { try { fs.renameSync(dataFile(), path.join(dataDir(), 'data.corrupt-' + stampNow() + '.json')); } catch (e) { /* ข้าม */ } }
    return bak;
  }
  throw new Error('ไฟล์ข้อมูลเสียหาย กรุณาเปิดโฟลเดอร์ข้อมูลแล้วใช้ไฟล์ในโฟลเดอร์ backups กู้คืน');
});

ipcMain.handle('desk:save', (e, text) => {
  if (typeof text !== 'string') throw new Error('ข้อมูลที่จะบันทึกไม่ถูกต้อง (ไม่ได้เขียนทับไฟล์เดิม)');
  let j0; try { j0 = JSON.parse(text); } catch (err) { j0 = null; }
  if (!j0 || j0.format !== 'school-procurement-local' || !Array.isArray(j0.sheets)) throw new Error('ข้อมูลที่จะบันทึกไม่ถูกต้อง (ไม่ได้เขียนทับไฟล์เดิม)');
  text = stampHash(text);
  const chk = checkData(text);
  if (!chk.ok) throw new Error('ข้อมูลที่จะบันทึกไม่ผ่านการตรวจ (' + chk.message + ') ไม่ได้เขียนทับไฟล์เดิม');
  fs.mkdirSync(dataDir(), { recursive: true });
  if (fs.existsSync(dataFile())) { try { fs.copyFileSync(dataFile(), dataFile() + '.bak'); } catch (err) { /* ข้าม */ } }
  writeAtomic(dataFile(), text);
  return true;
});

ipcMain.handle('desk:backupNow', (e, text, backupId) => {
  const chk = checkData(text);
  if (!chk.ok) throw new Error('ข้อมูลไม่ถูกต้อง สำรองไม่ได้ (' + chk.message + ')');
  return doBackup(stampHash(text), backupId);
});

/** จำว่าเครื่องนี้เคยเห็น/รวมข้อมูลฉบับ backup_id นี้แล้ว (ใช้ตัดสินว่าเขียนทับ current_data.json ได้ไหม) */
ipcMain.handle('desk:seen', (e, id) => {
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return false;
  const c = readConfig(); c.driveSeen = (c.driveSeen || []).concat(id).slice(-100); writeConfig(c); return true;
});

/** ส่งต่อไปเครื่องอื่น: จำไว้ว่าข้อมูลถูกส่งต่อแล้ว (เตือนอ่อน ๆ ถ้ากลับมาใช้เครื่องนี้) */
ipcMain.handle('desk:handoff', (e, on) => { const c = readConfig(); if (on) c.handoffAt = Date.now(); else delete c.handoffAt; writeConfig(c); return true; });

/** เปิด/สลับชุดข้อมูล: 'second' พร้อมข้อความไฟล์ = สร้างชุดที่สองจากไฟล์นั้น (ไม่ทับชุดที่สองที่มีอยู่) */
ipcMain.handle('desk:switchSlot', (e, to, text) => {
  if (to !== 'main' && to !== 'second') throw new Error('คำขอไม่ถูกต้อง');
  const second = path.join(dataDir(), 'data-2.json');
  if (to === 'second' && typeof text === 'string') {
    if (fs.existsSync(second) || fs.existsSync(second + '.bak')) throw new Error('มีชุดข้อมูลที่สองอยู่แล้ว สลับไปใช้ได้เลย (ไม่ทับของเดิม)');
    const chk = checkData(text);
    if (!chk.ok) throw new Error('ไฟล์นี้ใช้ไม่ได้: ' + chk.message);
    fs.mkdirSync(dataDir(), { recursive: true });
    writeAtomic(second, stampHash(text));
  } else if (to === 'second' && !fs.existsSync(second)) throw new Error('ยังไม่มีชุดข้อมูลที่สอง');
  const c = readConfig(); c.slot = to; writeConfig(c);
  return true;
});

ipcMain.handle('desk:deviceId', () => deviceId());

/** เก็บสำเนาไฟล์ต้นฉบับก่อนอัปเกรดโครงสร้าง (ชื่อ before-migration เก็บถาวร ไม่ถูกลบเอง) */
ipcMain.handle('desk:snapshot', (e, tag, text) => {
  if (['before-migration', 'before-reset', 'before-restore', 'before-merge'].indexOf(tag) < 0 || typeof text !== 'string') throw new Error('คำขอเก็บสำเนาไม่ถูกต้อง');
  fs.mkdirSync(backupDir(), { recursive: true });
  const name = uniqueBackupName([backupDir()], tag);
  writeAtomic(path.join(backupDir(), name), stampHash(text));
  return name;
});

ipcMain.handle('desk:info', () => {
  const c = readConfig();
  return { kind: 'desktop', deviceId: deviceId(), dataDir: dataDir(), backupDir: backupDir(), driveDir: c.driveDir || '', lastBackupAt: c.lastBackupAt || null,
    slot: slot(), hasSecond: fs.existsSync(path.join(dataDir(), 'data-2.json')), handoffAt: c.handoffAt || null };
});

ipcMain.handle('desk:chooseDrive', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'เลือกโฟลเดอร์ใน Google Drive สำหรับเก็บไฟล์สำรอง', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = r.filePaths[0];
  const probe = path.join(dir, '.write-test-' + Date.now());
  try { fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe); } catch (err) { throw new Error('เขียนไฟล์ในโฟลเดอร์นี้ไม่ได้: ' + err.message); }
  const c = readConfig(); c.driveDir = dir; writeConfig(c);
  return dir;
});

ipcMain.handle('desk:list', () => listBackups());

ipcMain.handle('desk:restore', (e, name, where) => {
  let text;
  if (where === 'Google Drive') {
    const dir = readConfig().driveDir;
    if (!dir) throw new Error('ไม่พบที่เก็บไฟล์สำรอง');
    text = Drive.read(dir, name);
  } else {
    const base = path.basename(String(name || ''));
    if (!BACKUP_RE.test(base)) throw new Error('ชื่อไฟล์สำรองไม่ถูกต้อง');
    text = fs.readFileSync(path.join(backupDir(), base), 'utf8');
  }
  const rchk = checkData(text);
  if (!rchk.ok) throw new Error('ไฟล์สำรองนี้ใช้ไม่ได้: ' + rchk.message);
  // ไม่เขียนสำเนา before-restore ที่นี่แล้ว: Bridge เรียก sync.prepare + desk:snapshot ก่อนนำเข้าเอง (ต้องสำเร็จก่อนจึงจะทับได้)
  return text;
});

/** บันทึกและออกจากโปรแกรม: หน้าจอ flush เสร็จแล้วเรียกมาที่นี่ */
ipcMain.handle('desk:quit', () => { setTimeout(() => { closing = true; if (win) win.destroy(); app.quit(); }, 50); return true; });

ipcMain.handle('desk:openFolder', () => shell.openPath(dataDir()));

/* ---------------- หน้าต่าง ---------------- */
let win = null, closing = false;
function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600, show: false, backgroundColor: '#f2f5fb',
    title: 'ระบบพัสดุโรงเรียน', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev, url) => { if (!url.startsWith('file://')) ev.preventDefault(); });

  // ปิดหน้าต่าง: ให้หน้าจอเขียนข้อมูลที่ค้างให้เสร็จก่อน (รอไม่เกิน 5 วินาที)
  win.on('close', (ev) => {
    if (closing) return;
    ev.preventDefault(); closing = true;
    const kill = setTimeout(() => { win && win.destroy(); }, 5000);
    ipcMain.once('desk:flushDone', () => { clearTimeout(kill); win && win.destroy(); });
    try { win.webContents.send('desk:flush'); } catch (e) { clearTimeout(kill); win.destroy(); }
  });
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}

/**
 * electron/drive-adapter.js — ตัวเชื่อมโฟลเดอร์ Google Drive บนเครื่อง (ใช้ Node fs อย่างเดียว ไม่เรียก Google API)
 * โครงสร้าง: <โฟลเดอร์ Drive>/SchoolProcurement_Backup/{current_data.json, manifest.json, _History/, _Branches/}
 * หลักการ: ไม่ลบอะไรเลย · ไม่ทับไฟล์หลักถ้าสำเนาประวัติไม่สำเร็จ · เขียนแล้วอ่านกลับตรวจ ·
 *          ถ้าในโฟลเดอร์มีข้อมูลของอีกเครื่องที่เครื่องนี้ยังไม่เคยตรวจ/รวม จะไม่ทับ แต่เก็บฉบับนี้แยกไว้ใน _Branches
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = 'SchoolProcurement_Backup';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const p2 = (n) => String(n).padStart(2, '0');
const stampOf = (d) => d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
const parse = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };

function atomic(file, text) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
/** ชื่อไฟล์ที่ไม่ซ้ำในโฟลเดอร์ (ไม่ทับของเดิมเด็ดขาด) */
function uniqueName(dir, base, ext) {
  let name = base + ext;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = base + '-' + i + ext;
  return name;
}
const paths = (driveDir) => {
  const root = path.join(driveDir, ROOT);
  return { root, hist: path.join(root, '_History'), br: path.join(root, '_Branches'), cur: path.join(root, 'current_data.json'), man: path.join(root, 'manifest.json') };
};

/**
 * @param o {driveDir, text, deviceId, seen:[backup_id ที่เครื่องนี้เคยเขียน/รวมแล้ว], checkData(text)->{ok,message}}
 * @return {mode:'current'|'branch', backup_id, historyFile, file}  หรือ throw Error (ไม่ได้แตะไฟล์หลัก)
 */
function backup(o) {
  if (!o.driveDir || !fs.existsSync(o.driveDir)) throw new Error('ไม่พบโฟลเดอร์ ' + (o.driveDir || '') + ' (ปิด Google Drive อยู่หรือไม่)');
  const j = parse(o.text);
  if (!j || !j.sheets) throw new Error('ข้อมูลที่จะสำรองไม่ถูกต้อง');
  const bid = (j.sync && j.sync.backup_id) || crypto.randomUUID();
  const P = paths(o.driveDir);
  [P.root, P.hist, P.br].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const stamp = stampOf(new Date());

  let existingBuf = null;
  if (fs.existsSync(P.cur)) existingBuf = fs.readFileSync(P.cur);   // อ่านไม่ได้ = throw ก่อนแตะอะไร
  let e = existingBuf ? parse(existingBuf.toString('utf8')) : null;
  let foreign = false;
  if (e) {
    if (!e.dataset_id) foreign = true;                                // ไม่รู้สายข้อมูล ไม่ทับ
    else {
      const eid = e.sync && e.sync.backup_id, edev = e.sync && e.sync.device_id;
      const mine = edev === o.deviceId || eid === bid || (eid && (o.seen || []).indexOf(eid) >= 0);
      if (e.dataset_id !== j.dataset_id || !mine) foreign = true;
    }
  }

  if (foreign) {
    const dir = path.join(P.br, String(j.dataset_id || 'x').slice(0, 8) + '-' + String(o.deviceId || 'x').slice(0, 8));
    fs.mkdirSync(dir, { recursive: true });
    const name = uniqueName(dir, 'backup-' + stamp + '-' + bid.slice(0, 8) + '-branch', '.json');
    const f = path.join(dir, name);
    atomic(f, o.text);
    if (sha(fs.readFileSync(f)) !== sha(Buffer.from(o.text, 'utf8'))) throw new Error('ตรวจไฟล์ที่เขียนใน _Branches ไม่ผ่าน');
    return { mode: 'branch', backup_id: bid, historyFile: '', file: path.relative(o.driveDir, f) };
  }

  let historyFile = '';
  if (existingBuf) {
    // เก็บฉบับเดิมไว้ _History ให้สำเร็จและตรวจตรงกันก่อน จึงเขียนทับ (ไฟล์เดิมอ่านไม่ได้/เสีย ก็เก็บไว้เช่นกัน)
    const eid = (e && e.sync && e.sync.backup_id) || (e ? 'unknown' : 'unreadable');
    historyFile = uniqueName(P.hist, 'history-' + stamp + '-' + String(eid).slice(0, 8), '.json');
    const hp = path.join(P.hist, historyFile);
    fs.copyFileSync(P.cur, hp, fs.constants.COPYFILE_EXCL);
    const hb = fs.readFileSync(hp);
    if (hb.length !== existingBuf.length || sha(hb) !== sha(existingBuf)) throw new Error('สำเนาประวัติไม่ตรงกับต้นฉบับ จึงไม่เขียนทับไฟล์หลัก');
  }
  atomic(P.cur, o.text);
  const back = fs.readFileSync(P.cur, 'utf8');
  const chk = back === o.text ? (o.checkData ? o.checkData(back) : { ok: true }) : { ok: false, message: 'ข้อมูลที่อ่านกลับไม่ตรงกับที่เขียน' };
  if (!chk.ok) {
    if (existingBuf) { try { atomic(P.cur, existingBuf.toString('utf8')); } catch (er) { /* ฉบับเดิมยังอยู่ใน _History */ } }
    throw new Error('ตรวจไฟล์หลังเขียนไม่ผ่าน (' + chk.message + ') ย้อนกลับเป็นฉบับเดิมแล้ว');
  }
  const man = {
    backup_id: bid, created_at: new Date().toISOString(), app_version: j.app_version || '', schema_version: j.schema_version || null,
    device_id: (j.sync && j.sync.device_id) || o.deviceId || '', dataset_id: j.dataset_id || '',
    records: (j.integrity && j.integrity.records) || {}, checksum: (j.integrity && j.integrity.hash) || '',
    parent_backup_id: (j.sync && j.sync.parent_backup_id) || '', history_file: historyFile, status: 'OK'
  };
  atomic(P.man, JSON.stringify(man, null, 2));
  return { mode: 'current', backup_id: bid, historyFile, file: path.relative(o.driveDir, P.cur) };
}

const LEGACY_RE = /^backup-\d{8}-\d{6}(?:-[a-f0-9]{8})?-(auto|manual|before-restore|before-merge|before-migration|before-reset|history|branch)\.json$/;
const HIST_RE = /^history-\d{8}-\d{6}-[A-Za-z0-9_-]+(?:-\d+)?\.json$/;
const BRANCH_RE = /^backup-\d{8}-\d{6}-[a-f0-9-]{1,8}-branch(?:-\d+)?\.json$/;

/** รายการไฟล์ในโฟลเดอร์ Drive: ฉบับล่าสุด + _History + _Branches + ไฟล์รุ่นเก่าที่วางในโฟลเดอร์ตรง ๆ */
function list(driveDir) {
  const rows = [];
  if (!driveDir) return rows;
  const P = paths(driveDir);
  const add = (file, label, kind) => { try { rows.push({ name: label, rel: path.relative(driveDir, file).split(path.sep).join('/'), where: 'Google Drive', kind, at: fs.statSync(file).mtime.toISOString() }); } catch (e) { /* ข้าม */ } };
  try { if (fs.existsSync(P.cur)) add(P.cur, 'ฉบับล่าสุดบน Drive (current_data.json)', 'current'); } catch (e) { /* ข้าม */ }
  try { fs.readdirSync(P.hist).filter((f) => HIST_RE.test(f)).forEach((f) => add(path.join(P.hist, f), '_History/' + f, 'history')); } catch (e) { /* ข้าม */ }
  try {
    fs.readdirSync(P.br).forEach((d) => {
      try { fs.readdirSync(path.join(P.br, d)).filter((f) => BRANCH_RE.test(f)).forEach((f) => add(path.join(P.br, d, f), '_Branches/' + d + '/' + f, 'branch')); } catch (e) { /* ข้าม */ }
    });
  } catch (e) { /* ข้าม */ }
  try { fs.readdirSync(driveDir).filter((f) => LEGACY_RE.test(f)).forEach((f) => add(path.join(driveDir, f), f, 'legacy')); } catch (e) { /* ข้าม */ }
  return rows;
}

/** อ่านไฟล์จากโฟลเดอร์ Drive ตาม rel (ตรวจรูปแบบเส้นทางเข้ม ห้ามออกนอกโฟลเดอร์) */
function read(driveDir, rel) {
  const parts = String(rel || '').split('/');
  const okPath =
    (parts.length === 2 && parts[0] === ROOT && parts[1] === 'current_data.json') ||
    (parts.length === 3 && parts[0] === ROOT && parts[1] === '_History' && HIST_RE.test(parts[2])) ||
    (parts.length === 4 && parts[0] === ROOT && parts[1] === '_Branches' && /^[A-Za-z0-9_-]{1,40}$/.test(parts[2]) && BRANCH_RE.test(parts[3])) ||
    (parts.length === 1 && LEGACY_RE.test(parts[0]));
  if (!okPath) throw new Error('ชื่อไฟล์สำรองไม่ถูกต้อง');
  return fs.readFileSync(path.join(driveDir, ...parts), 'utf8');
}

module.exports = { backup, list, read, ROOT };

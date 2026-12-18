/**
 * Util.gs  (server/Util.gs)
 * ฟังก์ชันช่วยเหลือทั่วไป — ไม่แตะ Spreadsheet โดยตรง
 * Phase 2: ฐานข้อมูล
 */

var APP_TIMEZONE = 'Asia/Bangkok';

/** เวลาปัจจุบันแบบ ISO พร้อมโซนเวลา เช่น 2026-12-11T09:30:00+07:00 */
function nowIso_() {
  return Utilities.formatDate(new Date(), APP_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

/** วันที่ปัจจุบัน yyyy-MM-dd (เวลาไทย) */
function todayIso_() {
  return Utilities.formatDate(new Date(), APP_TIMEZONE, 'yyyy-MM-dd');
}

/** เติมศูนย์ด้านหน้าให้ครบความกว้าง */
function padLeft_(value, width) {
  var s = String(value);
  var w = Number(width) || 0;
  while (s.length < w) s = '0' + s;
  return s;
}

/**
 * แปลงค่าวันที่ (Date หรือสตริง yyyy-MM-dd) เป็น {y, m, d} (ค.ศ.)
 * คืน null ถ้าอ่านไม่ได้
 */
function parseDateParts_(input) {
  if (input === null || input === undefined || input === '') return null;
  var s;
  if (Object.prototype.toString.call(input) === '[object Date]') {
    s = Utilities.formatDate(input, APP_TIMEZONE, 'yyyy-MM-dd');
  } else {
    s = String(input).substring(0, 10);
  }
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y: y, m: mo, d: d };
}

/**
 * ปีงบประมาณ (พ.ศ.) ของวันที่ที่กำหนด
 * ปีงบประมาณเริ่ม 1 ต.ค. ของปีปฏิทินก่อนหน้า: 1 ต.ค. 2569 (ค.ศ. 2026) = ปีงบ 2570
 */
function fiscalYearBe_(dateInput) {
  var p = parseDateParts_(dateInput);
  if (!p) throw new Error('วันที่ไม่ถูกต้อง: ' + dateInput);
  return p.m >= 10 ? p.y + 543 + 1 : p.y + 543;
}

/** ปีปฏิทิน (พ.ศ.) */
function calendarYearBe_(dateInput) {
  var p = parseDateParts_(dateInput);
  if (!p) throw new Error('วันที่ไม่ถูกต้อง: ' + dateInput);
  return p.y + 543;
}

/** แปลงค่าที่อ่านจากชีตเป็น boolean */
function toBool_(v) {
  if (v === true || v === false) return v;
  var s = String(v).toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'ใช่';
}

/** ค่าว่างหรือไม่ (null / undefined / สตริงว่าง) */
function isBlank_(v) {
  return v === null || v === undefined || v === '';
}

/**
 * ผู้กระทำการปัจจุบัน (ตั้งโดย Api.gs หลังตรวจ Session)
 * เว็บแอปรันในนามเจ้าของสคริปต์ ดังนั้น Session.getActiveUser() ไม่ใช่ผู้ใช้จริง — ต้องใช้ค่านี้บันทึก Audit
 */
var ACTOR_EMAIL_ = null;

function setActor_(email) { ACTOR_EMAIL_ = email ? String(email).toLowerCase() : null; }

/** อีเมลผู้กระทำการ: ผู้ใช้ที่ล็อกอินในเว็บ ถ้าไม่มีใช้ผู้รันสคริปต์ (ติดตั้งจากตัวแก้ไข) ไม่ได้ก็ 'system' */
function currentUserEmail_() {
  if (ACTOR_EMAIL_) return ACTOR_EMAIL_;
  try {
    var e = Session.getActiveUser().getEmail();
    if (e) return e;
  } catch (err) { /* ไม่มีสิทธิ์อ่าน */ }
  try {
    var e2 = Session.getEffectiveUser().getEmail();
    if (e2) return e2;
  } catch (err2) { /* ข้าม */ }
  return 'system';
}

/**
 * ตรวจว่าผู้เรียกคือเจ้าของสคริปต์ (รันจากตัวแก้ไข/เมนูสเปรดชีต) — ใช้กับฟังก์ชันติดตั้งที่เป็น global
 * เหตุผล: ฟังก์ชัน global เรียกได้จากหน้าเว็บผ่าน google.script.run ผู้ใช้ทั่วไปจึงต้องถูกกัน
 */
function assertOwner_() {
  var active = '', owner = '';
  try { active = Session.getActiveUser().getEmail(); } catch (e) { /* ว่าง */ }
  try { owner = Session.getEffectiveUser().getEmail(); } catch (e2) { /* ว่าง */ }
  if (!active || !owner || String(active).toLowerCase() !== String(owner).toLowerCase()) {
    throw new Error('ฟังก์ชันนี้สำหรับเจ้าของระบบเท่านั้น');
  }
}

/** SHA-256 เป็นสตริงฐานสิบหก */
function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

/** โทเคนสุ่ม 64 ตัวอักษรฐานสิบหก (จาก UUID v4 สองชุด) */
function randomToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

/** สุ่มอักขระ n ตัวจากชุดที่กำหนด (ใช้ไบต์จาก UUID โดยข้ามไบต์ที่ถูกกำหนดค่าบางส่วน และทิ้งค่าที่ทำให้เอนเอียง) */
function randomChars_(alphabet, n) {
  var out = '';
  var lim = 256 - (256 % alphabet.length);
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    for (var i = 0; i + 1 < hex.length && out.length < n; i += 2) {
      if (i === 12 || i === 16) continue; // ไบต์ที่มีบิตเวอร์ชัน/ตัวแปรของ UUID
      var b = parseInt(hex.substr(i, 2), 16);
      if (b < lim) out += alphabet.charAt(b % alphabet.length);
    }
  }
  return out;
}

/** รหัสตัวเลขสุ่ม n หลัก (ใช้ UUID เป็นแหล่งสุ่ม และทิ้งไบต์ที่ทำให้เอนเอียง) */
function randomDigits_(n) {
  var out = '';
  while (out.length < n) {
    var hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    for (var i = 0; i + 1 < hex.length && out.length < n; i += 2) {
      var b = parseInt(hex.substr(i, 2), 16);
      if (b < 250) out += String(b % 10);
    }
  }
  return out;
}

/** จำนวนเงินแบบมีคอมมาและทศนิยม 2 ตำแหน่ง เช่น 1,234.50 */
function fmtMoney_(n) {
  var parts = (Math.round(Number(n) * 100) / 100).toFixed(2).split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

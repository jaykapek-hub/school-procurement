/**
 * Thai.gs  (server/Thai.gs)
 * ฟังก์ชันภาษาไทยสำหรับเอกสาร: จำนวนเงินเป็นตัวอักษร, วันที่ไทย (พ.ศ.), เลขไทย, รูปแบบตัวเลข
 * Phase 5: เอกสาร
 */

var TH_DIGIT_WORDS_ = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
var TH_PLACE_WORDS_ = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
var TH_MONTHS_LONG_ = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
var TH_MONTHS_SHORT_ = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** อ่านเลขจำนวนเต็มไม่ติดลบเป็นคำไทย (รองรับหลักล้านซ้อน เช่น หนึ่งล้านล้าน) */
function thaiIntWords_(n) {
  n = Math.floor(n);
  if (n === 0) return 'ศูนย์';
  var groups = [];
  while (n > 0) { groups.push(n % 1000000); n = Math.floor(n / 1000000); }
  var out = '';
  for (var gi = groups.length - 1; gi >= 0; gi--) {
    var isTop = gi === groups.length - 1;
    if (groups[gi] > 0) out += thaiGroupWords_(groups[gi], !isTop);
    if (gi > 0) out += 'ล้าน';
  }
  return out;
}

/** อ่านเลข 1..999999 หนึ่งกลุ่ม; hasHigher = มีกลุ่มล้านที่สูงกว่า (หลักหน่วยเป็น 1 อ่านว่า "เอ็ด") */
function thaiGroupWords_(g, hasHigher) {
  var digits = String(g).split('').map(Number);
  var len = digits.length;
  var s = '';
  for (var i = 0; i < len; i++) {
    var d = digits[i];
    var place = len - 1 - i;
    if (d === 0) continue;
    if (place === 1) s += d === 1 ? 'สิบ' : (d === 2 ? 'ยี่สิบ' : TH_DIGIT_WORDS_[d] + 'สิบ');
    else if (place === 0) s += (d === 1 && (len > 1 || hasHigher)) ? 'เอ็ด' : TH_DIGIT_WORDS_[d];
    else s += TH_DIGIT_WORDS_[d] + TH_PLACE_WORDS_[place];
  }
  return s;
}

/**
 * จำนวนเงินเป็นตัวอักษรไทย เช่น 1250.5 → "หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์", 100 → "หนึ่งร้อยบาทถ้วน"
 * ปัดเศษเป็นสตางค์; ค่าว่าง/ไม่ใช่ตัวเลข → ''
 */
function bahtText_(amount) {
  if (amount === null || amount === undefined || amount === '') return '';
  var num = Number(amount);
  if (!isFinite(num)) return '';
  var neg = num < 0;
  var satangTotal = Math.round(Math.abs(num) * 100);
  var baht = Math.floor(satangTotal / 100);
  var satang = satangTotal % 100;
  var s = (neg ? 'ลบ' : '') + thaiIntWords_(baht) + 'บาท';
  if (satang === 0) return s + 'ถ้วน';
  if (baht === 0) return (neg ? 'ลบ' : '') + thaiIntWords_(satang) + 'สตางค์';   // น้อยกว่า 1 บาท อ่านเฉพาะสตางค์
  return s + thaiIntWords_(satang) + 'สตางค์';
}

/** แยกวันที่ ISO (yyyy-MM-dd) เป็นส่วนประกอบ; ไม่ถูกต้อง → null */
function thaiDateParts_(iso) {
  var p = parseDateParts_(iso);
  if (!p || !isRealDate_(iso)) return null;
  return { y: p.y, m: p.m, d: p.d, be: p.y + 543 };
}

/** วันที่ไทย: 'long' = 13 ธันวาคม 2569, 'short' = 13 ธ.ค. 2569, 'num' = 13/12/2569 ; ว่าง → '' */
function thaiDate_(iso, style) {
  if (isBlank_(iso)) return '';
  var p = thaiDateParts_(iso);
  if (!p) return '';
  if (style === 'num') return padLeft_(p.d, 2) + '/' + padLeft_(p.m, 2) + '/' + p.be;
  if (style === 'short') return p.d + ' ' + TH_MONTHS_SHORT_[p.m - 1] + ' ' + p.be;
  return p.d + ' ' + TH_MONTHS_LONG_[p.m - 1] + ' ' + p.be;
}

/** แปลงเลขอารบิกในข้อความเป็นเลขไทย */
function toThaiDigits_(text) {
  return String(text).replace(/[0-9]/g, function (c) { return '๐๑๒๓๔๕๖๗๘๙'.charAt(Number(c)); });
}

/** ตัวเลขมีจุลภาคและทศนิยมสองตำแหน่ง เช่น 1234.5 → 1,234.50 ; ว่าง → '' */
function thaiMoney_(n) {
  if (n === null || n === undefined || n === '' || !isFinite(Number(n))) return '';
  var neg = Number(n) < 0;
  var t = Math.round(Math.abs(Number(n)) * 100);
  var whole = String(Math.floor(t / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  var frac = padLeft_(t % 100, 2);
  return (neg ? '-' : '') + whole + '.' + frac;
}

/** จำนวนทั่วไป (ปริมาณ) ตัดศูนย์ท้ายทศนิยม มีจุลภาค */
function thaiNumber_(n) {
  if (n === null || n === undefined || n === '' || !isFinite(Number(n))) return '';
  var v = Math.round(Number(n) * 10000) / 10000;
  var parts = String(v).split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

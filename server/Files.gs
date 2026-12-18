/**
 * Files.gs — ไฟล์ของระบบใน Google Drive: โลโก้โรงเรียน และสำเนาสำรองข้อมูล
 * ไฟล์ทั้งหมดอยู่ใน Drive ของเจ้าของสคริปต์ ผู้ใช้อื่นเห็นโลโก้ผ่านระบบเท่านั้น (ไม่เปิดลิงก์สาธารณะ)
 */

var LOGO_MAX_BYTES_ = 60 * 1024;          // ต้องไม่เกิน ~75 KB หลังเข้ารหัส base64 เพื่อเก็บในแคชได้ (จำกัด 100 KB)
var LOGO_MIME_ = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
var BACKUP_COOLDOWN_SEC_ = 60;
var BACKUP_LIST_LIMIT_ = 30;

// ---------- โฟลเดอร์ ----------

function driveRootFolder_() {
  var ss = getDbSpreadsheet_();
  var id = metaGet_(ss, 'drive_folder_id');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* สร้างใหม่ด้านล่าง */ }
  }
  var folder = DriveApp.createFolder('ระบบพัสดุโรงเรียน (ไฟล์ของระบบ)');
  metaSet_(ss, 'drive_folder_id', folder.getId());
  return folder;
}

function driveSubFolder_(name) {
  var root = driveRootFolder_();
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

// ---------- โลโก้โรงเรียน ----------

/** ตรวจ data URL ของภาพ คืน {mime, ext, bytes} หรือโยน VALIDATION */
function parseLogoDataUrl_(dataUrl) {
  var m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+\/]+={0,2})$/.exec(String(dataUrl || ''));
  if (!m) throw appError_('VALIDATION', 'รองรับเฉพาะไฟล์ภาพ PNG, JPG หรือ WebP');
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length < 100) throw appError_('VALIDATION', 'ไฟล์ภาพไม่ถูกต้อง');
  if (bytes.length > LOGO_MAX_BYTES_) throw appError_('VALIDATION', 'ไฟล์ภาพใหญ่เกินไป (ไม่เกิน ' + Math.round(LOGO_MAX_BYTES_ / 1024) + ' KB หลังย่อภาพ)');
  var b = function (i) { return bytes[i] & 255; };
  var okMagic = {
    'image/png': b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47,
    'image/jpeg': b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF,
    'image/webp': b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50
  }[m[1]];
  if (!okMagic) throw appError_('VALIDATION', 'เนื้อไฟล์ไม่ตรงกับชนิดภาพที่ระบุ');
  return { mime: m[1], ext: LOGO_MIME_[m[1]], bytes: bytes, base64: m[2] };
}

function logoCacheKey_(fileId) { return 'logo:' + fileId; }

/** โลโก้ปัจจุบันเป็น data URL หรือ null (ไม่โยนข้อผิดพลาด เพื่อไม่ให้หน้าเว็บทั้งหน้าล่มเพราะโลโก้) */
function logoDataUrl_() {
  var school = dbGet_('Schools', DEFAULT_SCHOOL_ID);
  var id = school && school.logo_file_id;
  if (isBlank_(id)) return null;
  var cache = CacheService.getScriptCache();
  var hit = cache.get(logoCacheKey_(id));
  if (hit) return hit;
  try {
    var blob = DriveApp.getFileById(String(id)).getBlob();
    var mime = blob.getContentType();
    if (!LOGO_MIME_[mime]) return null;
    var url = 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
    try { cache.put(logoCacheKey_(id), url, 21600); } catch (e) { /* แคชเต็ม/ใหญ่เกิน ข้ามได้ */ }
    return url;
  } catch (e) {
    console.error('logo read failed', e);
    return null;
  }
}

function schoolBrand_() {
  var s = dbGet_('Schools', DEFAULT_SCHOOL_ID);
  return s ? { name_th: s.name_th, name_short: s.name_short || '', logo: logoDataUrl_() } : null;
}

function logoSet_(ctx, p) {
  requireCan_(ctx, 'settings', 'edit');
  var img = parseLogoDataUrl_(p && p.dataUrl);
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  var file = driveSubFolder_('โลโก้').createFile(Utilities.newBlob(img.bytes, img.mime, 'logo-' + stamp + '.' + img.ext));
  var oldId = null;
  try {
    dbRun_(function () {
      var school = dbGet_('Schools', DEFAULT_SCHOOL_ID);
      if (!school) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลโรงเรียน');
      oldId = school.logo_file_id;
      dbUpdate_('Schools', DEFAULT_SCHOOL_ID, { logo_file_id: file.getId() }, { note: 'เปลี่ยนโลโก้โรงเรียน' });
    });
  } catch (e) {
    try { file.setTrashed(true); } catch (e2) { /* ไม่เป็นไร */ }
    throw e;
  }
  dropOldLogo_(oldId);
  return schoolBrand_();
}

function logoDelete_(ctx) {
  requireCan_(ctx, 'settings', 'edit');
  var oldId = null;
  dbRun_(function () {
    var school = dbGet_('Schools', DEFAULT_SCHOOL_ID);
    oldId = school && school.logo_file_id;
    if (isBlank_(oldId)) throw appError_('RULE', 'ยังไม่มีโลโก้');
    dbUpdate_('Schools', DEFAULT_SCHOOL_ID, { logo_file_id: '' }, { note: 'ลบโลโก้โรงเรียน' });
  });
  dropOldLogo_(oldId);
  return schoolBrand_();
}

function dropOldLogo_(oldId) {
  if (isBlank_(oldId)) return;
  try { CacheService.getScriptCache().remove(logoCacheKey_(oldId)); } catch (e) { /* ข้าม */ }
  try { DriveApp.getFileById(String(oldId)).setTrashed(true); } catch (e) { /* ไฟล์ถูกลบไปแล้ว */ }
}

// ---------- สำรองข้อมูล ----------

function backupCreate_(ctx) {
  requireCan_(ctx, 'settings', 'edit');
  var cache = CacheService.getScriptCache();
  if (cache.get('backup:cooldown')) throw appError_('RATE_LIMIT', 'เพิ่งสำรองข้อมูลไป กรุณารอ 1 นาทีแล้วลองใหม่');
  cache.put('backup:cooldown', '1', BACKUP_COOLDOWN_SEC_);
  var ss = getDbSpreadsheet_();
  var folder = driveSubFolder_('สำรองข้อมูล');
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss');
  var file = DriveApp.getFileById(ss.getId()).makeCopy('สำรอง ' + stamp + ' - ' + ss.getName(), folder);
  var at = nowIso_();
  dbRun_(function () {
    metaSet_(ss, 'last_backup_at', at);
    queueAudit_('BACKUP', 'Meta', file.getId(), null, { name: file.getName() }, 'สร้างสำเนาสำรองข้อมูล');
  });
  return { file_id: file.getId(), name: file.getName(), url: file.getUrl(), created_at: at };
}

function backupList_(ctx) {
  requireCan_(ctx, 'settings', 'edit');
  var ss = getDbSpreadsheet_();
  var folder = driveSubFolder_('สำรองข้อมูล');
  var items = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var created = f.getDateCreated();
    items.push({
      file_id: f.getId(), name: f.getName(), url: f.getUrl(), _ts: created.getTime(),
      created_at: Utilities.formatDate(created, 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ssXXX")
    });
  }
  items.sort(function (a, b) { return b._ts - a._ts; });
  items.forEach(function (i) { delete i._ts; });
  return {
    items: items.slice(0, BACKUP_LIST_LIMIT_),
    total: items.length,
    last_backup_at: metaGet_(ss, 'last_backup_at') || null,
    folder_url: folder.getUrl()
  };
}

/**
 * DbLite.gs  (server/DbLite.gs)
 * ตัวช่วยอ่าน/เขียนชีตขั้นพื้นฐานสำหรับ Phase 2 (ติดตั้ง, ออกเลขที่, Audit)
 * Phase 3 จะเพิ่ม Db.gs (Repository เต็มรูปแบบ: ตรวจ FK/Unique/สิทธิ์) — ไฟล์นี้ยังคงใช้เป็นฐานต่อไป
 *
 * กติกา: อ่าน/เขียนโดย "ชื่อคอลัมน์ในแถวหัวตาราง" เสมอ
 */

/** คืนสเปรดชีตฐานข้อมูล (จำ id ไว้ใน Script Properties; ถ้ายังไม่มีสร้างใหม่) */
function getDbSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('DB_SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);

  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    props.setProperty('DB_SPREADSHEET_ID', active.getId());
    return active;
  }
  var created = SpreadsheetApp.create('ฐานข้อมูลระบบจัดซื้อจัดจ้างโรงเรียน');
  props.setProperty('DB_SPREADSHEET_ID', created.getId());
  return created;
}

/** แถวหัวตาราง (ชื่อคอลัมน์) ของชีต — ว่างถ้าชีตยังไม่มีข้อมูล */
function readHeaders_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) return [];
  var vals = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  return vals.map(function (v) { return String(v).trim(); });
}

/**
 * อ่านทุกแถวของชีตเป็นออบเจ็กต์ (ข้ามแถวว่างทั้งแถว) แต่ละแถวมี _row = เลขแถวจริงในชีต
 * @return {{headers: string[], rows: Object[]}}
 */
function readRows_(sheet) {
  var headers = readHeaders_(sheet);
  var lastRow = sheet.getLastRow();
  var rows = [];
  if (headers.length && lastRow >= 2) {
    var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    values.forEach(function (arr, i) {
      if (isPlaceholderRow_(arr)) return;
      var o = { _row: i + 2 };
      headers.forEach(function (h, j) { o[h] = arr[j]; });
      rows.push(o);
    });
  }
  return { headers: headers, rows: rows };
}

/**
 * แถวว่างหรือไม่ — ช่องกาเครื่องหมาย (checkbox) ที่ Google Sheets เติมเป็น FALSE ให้ทั้งคอลัมน์
 * ไม่นับเป็นข้อมูล มิฉะนั้น getLastRow() จะชี้ไปท้ายชีต และระบบจะเห็นแถวผีนับพันแถว
 */
function isPlaceholderRow_(arr) {
  return arr.every(function (v) { return v === '' || v === null || v === undefined || v === false || v === 'FALSE'; });
}

/** เลขแถวสุดท้ายที่มีข้อมูลจริง (1 = มีแต่หัวตาราง) */
function lastDataRow_(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return 1;
  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (!isPlaceholderRow_(values[i])) return i + 2;
  }
  return 1;
}

/** แปลงออบเจ็กต์เป็นอาร์เรย์ตามลำดับหัวตาราง (คอลัมน์ที่ไม่มีค่า = ว่าง) */
function objectToRow_(headers, obj) {
  return headers.map(function (h) {
    var v = obj[h];
    return (v === undefined || v === null) ? '' : v;
  });
}

/** เพิ่มแถวท้ายตาราง */
var DATA_VERSION_MEMO_ = null;
/* เลขเวอร์ชันข้อมูล: เพิ่มทุกครั้งที่มีการเขียน ใช้ทำให้แคชฝั่งเซิร์ฟเวอร์และหน้าเว็บรู้ว่าข้อมูลเปลี่ยน */
function dataVersion_() {
  if (DATA_VERSION_MEMO_ !== null) return DATA_VERSION_MEMO_;
  var v = null;
  try { v = CacheService.getScriptCache().get('DATA_VERSION'); } catch (e) { v = null; }
  if (v === null || v === undefined) {
    v = PropertiesService.getScriptProperties().getProperty('DATA_VERSION');
    if (v === null || v === undefined) v = '1';
    try { CacheService.getScriptCache().put('DATA_VERSION', String(v), 21600); } catch (e2) { /* ไม่เป็นไร */ }
  }
  DATA_VERSION_MEMO_ = String(v);
  return DATA_VERSION_MEMO_;
}

/** เพิ่มเลขเวอร์ชันข้อมูล (เรียกตอนมีการเขียน และเมื่อแก้ชีตตรง ๆ ด้วยสคริปต์) */
function bumpDataVersion_() {
  var props = PropertiesService.getScriptProperties();
  var cur = parseInt(props.getProperty('DATA_VERSION') || '1', 10);
  var next = String((isNaN(cur) ? 1 : cur) + 1);
  props.setProperty('DATA_VERSION', next);
  try { CacheService.getScriptCache().put('DATA_VERSION', next, 21600); } catch (e) { /* ไม่เป็นไร */ }
  DATA_VERSION_MEMO_ = next;
  DATA_DIRTY_ = false;
  return next;
}

var DATA_DIRTY_ = false;   // มีการเขียนชีตผ่านตัวช่วยระดับล่างโดยยังไม่ได้เพิ่มเลขเวอร์ชันข้อมูล

function appendRowObject_(sheet, headers, obj) {
  if (sheet.getName() !== 'AuditLog') DATA_DIRTY_ = true;
  var r = lastDataRow_(sheet) + 1;
  if (r > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), r - sheet.getMaxRows());
  sheet.getRange(r, 1, 1, headers.length).setValues([objectToRow_(headers, obj)]);
  return r;
}

/** แก้บางช่องของแถวที่ระบุ (เฉพาะคอลัมน์ที่ส่งมา) */
function updateRowFields_(sheet, headers, rowNumber, fields) {
  DATA_DIRTY_ = true;
  Object.keys(fields).forEach(function (name) {
    var idx = headers.indexOf(name);
    if (idx < 0) throw new Error('ไม่พบคอลัมน์ ' + name);
    var v = fields[name];
    sheet.getRange(rowNumber, idx + 1, 1, 1).setValues([[v === undefined || v === null ? '' : v]]);
  });
}

/** ค้นหาแถวจากค่าคอลัมน์เดียว คืนออบเจ็กต์แถว (มี _row) หรือ null (ข้ามแถวที่ is_deleted) */
function findRowBy_(sheet, column, value) {
  var data = readRows_(sheet);
  for (var i = 0; i < data.rows.length; i++) {
    var r = data.rows[i];
    if (String(r[column]) === String(value) && !toBool_(r.is_deleted)) return { row: r, headers: data.headers };
  }
  return null;
}

// ---------- Meta (คีย์-ค่า ภายในระบบ) ----------

function metaGet_(ss, key) {
  var sheet = ss.getSheetByName('Meta');
  if (!sheet) return null;
  var f = findRowBy_(sheet, 'key', key);
  return f ? f.row.value : null;
}

function metaSet_(ss, key, value) {
  var sheet = ss.getSheetByName('Meta');
  if (!sheet) throw new Error('ไม่พบชีต Meta — รัน setupDatabase() ก่อน');
  var f = findRowBy_(sheet, 'key', key);
  var now = nowIso_();
  if (f) {
    updateRowFields_(sheet, f.headers, f.row._row, { value: String(value), updated_at: now });
  } else {
    appendRowObject_(sheet, readHeaders_(sheet), { key: key, value: String(value), updated_at: now });
  }
}

// ---------- Audit ----------

/**
 * บันทึก Audit Log (เพิ่มอย่างเดียว)
 * ห้ามเรียกขณะถือ Script Lock เพราะภายในจะขอ Lock เพื่อออกรหัส
 */
function appendAudit_(ss, action, tableName, recordId, oldObj, newObj, note) {
  var sheet = ss.getSheetByName('AuditLog');
  if (!sheet) return;
  var headers = readHeaders_(sheet);
  var logId = nextRecordId_('AuditLog', null, ss);
  appendRowObject_(sheet, headers, {
    log_id: logId,
    at: nowIso_(),
    user_id: currentUserEmail_(),
    action: action,
    table_name: tableName || '',
    record_id: recordId || '',
    old_json: oldObj ? JSON.stringify(oldObj) : '',
    new_json: newObj ? JSON.stringify(newObj) : '',
    note: note || '',
    school_id: DEFAULT_SCHOOL_ID
  });
  return logId;
}

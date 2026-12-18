/**
 * SyncMeta.gs  (server/SyncMeta.gs)
 * ตัวระบุรายระเบียนและดัชนีฉบับแก้ไข สำหรับสำรอง/กู้คืน/รวมข้อมูลระหว่างเครื่อง (Schema v7, Phase 1.1 ขั้น 1)
 *
 * หลักการ:
 *  - record_id เป็น UUID ถาวร ไม่เปลี่ยนเมื่อแก้ไข; revision_id เปลี่ยนทุกครั้งที่แก้ และชี้ฉบับก่อนหน้าด้วย base_revision_id
 *  - ห้ามใช้เวลา (updated_at) ตัดสินว่าฉบับไหนใหม่กว่า — ใช้สาย revision ใน RevisionIndex
 *  - ระเบียนเดิม (ก่อน v7) ได้ record_id/revision_id แบบ "คำนวณแน่นอน" จาก dataset_id + ตาราง + คีย์เดิม
 *    ทำให้เครื่องสองเครื่องที่อัปเกรดไฟล์เดียวกัน (dataset_id เดียวกัน) ได้ค่าเหมือนกัน
 *  - ดัชนีและตัวนับการแก้ไขทำงานเฉพาะโหมดออฟไลน์ (LOCAL_MODE_); โหมด Google Sheets เดิมเพียงใส่คอลัมน์ให้ ไม่เพิ่มภาระการเขียน
 */

var DEVICE_ID_ = '';                 // ตั้งโดยโปรแกรมตอนเริ่ม (เก็บในค่าของเครื่อง ไม่อยู่ในไฟล์ข้อมูลที่ย้ายได้)
var SYNC_COUNT_SUPPRESS_ = false;    // true ระหว่างงานของระบบ (ติดตั้ง/อัปเกรด) เพื่อไม่นับเป็นการแก้ไขของผู้ใช้
var SYNC_NO_INDEX_TABLES_ = ['UserPrefs'];   // ค่าส่วนตัวรายเครื่อง ไม่เข้าดัชนีและไม่นับการแก้ไข
var SYNC_HASH_SKIP_ = { record_id: 1, revision_id: 1, base_revision_id: 1, device_id: 1, rec_schema_version: 1, deleted_at: 1, updated_at: 1, updated_by: 1, school_id: 1, _row: 1 };

function syncOn_() { return typeof LOCAL_MODE_ !== 'undefined' && LOCAL_MODE_ === true; }
function currentDeviceId_() { return DEVICE_ID_ || (syncOn_() ? 'local' : 'gas'); }
function newUuid_() { return Utilities.getUuid(); }
function syncHasMeta_(def) { return def.commonMode !== 'none' && !def.noRecMeta; }

/** UUID รูปแบบ v5 จากแฮชฐานสิบหก (ผลเหมือนเดิมทุกครั้งสำหรับอินพุตเดียวกัน) */
function uuidFromHex_(hex) {
  var h = String(hex).substring(0, 32).split('');
  h[12] = '5';
  h[16] = '89ab'.charAt(parseInt(h[16], 16) & 3);
  return h.slice(0, 8).join('') + '-' + h.slice(8, 12).join('') + '-' + h.slice(12, 16).join('') + '-' + h.slice(16, 20).join('') + '-' + h.slice(20, 32).join('');
}

// ---------- dataset_id และตัวนับ ----------

function datasetId_() { return PropertiesService.getScriptProperties().getProperty('DATASET_ID') || ''; }

/** ชุดข้อมูลนี้มี dataset_id เสมอ (สร้างครั้งแรกตอนเริ่ม และไม่เปลี่ยนอีก) */
function ensureDatasetId_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('DATASET_ID');
  if (!id) { id = newUuid_(); p.setProperty('DATASET_ID', id); }
  return id;
}

function propInt_(key) {
  var n = parseInt(PropertiesService.getScriptProperties().getProperty(key) || '0', 10);
  return isNaN(n) ? 0 : n;
}

function bumpEditCounter_() {
  PropertiesService.getScriptProperties().setProperty('EDIT_COUNTER', String(propInt_('EDIT_COUNTER') + 1));
}

/** สถานะการซิงก์ของข้อมูลชุดนี้ (ใช้แสดงสถานะและตัดสินกรณีกู้คืนในขั้นถัดไป) */
function syncInfo_() {
  var p = PropertiesService.getScriptProperties();
  var counter = propInt_('EDIT_COUNTER'), base = propInt_('SYNC_BASE_EDIT');
  return {
    dataset_id: datasetId_(), device_id: currentDeviceId_(), schema_version: SCHEMA_VERSION,
    edit_counter: counter, base_edit: base, changes_since_base: Math.max(0, counter - base),
    base_backup_id: p.getProperty('SYNC_BASE_BACKUP_ID') || '',
    is_pristine: counter === 0
  };
}

/** บันทึกว่า ณ ตอนนี้ข้อมูลตรงกับฉบับสำรอง/กู้คืนหนึ่ง (เรียกหลังปลายทางยืนยันแล้วเท่านั้น) */
function syncMarkBase_(backupId) {
  var p = PropertiesService.getScriptProperties();
  p.setProperty('SYNC_BASE_EDIT', String(propInt_('EDIT_COUNTER')));
  p.setProperty('SYNC_BASE_BACKUP_ID', String(backupId || ''));
}

// ---------- แฮชเนื้อหาและรหัสแน่นอน ----------

function recNorm_(c, v) {
  if (v === null || v === undefined || v === '') return '';
  if (c.type === 'bool') return toBool_(v) ? '1' : '0';
  if (Object.prototype.toString.call(v) === '[object Date]') return v.toISOString();
  return String(v);
}

/** แฮชเนื้อหาของระเบียน (ไม่รวมเมตาดาต้าและเวลาแก้ไข) ใช้ตรวจว่าเนื้อหาเปลี่ยนจริงหรือไม่ */
function recContentHash_(def, row) {
  var parts = [];
  getFullColumns_(def).forEach(function (c) {
    if (SYNC_HASH_SKIP_[c.name]) return;
    parts.push(c.name + '=' + recNorm_(c, row[c.name]));
  });
  return sha256Hex_(parts.join('\u0001'));
}

function recIdFor_(def, row, ds) {
  return uuidFromHex_(sha256Hex_((ds || ensureDatasetId_()) + '|' + def.name + '|' + pkOf_(def, row)));
}

// ---------- ประทับตอนเขียน (เรียกจาก Db.gs) ----------

/** true ระหว่างใส่ข้อมูลตั้งต้นตอนเปิดโปรแกรม: ไม่ประทับ UUID สุ่ม ให้ syncMigrate_ ประทับค่าที่แน่นอน (เปิดไฟล์เดียวกันสองเครื่องได้รหัสตรงกัน) */
var SYNC_BOOT_SEED_ = false;

function recMetaOnInsert_(def, row) {
  if (!syncHasMeta_(def) || SYNC_BOOT_SEED_) return;
  row.record_id = newUuid_();
  row.revision_id = newUuid_();
  row.base_revision_id = '';
  row.device_id = currentDeviceId_();
  row.rec_schema_version = SCHEMA_VERSION;
  row.deleted_at = '';
}

function recMetaOnUpdate_(def, row, existing) {
  if (!syncHasMeta_(def)) return;
  row.record_id = existing.record_id || recIdFor_(def, existing);
  row.base_revision_id = existing.revision_id || '';
  row.revision_id = newUuid_();
  row.device_id = currentDeviceId_();
  row.rec_schema_version = SCHEMA_VERSION;
  if (toBool_(row.is_deleted)) row.deleted_at = (toBool_(existing.is_deleted) && existing.deleted_at) ? existing.deleted_at : nowIso_();
  else row.deleted_at = '';
}

// ---------- ดัชนีฉบับแก้ไข ----------

function revIndexSheet_() { return getDbSpreadsheet_().getSheetByName('RevisionIndex'); }

/** เพิ่มหลายแถวพร้อมกัน (เขียนครั้งเดียว) */
function revIndexAppend_(entries) {
  if (!entries.length) return;
  var sheet = revIndexSheet_();
  if (!sheet) return;
  var headers = readHeaders_(sheet);
  var start = Math.max(1, sheet.getLastRow()) + 1;
  var need = start + entries.length - 1;
  if (need > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
  sheet.getRange(start, 1, entries.length, headers.length).setValues(entries.map(function (e) { return objectToRow_(headers, e); }));
  DATA_DIRTY_ = true;
}

/** บันทึกฉบับแก้ไขใหม่ของระเบียนลงดัชนี และนับการแก้ไข (เฉพาะโหมดออฟไลน์) */
function revIndexNote_(def, row, reason) {
  if (!syncOn_() || !syncHasMeta_(def) || SYNC_NO_INDEX_TABLES_.indexOf(def.name) >= 0) return;
  revIndexAppend_([{
    revision_id: row.revision_id, record_id: row.record_id, table_name: def.name, base_revision_id: row.base_revision_id || '',
    device_id: row.device_id || '', changed_at: nowIso_(), content_hash: recContentHash_(def, row), reason: reason
  }]);
  if (!SYNC_COUNT_SUPPRESS_) bumpEditCounter_();
}

function revIndexMap_() {
  var sheet = revIndexSheet_();
  var map = {};
  if (!sheet) return map;
  readRows_(sheet).rows.forEach(function (r) { map[String(r.revision_id)] = { hash: String(r.content_hash || ''), record_id: r.record_id }; });
  return map;
}

// ---------- ย้ายข้อมูลเดิม + ตรวจการแก้ไขที่ไม่ผ่านชั้นข้อมูล ----------

/**
 * ทำให้ทุกระเบียนมี record_id/revision_id และตรงกับดัชนี (ทำซ้ำได้ ผลเหมือนเดิม)
 *  - ระเบียนไม่มีรหัส → ให้รหัสแบบคำนวณแน่นอน (ย้ายข้อมูลเดิม/ข้อมูลตั้งต้น)
 *  - มีรหัสแต่ไม่อยู่ในดัชนี → ลงดัชนีตามที่เป็น
 *  - เนื้อหาไม่ตรงกับดัชนี (แก้ผ่านทางอื่นที่ไม่ใช่ Db.gs เช่นตัวนับเลขที่เอกสาร) → ออกฉบับใหม่ต่อจากฉบับเดิม
 */
function syncMigrate_() {
  var ss = getDbSpreadsheet_();
  var ds = ensureDatasetId_();
  var idx = revIndexMap_();
  var entries = [];
  var report = { stamped: 0, reconciled: 0, indexed: 0, tables: {} };
  TABLES.forEach(function (def) {
    if (!syncHasMeta_(def)) return;
    var sheet = ss.getSheetByName(def.name);
    if (!sheet) return;
    var pack = readRows_(sheet);
    if (pack.headers.indexOf('record_id') < 0 || pack.headers.indexOf('revision_id') < 0) return;
    var touched = 0;
    pack.rows.forEach(function (r) {
      var hash = recContentHash_(def, r), fields = null, entry = null;
      if (isBlank_(r.record_id) || isBlank_(r.revision_id)) {
        var rid = isBlank_(r.record_id) ? recIdFor_(def, r, ds) : r.record_id;
        var rev = uuidFromHex_(sha256Hex_('rev0|' + rid + '|' + hash));
        var delAt = toBool_(r.is_deleted) ? (r.updated_at || r.created_at || '') : '';
        fields = { record_id: rid, revision_id: rev, base_revision_id: '', device_id: 'migrate', rec_schema_version: SCHEMA_VERSION, deleted_at: delAt };
        entry = { revision_id: rev, record_id: rid, table_name: def.name, base_revision_id: '', device_id: 'migrate', changed_at: r.updated_at || r.created_at || '', content_hash: hash, reason: 'migrate' };
        report.stamped++;
      } else {
        var known = idx[String(r.revision_id)];
        if (!known) {
          entry = { revision_id: r.revision_id, record_id: r.record_id, table_name: def.name, base_revision_id: r.base_revision_id || '', device_id: r.device_id || '', changed_at: r.updated_at || '', content_hash: hash, reason: 'index' };
          report.indexed++;
        } else if (known.hash !== hash) {
          var nr = newUuid_();
          fields = { revision_id: nr, base_revision_id: r.revision_id, device_id: currentDeviceId_(), rec_schema_version: SCHEMA_VERSION };
          entry = { revision_id: nr, record_id: r.record_id, table_name: def.name, base_revision_id: r.revision_id, device_id: currentDeviceId_(), changed_at: nowIso_(), content_hash: hash, reason: 'reconcile' };
          report.reconciled++;
        }
      }
      if (fields) { updateRowFields_(sheet, pack.headers, r._row, fields); touched++; }
      if (entry) { entries.push(entry); idx[String(entry.revision_id)] = { hash: entry.content_hash, record_id: entry.record_id }; }
    });
    if (touched) { dbInvalidate_(def.name); report.tables[def.name] = touched; }
  });
  revIndexAppend_(entries);
  return report;
}

/** ตรวจความสมบูรณ์ของ metadata: รหัสไม่ซ้ำ ไม่ว่าง ดัชนีครบ — คืนรายการปัญหา (ว่าง = ผ่าน) */
function syncVerify_() {
  var problems = [];
  var idx = revIndexMap_();
  var seenRec = {}, seenRev = {};
  TABLES.forEach(function (def) {
    if (!syncHasMeta_(def)) return;
    var sheet = getDbSpreadsheet_().getSheetByName(def.name);
    if (!sheet) return;
    readRows_(sheet).rows.forEach(function (r) {
      var key = def.name + ':' + pkOf_(def, r);
      if (isBlank_(r.record_id) || isBlank_(r.revision_id)) { problems.push(key + ' ไม่มี record_id/revision_id'); return; }
      if (seenRec[r.record_id]) problems.push(key + ' record_id ซ้ำกับ ' + seenRec[r.record_id]); else seenRec[r.record_id] = key;
      if (seenRev[r.revision_id]) problems.push(key + ' revision_id ซ้ำกับ ' + seenRev[r.revision_id]); else seenRev[r.revision_id] = key;
      if (SYNC_NO_INDEX_TABLES_.indexOf(def.name) < 0 && !idx[String(r.revision_id)]) problems.push(key + ' ไม่อยู่ในดัชนีฉบับแก้ไข');
    });
  });
  return problems;
}

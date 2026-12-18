/**
 * Db.gs  (server/Db.gs)
 * ชั้นอ่าน/เขียนข้อมูล (Repository) — ทุกการเขียนข้อมูลของระบบต้องผ่านไฟล์นี้
 * Phase 3: ระบบพื้นฐาน    ต่อยอดจาก DbLite.gs (Phase 2)
 *
 * สิ่งที่ชั้นนี้ตรวจให้ทุกครั้งก่อนบันทึก (อ่านกติกาจาก Schema.gs ไม่ฝังไว้ที่อื่น)
 *  - ฟิลด์จำเป็น / ชนิดข้อมูล / ค่า enum / รูปแบบอีเมล-วันที่ / ตัวเลขและทศนิยม
 *  - Primary Key ไม่ซ้ำ, Unique ตามที่ Schema กำหนด, Foreign Key ต้องมีอยู่จริงและยังไม่ถูกลบ
 *  - ลบ = ซ่อน (is_deleted) และห้ามลบถ้ายังมีข้อมูลอื่นอ้างอิงอยู่
 *  - ตารางแบบ "เพิ่มอย่างเดียว" (commonMode = 'append') ห้ามแก้/ลบ
 *  - ป้องกันการแก้ทับกัน (ส่ง expectedUpdatedAt) และออกรหัสระเบียนอัตโนมัติโดยไม่ซ้ำกับของเดิม
 *  - บันทึก Audit Log ทุกครั้ง (ปิดบังฟิลด์อ่อนไหว เช่น เลขบัญชี)
 *
 * หมายเหตุ Google Sheets ไม่มี Transaction: งานที่เขียนหลายแถวต้องตรวจข้อมูลให้ครบก่อนเริ่มเขียน
 */

// ---------- ข้อผิดพลาดที่แสดงให้ผู้ใช้เห็นได้ ----------

/**
 * สร้างข้อผิดพลาดที่ตั้งใจ (ข้อความปลอดภัยพอจะแสดงในหน้าเว็บ)
 * code: VALIDATION | NOT_FOUND | CONFLICT | FORBIDDEN | AUTH | BUSY | RULE | RATE_LIMIT
 */
function appError_(code, message, details) {
  var e = new Error(message);
  e.name = 'AppError';
  e.code = code;
  e.details = details || null;
  return e;
}

var DB_MAX_TEXT = 500;
var DB_MAX_LONGTEXT = 5000;

// ---------- แคชต่อหนึ่งการเรียก ----------

var DB_CACHE_ = {};
var DB_TX_ = null;

function dbInvalidate_(table) {
  if (table) delete DB_CACHE_[table]; else DB_CACHE_ = {};
}

function dbSheet_(table) {
  var sheet = getDbSpreadsheet_().getSheetByName(table);
  if (!sheet) throw appError_('NOT_FOUND', 'ไม่พบตาราง ' + table + ' — รัน setupDatabase() ก่อน');
  return sheet;
}

function dbDef_(table) {
  var def = getTableDef_(table);
  if (!def) throw appError_('NOT_FOUND', 'ไม่รู้จักตาราง ' + table);
  return def;
}

/** แปลงค่าที่อ่านจากชีตให้เป็นชนิดตาม Schema */
function normalizeCell_(col, v) {
  if (v === undefined || v === null) return '';
  switch (col.type) {
    case 'bool': return v === '' ? false : toBool_(v);
    case 'int': case 'number': case 'money': {
      if (v === '') return null;
      var n = Number(v);
      return isNaN(n) ? null : n;
    }
    case 'date':
      if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, APP_TIMEZONE, 'yyyy-MM-dd');
      return String(v);
    case 'datetime':
      if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, APP_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
      return String(v);
    default:
      if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, APP_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
      return typeof v === 'number' ? String(v) : v;
  }
}

/** โหลดทุกแถวของตาราง (พร้อม _row) ใช้แคชในการเรียกเดียวกัน */
/* ---------- แคชข้ามการเรียก (CacheService) ผูกกับ "เลขเวอร์ชันข้อมูล" ----------
 * ทุกการเขียน (dbRun_) จะเพิ่มเลขเวอร์ชัน คีย์แคชเก่าจึงใช้ไม่ได้ทันที ไม่มีทางได้ข้อมูลเก่าหลังมีการแก้
 * ไม่ใช้แคชนี้ระหว่างเขียน (DB_TX_) และข้ามตารางที่โตเร็ว (AuditLog) */
var XCACHE_SKIP_ = { AuditLog: true };
var XCACHE_CHUNK_ = 90000;
var XCACHE_MAX_CHUNKS_ = 10;

function xcacheGet_(table) {
  if (DB_TX_ || XCACHE_SKIP_[table]) return null;
  try {
    var cache = CacheService.getScriptCache();
    var base = 'T:' + dataVersion_() + ':' + table;
    var n = cache.get(base + ':n');
    if (!n) return null;
    var parts = [];
    for (var i = 0; i < Number(n); i++) {
      var part = cache.get(base + ':' + i);
      if (part === null || part === undefined) return null;
      parts.push(part);
    }
    return JSON.parse(parts.join(''));
  } catch (e) { return null; }
}

function xcachePut_(table, pack) {
  if (DB_TX_ || XCACHE_SKIP_[table]) return;
  try {
    var json = JSON.stringify(pack);
    var n = Math.ceil(json.length / XCACHE_CHUNK_);
    if (n > XCACHE_MAX_CHUNKS_) return;
    var cache = CacheService.getScriptCache();
    var base = 'T:' + dataVersion_() + ':' + table;
    var kv = {};
    for (var i = 0; i < n; i++) kv[base + ':' + i] = json.substring(i * XCACHE_CHUNK_, (i + 1) * XCACHE_CHUNK_);
    kv[base + ':n'] = String(n);
    cache.putAll(kv, 300);
  } catch (e) { /* แคชใช้ไม่ได้ก็อ่านจากชีตตามปกติ */ }
}

function dbLoad_(table) {
  if (DB_CACHE_[table]) return DB_CACHE_[table];
  var hit = xcacheGet_(table);
  if (hit) { DB_CACHE_[table] = hit; return hit; }
  var def = dbDef_(table);
  var raw = readRows_(dbSheet_(table));
  var colByName = {};
  getFullColumns_(def).forEach(function (c) { colByName[c.name] = c; });
  var rows = raw.rows.map(function (r) {
    var o = { _row: r._row };
    raw.headers.forEach(function (h) {
      o[h] = colByName[h] ? normalizeCell_(colByName[h], r[h]) : r[h];
    });
    return o;
  });
  var pack = { headers: raw.headers, rows: rows };
  DB_CACHE_[table] = pack;
  xcachePut_(table, pack);
  return pack;
}

function pkOf_(def, row) {
  return def.pk.map(function (k) { return String(row[k]); }).join('||');
}

/** แปลงอาร์กิวเมนต์ pk ให้เป็นออบเจ็กต์ {col: value} */
function pkObject_(def, pk) {
  if (pk !== null && typeof pk === 'object') return pk;
  if (def.pk.length !== 1) throw appError_('VALIDATION', 'ตาราง ' + def.name + ' ใช้คีย์หลายคอลัมน์ ต้องส่งเป็นออบเจ็กต์');
  var o = {}; o[def.pk[0]] = pk; return o;
}

function isDeletedRow_(row) { return toBool_(row.is_deleted); }

function isAppendOnly_(def) { return def.commonMode === 'append' || def.commonMode === 'none'; }

// ---------- อ่านข้อมูล ----------

/**
 * รายการแถวของตาราง
 * opts: { includeDeleted, where: function(row)->bool }
 */
function dbList_(table, opts) {
  opts = opts || {};
  var rows = dbLoad_(table).rows.filter(function (r) {
    if (!opts.includeDeleted && isDeletedRow_(r)) return false;
    return opts.where ? opts.where(r) : true;
  });
  return rows.map(function (r) { return JSON.parse(JSON.stringify(r)); });
}

/** ค้นหาด้วย pk (ข้ามแถวที่ลบ เว้นแต่ includeDeleted) คืนสำเนา หรือ null */
function dbGet_(table, pk, opts) {
  opts = opts || {};
  var def = dbDef_(table);
  var key = pkObject_(def, pk);
  var want = def.pk.map(function (k) { return String(key[k]); }).join('||');
  var rows = dbLoad_(table).rows;
  for (var i = 0; i < rows.length; i++) {
    if (pkOf_(def, rows[i]) === want && (opts.includeDeleted || !isDeletedRow_(rows[i]))) {
      return JSON.parse(JSON.stringify(rows[i]));
    }
  }
  return null;
}

/** เอา _row ออก ใช้ก่อนส่งให้ผู้เรียกภายนอก */
function dbPublic_(row) {
  if (!row) return row;
  var o = {};
  // ตัวระบุรายระเบียนซ่อนจากหน้าจอ แต่ AuditLog/RevisionIndex มีคอลัมน์ record_id ของตัวเอง (ไม่มี rec_schema_version) ต้องคงไว้
  var hasMeta = Object.prototype.hasOwnProperty.call(row, 'rec_schema_version');
  Object.keys(row).forEach(function (k) {
    if (k === '_row' || PRIVATE_FIELDS_.indexOf(k) >= 0) return;
    if (hasMeta && REC_META_NAMES_.indexOf(k) >= 0) return;
    o[k] = row[k];
  });
  return o;
}

/** ฟิลด์ที่ห้ามส่งออกนอกเซิร์ฟเวอร์เด็ดขาด */
var PRIVATE_FIELDS_ = ['password_hash'];

// ---------- ตรวจและแปลงค่า ----------

function isRealDate_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * แปลงค่าตามชนิดคอลัมน์ คืน {ok, value, error}
 * ค่าว่างต้องจัดการก่อนเรียก (ไม่เรียกฟังก์ชันนี้กับค่าว่าง)
 */
function coerceValue_(col, v) {
  var s;
  switch (col.type) {
    case 'id':
      s = String(v).trim();
      if (!/^[A-Za-z0-9_.\-]{1,60}$/.test(s)) return { ok: false, error: 'รหัสใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข _ - . (ไม่เกิน 60 ตัว)' };
      return { ok: true, value: s };
    case 'text': case 'longtext': {
      if (typeof v === 'object') return { ok: false, error: 'ต้องเป็นข้อความ' };
      s = String(v).replace(/\r\n/g, '\n').trim();
      var max = col.maxLen || (col.type === 'text' ? DB_MAX_TEXT : DB_MAX_LONGTEXT);
      if (s.length > max) return { ok: false, error: 'ยาวเกิน ' + max + ' ตัวอักษร' };
      if (s.charAt(0) === '=') return { ok: false, error: 'ห้ามขึ้นต้นด้วยเครื่องหมาย =' };
      if (col.listOf) {
        var parts = s.split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; });
        for (var i = 0; i < parts.length; i++) {
          if (col.listOf.indexOf(parts[i]) < 0) return { ok: false, error: 'ค่า "' + parts[i] + '" ไม่อยู่ในรายการที่ใช้ได้' };
        }
        var uniq = parts.filter(function (x, idx) { return parts.indexOf(x) === idx; });
        return { ok: true, value: uniq.join(',') };
      }
      return { ok: true, value: s };
    }
    case 'int': {
      var n = typeof v === 'number' ? v : Number(String(v).trim().replace(/,/g, ''));
      if (!isFinite(n) || Math.floor(n) !== n) return { ok: false, error: 'ต้องเป็นจำนวนเต็ม' };
      return { ok: true, value: n };
    }
    case 'number': {
      var n2 = typeof v === 'number' ? v : Number(String(v).trim().replace(/,/g, ''));
      if (!isFinite(n2)) return { ok: false, error: 'ต้องเป็นตัวเลข' };
      return { ok: true, value: n2 };
    }
    case 'money': {
      var m = typeof v === 'number' ? v : Number(String(v).trim().replace(/,/g, ''));
      if (!isFinite(m)) return { ok: false, error: 'ต้องเป็นจำนวนเงิน' };
      m = Math.round(m * 100) / 100;
      if (Math.abs(m) >= 1e12) return { ok: false, error: 'จำนวนเงินมากเกินไป' };
      if (m < 0 && !col.allowNegative) return { ok: false, error: 'ห้ามติดลบ' };
      return { ok: true, value: m };
    }
    case 'bool': {
      if (v === true || v === false) return { ok: true, value: v };
      var b = String(v).toLowerCase();
      if (b === 'true' || b === '1' || b === 'yes') return { ok: true, value: true };
      if (b === 'false' || b === '0' || b === 'no') return { ok: true, value: false };
      return { ok: false, error: 'ต้องเป็นใช่/ไม่ใช่' };
    }
    case 'date':
      s = String(v).trim().substring(0, 10);
      if (!isRealDate_(s)) return { ok: false, error: 'วันที่ไม่ถูกต้อง (รูปแบบ ปปปป-ดด-วว ค.ศ.)' };
      return { ok: true, value: s };
    case 'datetime':
      s = String(v).trim();
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) || !isRealDate_(s.substring(0, 10))) return { ok: false, error: 'วันเวลาไม่ถูกต้อง' };
      return { ok: true, value: s };
    case 'enum':
      s = String(v).trim();
      if (col.values.indexOf(s) < 0) return { ok: false, error: 'ต้องเป็นหนึ่งใน: ' + col.values.join(', ') };
      return { ok: true, value: s };
    case 'email':
      s = String(v).trim().toLowerCase();
      if (s.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s)) return { ok: false, error: 'อีเมลไม่ถูกต้อง' };
      return { ok: true, value: s };
    case 'json':
      if (typeof v === 'object') return { ok: true, value: JSON.stringify(v) };
      try { JSON.parse(String(v)); return { ok: true, value: String(v) }; } catch (e) { return { ok: false, error: 'JSON ไม่ถูกต้อง' }; }
    default:
      return { ok: false, error: 'ชนิดข้อมูลไม่รู้จัก ' + col.type };
  }
}

/** ฟิลด์ที่ระบบจัดการเอง ผู้เรียกแก้ตรง ๆ ไม่ได้ */
var SYSTEM_COLUMNS_ = ['school_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'is_deleted',
  'record_id', 'revision_id', 'base_revision_id', 'device_id', 'rec_schema_version', 'deleted_at'];   // 6 ตัวท้าย = ตัวระบุรายระเบียน (ดู SyncMeta.gs)

function uniqueNorm_(v) { return String(v === null || v === undefined ? '' : v).trim().toLowerCase(); }

/**
 * ตรวจแถวทั้งแถวกับ Schema (required / ชนิด / FK / Unique / PK)
 * @param row แถวที่แปลงชนิดแล้ว
 * @param selfKey คีย์ของแถวเอง (ตอนแก้ไข) เพื่อไม่ให้ชนกับตัวเอง
 * @param skipFkCols คอลัมน์ที่ไม่ต้องตรวจ FK (ไม่เปลี่ยนค่า)
 */
function validateRowAgainstDb_(def, row, selfKey, skipFkCols) {
  var errors = {};
  var cols = getFullColumns_(def);
  skipFkCols = skipFkCols || {};

  cols.forEach(function (c) {
    var v = row[c.name];
    if (isBlank_(v) && c.type !== 'bool') {
      if (c.required && SYSTEM_COLUMNS_.indexOf(c.name) < 0) errors[c.name] = 'จำเป็นต้องกรอก';
      return;
    }
    if (c.fk && !isBlank_(v) && !skipFkCols[c.name]) {
      var parts = c.fk.split('.');
      var parent = dbLoad_(parts[0]).rows.filter(function (p) {
        return String(p[parts[1]]) === String(v) && !isDeletedRow_(p);
      });
      if (!parent.length) errors[c.name] = 'ไม่พบข้อมูลที่อ้างอิง (' + v + ') ใน ' + (getTableDef_(parts[0]) || {}).label;
    }
  });

  var rows = dbLoad_(def.name).rows;
  var exists = rows.filter(function (r) { return pkOf_(def, r) === pkOf_(def, row) && pkOf_(def, r) !== selfKey; });
  if (exists.length) {
    errors[def.pk[0]] = 'มีรหัสนี้อยู่แล้ว' + (isDeletedRow_(exists[0]) ? ' (ถูกลบไว้ — ให้กู้คืนแทนการสร้างใหม่)' : '');
  }

  (def.unique || []).forEach(function (u) {
    if (u.every(function (k) { return isBlank_(row[k]); })) return;
    var dup = rows.filter(function (r) {
      return !isDeletedRow_(r) && pkOf_(def, r) !== selfKey && pkOf_(def, r) !== pkOf_(def, row) &&
        u.every(function (k) { return uniqueNorm_(r[k]) === uniqueNorm_(row[k]); });
    });
    if (dup.length) {
      var labels = u.map(function (k) {
        var cc = cols.filter(function (x) { return x.name === k; })[0];
        return cc ? cc.label : k;
      }).join(' + ');
      if (!errors[u[0]]) errors[u[0]] = 'ซ้ำกับข้อมูลที่มีอยู่แล้ว (' + labels + ')';
    }
  });
  return errors;
}

function throwValidation_(def, errors) {
  var cols = getFullColumns_(def);
  var names = Object.keys(errors);
  if (!names.length) return;
  var msg = names.slice(0, 3).map(function (n) {
    var c = cols.filter(function (x) { return x.name === n; })[0];
    return (c ? c.label : n) + ': ' + errors[n];
  }).join(' | ');
  if (names.length > 3) msg += ' (และอีก ' + (names.length - 3) + ' รายการ)';
  throw appError_('VALIDATION', msg, { fields: errors });
}

// ---------- Lock + Audit ----------

/**
 * รันงานเขียนข้อมูลภายใต้ Script Lock (ซ้อนกันได้: ชั้นในใช้ Lock ของชั้นนอก)
 * Audit ที่เกิดระหว่างทางจะถูกบันทึกหลังปล่อย Lock เสมอ (แม้เกิดข้อผิดพลาดกลางทาง)
 */
function dbRun_(fn) {
  if (DB_TX_) return fn();
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    throw appError_('BUSY', 'ระบบกำลังบันทึกข้อมูลของผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง');
  }
  dbInvalidate_();
  DB_TX_ = { audits: [] };
  var tx = DB_TX_;
  try {
    return fn();
  } finally {
    DB_TX_ = null;
    dbInvalidate_();
    try { bumpDataVersion_(); } catch (bumpErr) { console.error('bump version failed', bumpErr); }
    DATA_DIRTY_ = false;
    lock.releaseLock();
    var ss = getDbSpreadsheet_();
    tx.audits.forEach(function (a) {
      try { appendAudit_(ss, a.action, a.table, a.id, a.oldObj, a.newObj, a.note); } catch (err) { console.error('audit failed', err); }
    });
  }
}

function queueAudit_(action, table, id, oldObj, newObj, note) {
  var a = { action: action, table: table, id: id, oldObj: oldObj, newObj: newObj, note: note };
  if (DB_TX_) DB_TX_.audits.push(a);
  else appendAudit_(getDbSpreadsheet_(), action, table, id, oldObj, newObj, note);
}

/** ปิดบังฟิลด์อ่อนไหวก่อนลง Audit */
function maskForAudit_(def, row) {
  if (!row) return row;
  var o = {};
  var sens = {};
  var secret = {};
  getFullColumns_(def).forEach(function (c) { if (c.sensitive) sens[c.name] = true; if (c.secret) secret[c.name] = true; });
  Object.keys(row).forEach(function (k) {
    if (k === '_row') return;
    var v = row[k];
    if (secret[k] && !isBlank_(v)) {
      o[k] = '***';
    } else if (sens[k] && !isBlank_(v)) {
      var t = String(v);
      o[k] = '***' + (t.length > 4 ? t.slice(-4) : '');
    } else {
      o[k] = v;
    }
  });
  return o;
}

// ---------- เขียนข้อมูล ----------

/**
 * เพิ่มแถวใหม่
 * @param input ค่าฟิลด์ (ฟิลด์ระบบถูกเมินและเติมให้เอง)
 * @param opts { yearBe: ปี พ.ศ. สำหรับรหัสรายปี, note: หมายเหตุ Audit, skipUniqueIdRetry }
 * @return แถวที่บันทึก (ไม่มี _row)
 */
function dbInsert_(table, input, opts) {
  opts = opts || {};
  var def = dbDef_(table);
  var cols = getFullColumns_(def);
  return dbRun_(function () {
    var row = {};
    var errors = {};
    cols.forEach(function (c) {
      if (SYSTEM_COLUMNS_.indexOf(c.name) >= 0) return;
      var v = input ? input[c.name] : undefined;
      if (isBlank_(v)) {
        row[c.name] = c.defaultValue !== undefined ? c.defaultValue : (c.type === 'bool' ? false : '');
        return;
      }
      var r = coerceValue_(c, v);
      if (r.ok) row[c.name] = r.value; else errors[c.name] = r.error;
    });
    if (input) {
      Object.keys(input).forEach(function (k) {
        if (SYSTEM_COLUMNS_.indexOf(k) >= 0 || k === '_row') return;
        if (!cols.some(function (c) { return c.name === k; })) errors[k] = 'ไม่มีฟิลด์นี้ในตาราง';
      });
    }

    if (def.idPerYear && def.pk.length === 1 && isBlank_(row[def.pk[0]]) && isBlank_(opts.yearBe)) {
      throw appError_('VALIDATION', 'ต้องระบุปี พ.ศ. เพื่อออกรหัสของ ' + def.label);
    }
    // รหัสอัตโนมัติ (ข้ามรหัสที่มีอยู่แล้ว เช่นข้อมูลตั้งต้นที่ใส่ไว้ก่อน)
    var autoId = false;
    if (def.pk.length === 1 && isBlank_(row[def.pk[0]]) && def.idPrefix) {
      autoId = true;
      var existing = {};
      dbLoad_(table).rows.forEach(function (r) { existing[String(r[def.pk[0]])] = true; });
      var ss = getDbSpreadsheet_();
      var candidate, guard = 0;
      do {
        candidate = nextRecordIdNoLock_(ss, table, opts.yearBe);
        guard++;
      } while (existing[candidate] && guard < 1000);
      row[def.pk[0]] = candidate;
      delete errors[def.pk[0]];
    }
    def.pk.forEach(function (k) {
      if (isBlank_(row[k]) && !errors[k]) errors[k] = 'จำเป็นต้องกรอก';
    });
    if (Object.keys(errors).length) throwValidation_(def, errors);

    Object.assign(errors, validateRowAgainstDb_(def, row, null, null));
    // required ของคอลัมน์ธรรมดา
    cols.forEach(function (c) {
      if (c.required && SYSTEM_COLUMNS_.indexOf(c.name) < 0 && isBlank_(row[c.name]) && c.type !== 'bool') {
        errors[c.name] = 'จำเป็นต้องกรอก';
      }
    });
    throwValidation_(def, errors);

    var now = nowIso_();
    var actor = currentUserEmail_();
    row.school_id = DEFAULT_SCHOOL_ID;
    row.created_at = now;
    row.created_by = actor;
    if (def.commonMode === 'full') {
      row.updated_at = now;
      row.updated_by = actor;
      row.is_deleted = false;
    }
    recMetaOnInsert_(def, row);
    var pack = dbLoad_(table);
    var sheet = dbSheet_(table);
    var r = appendRowObject_(sheet, pack.headers, row);
    dbInvalidate_(table);
    row._row = r;
    if (!SYNC_BOOT_SEED_) {
      revIndexNote_(def, row, 'create');
      queueAudit_('CREATE', table, pkOf_(def, row), null, maskForAudit_(def, row), opts.note || (autoId ? 'ออกรหัสอัตโนมัติ' : ''));
    }
    return dbPublic_(row);
  });
}

/**
 * แก้ไขบางฟิลด์
 * @param changes {ฟิลด์: ค่าใหม่}
 * @param opts { expectedUpdatedAt: ถ้าส่งมาและไม่ตรงกับในชีต = มีคนแก้ไปก่อน, note, action: ชนิด Audit (ค่าเริ่มต้น UPDATE) }
 */
function dbUpdate_(table, pk, changes, opts) {
  opts = opts || {};
  var def = dbDef_(table);
  if (isAppendOnly_(def)) throw appError_('FORBIDDEN', 'ตาราง ' + def.label + ' เพิ่มอย่างเดียว ห้ามแก้ไข (ให้เพิ่มรายการกลับรายการแทน)');
  var cols = getFullColumns_(def);
  return dbRun_(function () {
    var existing = dbGet_(table, pk);
    if (!existing) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการแก้ไข (อาจถูกลบแล้ว)');
    if (opts.expectedUpdatedAt && String(existing.updated_at) !== String(opts.expectedUpdatedAt)) {
      throw appError_('CONFLICT', 'ข้อมูลนี้ถูกแก้ไขโดยผู้อื่นแล้ว กรุณาโหลดใหม่ก่อนแก้ไข');
    }
    var merged = JSON.parse(JSON.stringify(existing));
    var errors = {};
    var changedCols = {};
    Object.keys(changes || {}).forEach(function (k) {
      if (k === '_row') return;
      var c = cols.filter(function (x) { return x.name === k; })[0];
      if (!c) { errors[k] = 'ไม่มีฟิลด์นี้ในตาราง'; return; }
      if (def.pk.indexOf(k) >= 0) {
        if (String(changes[k]) !== String(existing[k])) errors[k] = 'ห้ามเปลี่ยนรหัสหลัก';
        return;
      }
      if (SYSTEM_COLUMNS_.indexOf(k) >= 0) { errors[k] = 'ฟิลด์ระบบ แก้ไขโดยตรงไม่ได้'; return; }
      var v = changes[k];
      var newVal;
      if (isBlank_(v)) {
        newVal = c.type === 'bool' ? false : '';
        if (c.type === 'int' || c.type === 'number' || c.type === 'money') newVal = '';
      } else {
        var r = coerceValue_(c, v);
        if (!r.ok) { errors[k] = r.error; return; }
        newVal = r.value;
      }
      if (String(newVal) !== String(existing[k]) || (typeof newVal !== typeof existing[k] && !(newVal === '' && existing[k] === null))) {
        if (!(newVal === '' && (existing[k] === null || existing[k] === ''))) {
          merged[k] = newVal;
          changedCols[k] = true;
        }
      }
    });
    if (Object.keys(errors).length) throwValidation_(def, errors);
    if (!Object.keys(changedCols).length) return dbPublic_(existing);

    var skipFk = {};
    cols.forEach(function (c) { if (!changedCols[c.name]) skipFk[c.name] = true; });
    var selfKey = pkOf_(def, existing);
    errors = validateRowAgainstDb_(def, merged, selfKey, skipFk);
    cols.forEach(function (c) {
      if (c.required && SYSTEM_COLUMNS_.indexOf(c.name) < 0 && c.type !== 'bool' && isBlank_(merged[c.name])) {
        errors[c.name] = 'จำเป็นต้องกรอก';
      }
    });
    throwValidation_(def, errors);

    merged.updated_at = nowIso_();
    merged.updated_by = currentUserEmail_();
    recMetaOnUpdate_(def, merged, existing);
    var pack = dbLoad_(table);
    var sheet = dbSheet_(table);
    sheet.getRange(existing._row, 1, 1, pack.headers.length).setValues([objectToRow_(pack.headers, merged)]);
    dbInvalidate_(table);
    revIndexNote_(def, merged, 'update');

    var oldPart = {}, newPart = {};
    Object.keys(changedCols).forEach(function (k) { oldPart[k] = existing[k]; newPart[k] = merged[k]; });
    queueAudit_(opts.action || 'UPDATE', table, selfKey, maskForAudit_(def, oldPart), maskForAudit_(def, newPart), opts.note || '');
    return dbPublic_(merged);
  });
}

/** รายการที่ยังอ้างอิงแถวนี้อยู่ (ใช้ตรวจก่อนลบ) คืน [{table,label,count}] */
function dbReferences_(table, row) {
  var out = [];
  TABLES.forEach(function (t) {
    getFullColumns_(t).forEach(function (c) {
      if (!c.fk) return;
      var parts = c.fk.split('.');
      if (parts[0] !== table) return;
      var val = row[parts[1]];
      if (isBlank_(val)) return;
      var n = dbLoad_(t.name).rows.filter(function (r) {
        if (t.name === table && pkOf_(t, r) === pkOf_(t, row)) return false;
        return String(r[c.name]) === String(val) && !isDeletedRow_(r);
      }).length;
      if (n > 0) out.push({ table: t.name, label: t.label, column: c.name, count: n });
    });
  });
  return out;
}

/** ลบแบบซ่อน (ห้ามถ้ายังมีข้อมูลอ้างอิง) */
function dbSoftDelete_(table, pk, opts) {
  opts = opts || {};
  var def = dbDef_(table);
  if (isAppendOnly_(def)) throw appError_('FORBIDDEN', 'ตาราง ' + def.label + ' เพิ่มอย่างเดียว ห้ามลบ');
  return dbRun_(function () {
    var existing = dbGet_(table, pk);
    if (!existing) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการลบ (อาจถูกลบแล้ว)');
    if (opts.expectedUpdatedAt && String(existing.updated_at) !== String(opts.expectedUpdatedAt)) {
      throw appError_('CONFLICT', 'ข้อมูลนี้ถูกแก้ไขโดยผู้อื่นแล้ว กรุณาโหลดใหม่ก่อนลบ');
    }
    var refs = dbReferences_(table, existing);
    if (refs.length) {
      var txt = refs.map(function (r) { return r.label + ' ' + r.count + ' รายการ'; }).join(', ');
      throw appError_('RULE', 'ลบไม่ได้ เพราะยังมีข้อมูลอ้างอิงอยู่: ' + txt, { references: refs });
    }
    var upd = JSON.parse(JSON.stringify(existing));
    upd.is_deleted = true;
    upd.updated_at = nowIso_();
    upd.updated_by = currentUserEmail_();
    recMetaOnUpdate_(def, upd, existing);
    var pack = dbLoad_(table);
    dbSheet_(table).getRange(existing._row, 1, 1, pack.headers.length).setValues([objectToRow_(pack.headers, upd)]);
    dbInvalidate_(table);
    revIndexNote_(def, upd, 'delete');
    queueAudit_('DELETE', table, pkOf_(def, existing), maskForAudit_(def, existing), null, opts.note || '');
    return dbPublic_(upd);
  });
}

/** กู้คืนแถวที่ถูกซ่อน (ตรวจ Unique และต้นทาง FK อีกครั้ง) */
function dbRestore_(table, pk, opts) {
  opts = opts || {};
  var def = dbDef_(table);
  if (isAppendOnly_(def)) throw appError_('FORBIDDEN', 'ตารางนี้ไม่มีการลบ จึงกู้คืนไม่ได้');
  return dbRun_(function () {
    var existing = dbGet_(table, pk, { includeDeleted: true });
    if (!existing) throw appError_('NOT_FOUND', 'ไม่พบข้อมูล');
    if (!isDeletedRow_(existing)) throw appError_('RULE', 'ข้อมูลนี้ยังไม่ได้ถูกลบ');
    var errors = validateRowAgainstDb_(def, existing, pkOf_(def, existing), null);
    throwValidation_(def, errors);
    var upd = JSON.parse(JSON.stringify(existing));
    upd.is_deleted = false;
    upd.updated_at = nowIso_();
    upd.updated_by = currentUserEmail_();
    recMetaOnUpdate_(def, upd, existing);
    var pack = dbLoad_(table);
    dbSheet_(table).getRange(existing._row, 1, 1, pack.headers.length).setValues([objectToRow_(pack.headers, upd)]);
    dbInvalidate_(table);
    revIndexNote_(def, upd, 'restore');
    queueAudit_('RESTORE', table, pkOf_(def, existing), null, maskForAudit_(def, upd), opts.note || '');
    return dbPublic_(upd);
  });
}

/**
 * บันทึกค่าตั้งต้นของผู้ใช้ (UserPrefs) แบบ upsert — ไม่ลง Audit เพราะเป็นค่าส่วนตัวที่เปลี่ยนบ่อย
 */
function dbUpsertPref_(userId, key, value) {
  return dbRun_(function () {
    var cur = dbList_('UserPrefs', { includeDeleted: true, where: function (r) { return r.user_id === userId && r.pref_key === key; } })[0];
    var def = dbDef_('UserPrefs');
    var pack = dbLoad_('UserPrefs');
    var now = nowIso_();
    var str = isBlank_(value) ? '' : String(value);
    if (str.length > DB_MAX_TEXT || str.charAt(0) === '=') throw appError_('VALIDATION', 'ค่าที่เลือกไม่ถูกต้อง');
    if (cur) {
      var prevPref = JSON.parse(JSON.stringify(cur));
      cur.pref_value = str; cur.is_deleted = false; cur.updated_at = now; cur.updated_by = userId;
      recMetaOnUpdate_(def, cur, prevPref);
      dbSheet_('UserPrefs').getRange(cur._row, 1, 1, pack.headers.length).setValues([objectToRow_(pack.headers, cur)]);
    } else {
      var row = { user_id: userId, pref_key: key, pref_value: str, school_id: DEFAULT_SCHOOL_ID,
        created_at: now, created_by: userId, updated_at: now, updated_by: userId, is_deleted: false };
      recMetaOnInsert_(def, row);
      appendRowObject_(dbSheet_('UserPrefs'), pack.headers, row);
    }
    dbInvalidate_('UserPrefs');
    return str;
  });
}

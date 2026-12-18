/**
 * Setup.gs  (server/Setup.gs)
 * สร้าง/ย้ายโครงสร้างฐานข้อมูลใน Google Sheets และใส่ข้อมูลตั้งต้น
 * Phase 2: ฐานข้อมูล
 *
 * วิธีใช้: เปิด Apps Script ที่ผูกกับสเปรดชีต แล้วรัน setupDatabase()
 * (หรือใช้เมนู "ระบบพัสดุ" ในสเปรดชีตหลังรีโหลดหน้า)
 *
 * ความปลอดภัยของข้อมูล
 *  - รันซ้ำได้ ไม่สร้างข้อมูลซ้ำ: ใส่ข้อมูลตั้งต้นเฉพาะตารางที่ยังว่าง
 *  - ย้ายโครงสร้างแบบเพิ่มอย่างเดียว: เพิ่มคอลัมน์ใหม่ท้ายตาราง ไม่ลบ/ไม่ย้าย/ไม่เปลี่ยนชื่อคอลัมน์เดิม
 *  - ชีตทุกใบมีการป้องกันแบบเตือน (warning only) กันแก้ไขโดยไม่ตั้งใจ
 */

/** สร้างเมนูในสเปรดชีต */
/** แก้ชีตด้วยมือ → เพิ่มเลขเวอร์ชันข้อมูล เพื่อให้แคชไม่ค้างข้อมูลเก่า (Simple trigger ทำงานอัตโนมัติ) */
function onEdit() {
  try { bumpDataVersion_(); } catch (e) { /* ไม่ให้การแก้ชีตสะดุด */ }
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('ระบบพัสดุ')
      .addItem('ตั้งค่าฐานข้อมูล (สร้าง/อัปเดตโครงสร้าง)', 'setupDatabase')
      .addItem('ตรวจสอบโครงสร้างฐานข้อมูล', 'verifyDatabase')
      .addItem('รายการที่ต้องตั้งค่าก่อนใช้งาน', 'checkSetup')
      .addItem('ตั้งชื่อผู้ใช้/รหัสผ่านผู้ดูแลระบบ (เพิ่มหรือกู้สิทธิ์)', 'addAdminUser')
      .addItem('ซ่อมข้อมูลตั้งต้นที่หายไป (บทบาท ฯลฯ)', 'repairSeedData')
      .addToUi();
  } catch (e) { /* ไม่ได้เปิดจากสเปรดชีต */ }
}

/** แสดงข้อความให้ผู้ใช้ ถ้าไม่มีหน้าจอ (รันจากตัวแก้ไข) ให้เขียน Log */
function showMessage_(title, text) {
  Logger.log(title + '\n' + text);
  try {
    SpreadsheetApp.getUi().alert(title, text, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) { /* ไม่มี UI */ }
}

/** รูปแบบการแสดงผลของคอลัมน์ตามชนิดข้อมูล */
function numberFormatFor_(c) {
  switch (c.type) {
    case 'money': return '#,##0.00';
    case 'number': return '#,##0.####';
    case 'int': return '0';
    case 'bool': return 'General';
    default: return '@'; // ข้อความล้วน กันชีตแปลงวันที่/รหัสเอง
  }
}

function columnWidthFor_(c) {
  switch (c.type) {
    case 'longtext': case 'json': return 320;
    case 'bool': return 80;
    case 'int': case 'number': return 90;
    case 'money': return 120;
    case 'date': return 100;
    case 'datetime': return 170;
    case 'email': return 200;
    default: return 160;
  }
}

function headerNoteFor_(c) {
  var lines = [c.label, 'ชนิด: ' + c.type];
  if (c.required) lines.push('จำเป็นต้องมีค่า');
  if (c.fk) lines.push('อ้างอิง: ' + c.fk);
  if (c.type === 'enum') lines.push('ค่าที่ใช้ได้: ' + c.values.join(', '));
  if (c.listOf) lines.push('ค่าที่ใช้ได้ (คั่นด้วย ,): ' + c.listOf.join(', '));
  if (c.sensitive) lines.push('ข้อมูลอ่อนไหว — จำกัดสิทธิ์');
  return lines.join('\n');
}

/**
 * ติดตั้งโครงสร้าง + ข้อมูลตั้งต้น (รันซ้ำได้)
 * @return {Object} รายงาน { created, migrated, seeded, warnings, schemaVersion }
 */
function setupDatabase() {
  bumpDataVersion_();   // เริ่มจากข้อมูลล่าสุดเสมอ (กันแคชเก่าหลังแก้ชีตด้วยมือ)
  try {
    assertOwner_();
    var errors = validateSchema_();
    if (errors.length) throw new Error('Schema ไม่ถูกต้อง:\n' + errors.join('\n'));
  
    var ss = getDbSpreadsheet_();
    var report = { created: [], migrated: [], seeded: [], warnings: [], schemaVersion: SCHEMA_VERSION };
  
    var originalSheets = ss.getSheets();
    TABLES.forEach(function (t) { applyTableToSheet_(ss, t, report); });
    removeDefaultBlankSheet_(ss, originalSheets);
  
    // ข้อมูลตั้งต้น
    var ctx = {
      adminEmail: currentUserEmail_() === 'system' ? 'admin@example.local' : currentUserEmail_(),
      adminName: 'ผู้ดูแลระบบ',
      nowIso: nowIso_()
    };
    var seed = buildSeedData_(ctx);
    var seedErrors = validateSeed_(seed, ctx);
    if (seedErrors.length) throw new Error('ข้อมูลตั้งต้นไม่ถูกต้อง:\n' + seedErrors.join('\n'));
    TABLES.forEach(function (t) {
      if (!seed[t.name]) return;
      if (seedTableIfEmpty_(ss, t, seed[t.name], ctx)) report.seeded.push(t.name);
    });
  
    // ตั้งค่าที่เพิ่มใหม่ในเวอร์ชันหลัง ๆ (ไม่ทับค่าที่ผู้ใช้แก้ไว้)
    var addedSettings = seedMissingSettings_(ss, seed.Settings || [], ctx);
    if (addedSettings.length) report.seeded.push('Settings(+' + addedSettings.length + ')');
  
    // Meta
    var firstRun = report.created.length > 0;
    metaSet_(ss, 'schema_version', SCHEMA_VERSION);
    if (!metaGet_(ss, 'setup_at')) metaSet_(ss, 'setup_at', nowIso_());
    metaSet_(ss, 'last_setup_at', nowIso_());
  
    appendAudit_(ss, 'SETUP', 'Meta', 'schema_version', null,
      { schema_version: SCHEMA_VERSION, created: report.created, migrated: report.migrated, seeded: report.seeded },
      firstRun ? 'ติดตั้งฐานข้อมูลครั้งแรก' : 'อัปเดตโครงสร้างฐานข้อมูล');
  
    var summary = 'เวอร์ชันโครงสร้าง ' + SCHEMA_VERSION + '\n' +
      'สร้างชีตใหม่: ' + report.created.length + ' ใบ\n' +
      'เพิ่มคอลัมน์ใหม่: ' + report.migrated.length + ' ตาราง\n' +
      'ใส่ข้อมูลตั้งต้น: ' + report.seeded.length + ' ตาราง' +
      (report.warnings.length ? '\n\nคำเตือน:\n- ' + report.warnings.join('\n- ') : '') +
      '\n\nต่อไป: เมนู "ระบบพัสดุ > รายการที่ต้องตั้งค่าก่อนใช้งาน"';
    showMessage_('ตั้งค่าฐานข้อมูลเสร็จแล้ว', summary);
    return report;
  } finally {
    bumpDataVersion_();
  }
}

/**
 * เพิ่มเฉพาะคีย์ตั้งค่าที่ยังไม่มีในชีต Settings (ฐานข้อมูลเดิมที่อัปเกรดเวอร์ชัน)
 * ไม่แก้ค่าที่มีอยู่แล้ว และไม่ทำอะไรถ้าชีตยังว่าง (กรณีนั้น seedTableIfEmpty_ จัดการแล้ว)
 * @return {string[]} คีย์ที่เพิ่ม
 */
function seedMissingSettings_(ss, settingRows, ctx) {
  var t = getTableDef_('Settings');
  var sheet = ss.getSheetByName('Settings');
  var headers = readHeaders_(sheet);
  var last = lastDataRow_(sheet);
  if (last <= 1) return [];
  var keyIdx = headers.indexOf('key');
  var have = {};
  sheet.getRange(2, keyIdx + 1, last - 1, 1).getValues().forEach(function (r) { have[String(r[0])] = true; });
  var added = [];
  settingRows.forEach(function (r) {
    if (have[r.key]) return;
    appendRowObject_(sheet, headers, applyRowDefaults_(t, r, ctx));
    added.push(r.key);
  });
  return added;
}

/** สร้าง/ย้ายโครงสร้างของชีตหนึ่งใบตาม Schema */
function applyTableToSheet_(ss, t, report) {
  var cols = getFullColumns_(t);
  var sheet = ss.getSheetByName(t.name);
  var isNew = false;
  if (!sheet) {
    sheet = ss.insertSheet(t.name);
    isNew = true;
    report.created.push(t.name);
  }

  var applyLayout = isNew;
  var headers = readHeaders_(sheet);
  if (!headers.length) {
    applyLayout = true;
    // ชีตใหม่/ว่าง: เขียนหัวตารางตามลำดับใน Schema (ขยายจำนวนคอลัมน์ให้พอก่อน)
    headers = cols.map(function (c) { return c.name; });
    ensureColumns_(sheet, headers.length);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    // ย้ายโครงสร้าง: เพิ่มเฉพาะคอลัมน์ที่ยังไม่มี ต่อท้ายแถวหัวตาราง
    var missing = cols.filter(function (c) { return headers.indexOf(c.name) < 0; });
    if (missing.length) {
      var startCol = headers.length + 1;
      ensureColumns_(sheet, startCol - 1 + missing.length);
      sheet.getRange(1, startCol, 1, missing.length).setValues([missing.map(function (c) { return c.name; })]);
      headers = headers.concat(missing.map(function (c) { return c.name; }));
      applyLayout = true;
      if (!isNew) report.migrated.push(t.name);
    }
    var known = {};
    cols.forEach(function (c) { known[c.name] = true; });
    headers.forEach(function (h) {
      if (!known[h]) report.warnings.push(t.name + ': พบคอลัมน์ที่ไม่อยู่ใน Schema "' + h + '" (ไม่แตะต้อง)');
    });
  }

  formatSheet_(sheet, t, cols, headers, applyLayout);
  protectSheet_(sheet, t);
}

/** ให้ชีตมีคอลัมน์อย่างน้อย n คอลัมน์ (ชีตใหม่ของ Google Sheets มีแค่ 26) */
function ensureColumns_(sheet, n) {
  var maxCols = sheet.getMaxColumns();
  if (n > maxCols) sheet.insertColumnsAfter(maxCols, n - maxCols);
}

/**
 * ตั้งรูปแบบชีต — ออกแบบให้เรียก API น้อยที่สุด (Apps Script จำกัดเวลา 6 นาที/ครั้ง)
 *  - รูปแบบตัวเลข/ข้อความ: อ่าน-เขียนทั้งตารางครั้งเดียว (แตะเฉพาะคอลัมน์ที่อยู่ใน Schema)
 *  - หัวตาราง/ความกว้าง/โน้ต: ทำเฉพาะตอนสร้างชีตหรือเพิ่มคอลัมน์ (applyLayout)
 */
function formatSheet_(sheet, t, cols, headers, applyLayout) {
  var maxRows = sheet.getMaxRows();
  var bodyRows = Math.max(maxRows - 1, 1);

  if (applyLayout) {
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground(GROUP_COLORS[t.group] || '#475569');
    headerRange.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setTabColor(GROUP_COLORS[t.group] || '#475569');
    var notes = headers.map(function (h) {
      var c = cols.filter(function (x) { return x.name === h; })[0];
      return c ? headerNoteFor_(c) : '';
    });
    headerRange.setNotes([notes]);
  }

  // รูปแบบตัวเลข/ข้อความ ทั้งตารางในครั้งเดียว (ไม่แตะคอลัมน์ที่ผู้ใช้เพิ่มเองนอก Schema)
  var bodyRange = sheet.getRange(2, 1, bodyRows, headers.length);
  var fmts = bodyRange.getNumberFormats();
  cols.forEach(function (c) {
    var idx = headers.indexOf(c.name);
    if (idx < 0) return;
    var f = numberFormatFor_(c);
    for (var r = 0; r < fmts.length; r++) fmts[r][idx] = f;
  });
  bodyRange.setNumberFormats(fmts);

  cols.forEach(function (c) {
    var idx = headers.indexOf(c.name);
    if (idx < 0) return;
    var colNo = idx + 1;
    if (applyLayout) sheet.setColumnWidth(colNo, columnWidthFor_(c));
    if (c.type === 'enum') {
      sheet.getRange(2, colNo, bodyRows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(c.values, true).setAllowInvalid(false)
        .setHelpText('เลือกจากรายการ: ' + c.values.join(', ')).build());
    } else if (c.type === 'bool') {
      sheet.getRange(2, colNo, bodyRows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    }
  });
}

function protectSheet_(sheet, t) {
  var existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
  if (existing && existing.length) return;
  var p = sheet.protect();
  p.setWarningOnly(true);
  p.setDescription('ฐานข้อมูลระบบ (' + t.label + ') — แก้ผ่านโปรแกรมเท่านั้น');
}

/** ลบชีตเปล่าเริ่มต้นของสเปรดชีตใหม่ (Sheet1 / ชีต1) ถ้ายังว่างและไม่ใช่ชีตของระบบ */
function removeDefaultBlankSheet_(ss, originalSheets) {
  var schemaNames = {};
  TABLES.forEach(function (t) { schemaNames[t.name] = true; });
  originalSheets.forEach(function (sh) {
    var name = sh.getName();
    if (schemaNames[name]) return;
    if (/^(Sheet1|ชีต1)$/.test(name) && sh.getLastRow() === 0 && sh.getLastColumn() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sh);
    }
  });
}

/** ใส่ข้อมูลตั้งต้นถ้าตารางยังไม่มีข้อมูล คืน true ถ้าใส่ */
function seedTableIfEmpty_(ss, t, rows, ctx) {
  var sheet = ss.getSheetByName(t.name);
  if (lastDataRow_(sheet) > 1) return false;
  var headers = readHeaders_(sheet);
  var matrix = rows.map(function (r) {
    return objectToRow_(headers, applyRowDefaults_(t, r, ctx));
  });
  if (!matrix.length) return false;
  sheet.getRange(2, 1, matrix.length, headers.length).setValues(matrix);
  return true;
}

/**
 * ตรวจว่าโครงสร้างชีตตรงกับ Schema
 * @return {{ok:boolean, problems:string[]}}
 */
function verifyDatabase() {
  assertOwner_();
  var ss = getDbSpreadsheet_();
  var problems = [];
  TABLES.forEach(function (t) {
    var sheet = ss.getSheetByName(t.name);
    if (!sheet) { problems.push('ไม่พบชีต ' + t.name); return; }
    var headers = readHeaders_(sheet);
    var cols = getFullColumns_(t);
    cols.forEach(function (c) {
      if (headers.indexOf(c.name) < 0) problems.push(t.name + ': ขาดคอลัมน์ ' + c.name);
    });
    headers.forEach(function (h) {
      if (!cols.some(function (c) { return c.name === h; })) problems.push(t.name + ': มีคอลัมน์เกิน ' + h);
    });
  });
  var ver = metaGet_(ss, 'schema_version');
  if (String(ver) !== String(SCHEMA_VERSION)) problems.push('เวอร์ชันโครงสร้างในไฟล์ (' + ver + ') ไม่ตรงกับโปรแกรม (' + SCHEMA_VERSION + ') — รัน setupDatabase()');

  var result = { ok: problems.length === 0, problems: problems };
  showMessage_(result.ok ? 'โครงสร้างถูกต้อง' : 'พบปัญหาโครงสร้าง',
    result.ok ? 'ชีตทั้งหมดตรงกับ Schema เวอร์ชัน ' + SCHEMA_VERSION : problems.join('\n'));
  return result;
}

/**
 * รายการที่ต้องตั้งค่าก่อนใช้งานจริง
 * @return {{level:string, text:string}[]} level = 'ต้องทำ' | 'ควรทำ'
 */
function checkSetup() {
  assertOwner_();
  var todo = computeSetupTodo_(getDbSpreadsheet_());
  var text = todo.length
    ? todo.map(function (t, i) { return (i + 1) + '. [' + t.level + '] ' + t.text; }).join('\n')
    : 'ไม่มีรายการค้าง พร้อมใช้งาน';
  showMessage_('รายการที่ต้องตั้งค่าก่อนใช้งาน', text);
  return todo;
}

/** คำนวณรายการที่ต้องตั้งค่า (ใช้ทั้งเมนูสเปรดชีตและหน้าเว็บ) */
function computeSetupTodo_(ss) {
  var todo = [];
  function rowsOf(name) { return readRows_(ss.getSheetByName(name)).rows.filter(function (r) { return !toBool_(r.is_deleted); }); }

  var schools = rowsOf('Schools');
  if (!schools.length || String(schools[0].name_th).indexOf('กรุณากรอกชื่อโรงเรียน') >= 0) {
    todo.push({ level: 'ต้องทำ', text: 'กรอกข้อมูลโรงเรียน (ชื่อ ที่อยู่ สังกัด เลขผู้เสียภาษี) ที่เมนู ข้อมูลโรงเรียน' });
  }

  var users = rowsOf('Users');
  users.forEach(function (u) {
    if (toBool_(u.is_active) && (isBlank_(u.username) || isBlank_(u.password_hash))) {
      todo.push({ level: 'ต้องทำ', text: 'ผู้ใช้ ' + (u.display_name || u.user_id) + ' ยังไม่มีชื่อผู้ใช้/รหัสผ่าน จึงเข้าสู่ระบบไม่ได้ (ผู้ดูแลระบบตั้งได้ที่เมนู ผู้ใช้งาน > รีเซ็ตรหัสผ่าน; ผู้ดูแลระบบคนแรกให้ใช้เมนูสเปรดชีต ตั้งชื่อผู้ใช้/รหัสผ่านผู้ดูแลระบบ)' });
    }
  });
  var dutyHolders = {};
  users.forEach(function (u) {
    if (!toBool_(u.is_active)) return;
    String(u.duty_codes || '').split(',').forEach(function (d) { d = d.trim(); if (d) dutyHolders[d] = true; });
  });
  var dutyNames = {
    DIRECTOR: 'ผู้อำนวยการ', HEAD_OFFICER: 'หัวหน้าเจ้าหน้าที่',
    PROCUREMENT_OFFICER: 'เจ้าหน้าที่พัสดุ', FINANCE_OFFICER: 'เจ้าหน้าที่การเงิน'
  };
  Object.keys(dutyNames).forEach(function (d) {
    if (!dutyHolders[d]) todo.push({ level: 'ต้องทำ', text: 'เพิ่มผู้ใช้ที่ทำหน้าที่ ' + dutyNames[d] + ' (กำหนด duty_codes = ' + d + ')' });
  });

  rowsOf('Signatories').forEach(function (g) {
    if (toBool_(g.is_active) && isBlank_(g.full_name)) {
      todo.push({ level: 'ควรทำ', text: 'ผู้ลงนามเอกสาร "' + g.position_title + '" ยังไม่ได้กรอกชื่อ (เมนู ผู้ลงนามในเอกสาร)' });
    }
  });

  rowsOf('ApprovalFlows').forEach(function (f) {
    if (toBool_(f.is_active) && f.approver_type === 'USER' && isBlank_(f.approver_ref)) {
      todo.push({ level: 'ต้องทำ', text: 'กำหนดผู้อนุมัติของขั้น "' + f.step_name + '" ในชีต ApprovalFlows (หรือปิดขั้นนี้)' });
    }
  });

  rowsOf('ProcurementMethods').forEach(function (m) {
    if (toBool_(m.is_active) && !toBool_(m.is_verified)) {
      todo.push({ level: 'ต้องทำ', text: 'วิธีจัดซื้อจัดจ้าง "' + m.name_th + '": กรอกวงเงิน/อ้างอิงระเบียบ และยืนยันความถูกต้อง' });
    }
  });

  var unverified = rowsOf('Settings').filter(function (s) { return toBool_(s.is_legal) && !toBool_(s.verified); });
  if (unverified.length) {
    todo.push({ level: 'ต้องทำ', text: 'ตรวจและยืนยันค่าที่อิงกฎหมาย/ระเบียบ ' + unverified.length + ' รายการ: ' +
      unverified.map(function (s) { return s.key; }).join(', ') });
  }

  var fyRows = rowsOf('FiscalYears').filter(function (f) { return toBool_(f.is_current); });
  if (fyRows.length !== 1) {
    todo.push({ level: 'ต้องทำ', text: 'ต้องมีปีงบประมาณปัจจุบันเพียง 1 ปีในชีต FiscalYears (ตอนนี้มี ' + fyRows.length + ')' });
  } else {
    var fyId = fyRows[0].fy_id;
    var hasProject = rowsOf('Projects').some(function (p) { return p.fy_id === fyId; });
    if (!hasProject) todo.push({ level: 'ควรทำ', text: 'เพิ่มโครงการและกิจกรรมพร้อมวงเงินของปีงบประมาณ ' + fyRows[0].be_year });
  }

  return todo;
}

/**
 * เมนู "ตั้งชื่อผู้ใช้/รหัสผ่านผู้ดูแลระบบ" — ใช้ตอนติดตั้งครั้งแรก (ผู้ดูแลคนแรกยังไม่มีรหัสผ่าน)
 * หรือเมื่อผู้ดูแลลืมรหัสและไม่มีผู้ดูแลคนอื่นรีเซ็ตให้ สำหรับเจ้าของสคริปต์เท่านั้น
 * หมายเหตุ: ช่องกรอกรหัสในกล่องข้อความของ Google แสดงตัวอักษรให้เห็น ควรกรอกเมื่ออยู่คนเดียว
 * และระบบจะบังคับให้เปลี่ยนรหัสใหม่เองทันทีที่เข้าระบบครั้งแรก
 */
function addAdminUser() {
  assertOwner_();
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { ui = null; }
  if (!ui) return addAdminUserFromProperties_();   // รันจากตัวแก้ไข Apps Script (ไม่มีกล่องถาม)
  var ask = function (title, text) {
    var r = ui.prompt(title, text, ui.ButtonSet.OK_CANCEL);
    return r.getSelectedButton() === ui.Button.OK ? String(r.getResponseText()) : null;
  };
  var email = ask('ผู้ดูแลระบบ (1/4)', 'อีเมลหรือรหัสผู้ใช้เดิมของผู้ดูแลระบบ (เว้นว่างได้ ถ้าเป็นบัญชีใหม่หรืออ้างด้วยชื่อผู้ใช้):');
  if (email === null) return;
  email = email.trim().toLowerCase();
  var name = ask('ผู้ดูแลระบบ (2/4)', 'ชื่อ-สกุล (รวมคำนำหน้า) — เว้นว่างได้ถ้ามีบัญชีนี้อยู่แล้ว:');
  if (name === null) return;
  var username = ask('ผู้ดูแลระบบ (3/4)', 'ชื่อผู้ใช้สำหรับเข้าสู่ระบบ (a-z 0-9 . _ - ยาว 3–30 ตัว เช่น admin):');
  if (username === null) return;
  var password = ask('ผู้ดูแลระบบ (4/4)', 'รหัสผ่านชั่วคราว (อย่างน้อย ' + PASSWORD_MIN_LEN_ADMIN + ' ตัวอักษร ระบบจะบังคับให้เปลี่ยนเมื่อเข้าครั้งแรก):');
  if (password === null) return;
  var res = ensureAdminUser_(email, name.trim(), username, password);
  showMessage_('เรียบร้อย', (res.created ? 'เพิ่มผู้ดูแลระบบ ' : 'ตั้งค่าผู้ดูแลระบบ ') + email + ' แล้ว\nเข้าสู่ระบบด้วยชื่อผู้ใช้ "' + res.username + '" และรหัสผ่านที่ตั้งไว้ แล้วระบบจะให้ตั้งรหัสใหม่');
}

/**
 * ทางเลือกเมื่อกดรัน addAdminUser จากตัวแก้ไข Apps Script (ไม่มีกล่องถามของสเปรดชีต)
 * อ่านค่าจาก "คุณสมบัติของสคริปต์" (Project Settings > Script properties) 4 ตัว:
 *   ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_NAME (เว้นว่างได้ถ้ามีบัญชีอยู่แล้ว), ADMIN_EMAIL (ไม่บังคับ)
 * ทำสำเร็จแล้วลบทั้ง 4 ค่าทิ้งทันที (รหัสผ่านไม่ค้างอยู่ในระบบ)
 */
function addAdminUserFromProperties_() {
  bumpDataVersion_();   // เริ่มจากข้อมูลล่าสุดเสมอ (กันแคชเก่าหลังแก้ชีตด้วยมือ)
  try {
    var props = PropertiesService.getScriptProperties();
    var keys = ['ADMIN_EMAIL', 'ADMIN_NAME', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'];
    var v = {};
    keys.forEach(function (k) { v[k] = String(props.getProperty(k) || '').trim(); });
    var missing = ['ADMIN_USERNAME', 'ADMIN_PASSWORD'].filter(function (k) { return !v[k]; });
    if (missing.length) {
      throw appError_('VALIDATION', 'รันจากตัวแก้ไขไม่มีกล่องถาม จึงต้องตั้งค่าที่ Project Settings > Script properties ก่อน: ' +
        'ADMIN_USERNAME, ADMIN_PASSWORD (และ ADMIN_NAME ถ้าบัญชีนี้ยังไม่มี; ADMIN_EMAIL ไม่บังคับ) — ยังขาด: ' + missing.join(', '));
    }
    var res = ensureAdminUser_(v.ADMIN_EMAIL, v.ADMIN_NAME, v.ADMIN_USERNAME, v.ADMIN_PASSWORD);
    keys.forEach(function (k) { props.deleteProperty(k); });
    showMessage_('เรียบร้อย', (res.created ? 'เพิ่มผู้ดูแลระบบ ' : 'ตั้งค่าผู้ดูแลระบบ ') + res.username +
      ' แล้ว (ลบค่าที่ตั้งชั่วคราวใน Script properties แล้ว)\nเข้าสู่ระบบด้วยชื่อผู้ใช้ "' + res.username + '" และรหัสผ่านที่ตั้งไว้ แล้วระบบจะให้ตั้งรหัสใหม่');
    return res;
  } finally {
    bumpDataVersion_();
  }
}

/**
 * เพิ่มผู้ใช้เป็น R_ADMIN หรือยกระดับ/กู้คืนผู้ใช้เดิม พร้อมตั้งชื่อผู้ใช้และรหัสผ่านชั่วคราว (แยกจากหน้าจอเพื่อทดสอบได้)
 * ถ้าผู้ใช้เดิมมีรหัสผ่านอยู่แล้วและไม่ได้ส่งรหัสใหม่มา จะไม่แตะรหัสเดิม
 */
function ensureAdminUser_(idOrEmail, name, username, password) {
  var key = normalizeEmail_(idOrEmail);
  username = normalizeUsername_(username);
  var result = dbRun_(function () {
    var existing = key ? dbGet_('Users', key, { includeDeleted: true }) : null;
    if (!existing && username) {
      existing = dbList_('Users', { includeDeleted: true }).filter(function (u) { return normalizeUsername_(u.username) === username; })[0] || null;
    }
    if (key && !existing && key.indexOf('@') > 0 && !validEmailFormat_(key)) throw appError_('VALIDATION', 'อีเมลไม่ถูกต้อง');
    var effectiveUsername = username || (existing ? normalizeUsername_(existing.username) : '');
    if (!effectiveUsername) throw appError_('VALIDATION', 'ต้องระบุชื่อผู้ใช้');
    var up = usernameProblem_(effectiveUsername);
    if (up) throw appError_('VALIDATION', up);
    var uid = existing ? existing.user_id : nextUserId_();
    var needPassword = !existing || isBlank_(existing.password_hash) || !isBlank_(password);
    if (needPassword) {
      var problem = passwordProblem_(String(password || ''), effectiveUsername, existing ? existing.email : '', true);
      if (problem) throw appError_('VALIDATION', problem);
    }
    var created = false;
    if (!existing) {
      if (!name) throw appError_('VALIDATION', 'ต้องระบุชื่อ-สกุล');
      var row = { user_id: uid, username: effectiveUsername, display_name: name, position_title: 'ผู้ดูแลระบบ', role_id: 'R_ADMIN', is_active: true };
      if (key && validEmailFormat_(key)) row.email = key;
      dbInsert_('Users', row, { note: 'เพิ่มผู้ดูแลระบบจากเมนูสเปรดชีต' });
      created = true;
    } else {
      if (toBool_(existing.is_deleted)) dbRestore_('Users', uid, { note: 'กู้คืนผู้ดูแลระบบ' });
      var changes = { role_id: 'R_ADMIN', is_active: true };
      if (effectiveUsername !== normalizeUsername_(existing.username)) changes.username = effectiveUsername;
      dbUpdate_('Users', uid, changes, { note: 'ตั้งเป็นผู้ดูแลระบบจากเมนูสเปรดชีต' });
    }
    return { created: created, username: effectiveUsername, needPassword: needPassword, uid: uid };
  });
  if (result.needPassword) userSetPassword_(result.uid, String(password), { mustChange: true, note: 'ตั้งรหัสผ่านจากเมนูสเปรดชีต' });
  return { created: result.created, username: result.username, userId: result.uid };
}


/**
 * ซ่อมข้อมูลตั้งต้น: ตรวจทุกตารางที่มีข้อมูลตั้งต้น ถ้าตารางไม่มีข้อมูลจริงเลยจะเคลียร์แถวใต้หัวตารางแล้วใส่ใหม่
 * ไม่แตะตารางที่มีข้อมูลอยู่แล้ว และแสดงรายงานว่าแต่ละตารางเป็นอย่างไรก่อน/หลัง
 */
function repairSeedData() {
  bumpDataVersion_();   // เริ่มจากข้อมูลล่าสุดเสมอ (กันแคชเก่าหลังแก้ชีตด้วยมือ)
  try {
    assertOwner_();
    var ss = getDbSpreadsheet_();
    var ctx = {
      adminEmail: currentUserEmail_() === 'system' ? 'admin@example.local' : currentUserEmail_(),
      adminName: 'ผู้ดูแลระบบ',
      nowIso: nowIso_()
    };
    var seed = buildSeedData_(ctx);
    var lines = [];
    TABLES.forEach(function (t) {
      if (!seed[t.name]) return;
      var sheet = ss.getSheetByName(t.name);
      if (!sheet) { lines.push(t.name + ': ไม่พบชีต (รัน setupDatabase ก่อน)'); return; }
      var before = lastDataRow_(sheet) - 1;
      if (before > 0) { lines.push(t.name + ': มีข้อมูลอยู่ ' + before + ' แถว (ไม่แตะ)'); return; }
      if (sheet.getMaxRows() > 1) sheet.getRange(2, 1, sheet.getMaxRows() - 1, Math.max(sheet.getLastColumn(), 1)).clearContent();
      var done = seedTableIfEmpty_(ss, t, seed[t.name], ctx);
      var after = lastDataRow_(sheet) - 1;
      lines.push(t.name + ': ว่าง -> ' + (done ? 'ใส่ข้อมูลตั้งต้นแล้ว ' + after + ' แถว' : 'ใส่ไม่สำเร็จ'));
    });
    appendAudit_(ss, 'SETUP', 'Meta', 'repairSeedData', null, { lines: lines }, 'ซ่อมข้อมูลตั้งต้น');
    showMessage_('ผลการซ่อมข้อมูลตั้งต้น', lines.join('\n'));
    return lines;
  } finally {
    bumpDataVersion_();
  }
}

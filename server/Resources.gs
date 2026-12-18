/**
 * Resources.gs  (server/Resources.gs)
 * ข้อมูลหลัก (Master Data) แบบ CRUD กลาง + กติกาเฉพาะของแต่ละตาราง
 * Phase 3: ระบบพื้นฐาน
 *
 * ทุกคำสั่งตรวจสิทธิ์ตามโมดูลก่อน แล้วเรียก Db.gs (ซึ่งตรวจ required/ชนิด/FK/Unique ให้อีกชั้น)
 * กติกาเฉพาะ (เช่น ห้ามลบผู้ดูแลระบบคนสุดท้าย) อยู่ใน RESOURCE_RULES_ ด้านล่าง
 */

/** ชื่อทรัพยากรที่หน้าเว็บเรียก → ตารางและคำสั่งที่อนุญาต */
var RESOURCES_ = {
  schools:       { table: 'Schools',            ops: ['list', 'get', 'update'] },
  signatories:   { table: 'Signatories',        ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  users:         { table: 'Users',              ops: ['list', 'get', 'update', 'delete', 'restore'] },   // เพิ่มผู้ใช้ผ่าน users.add (ตั้งรหัสผ่านพร้อมกัน)
  roles:         { table: 'Roles',              ops: ['list', 'get'] },
  permissions:   { table: 'Permissions',        ops: ['list', 'get', 'create', 'update'] },
  settings:      { table: 'Settings',           ops: ['list', 'get', 'update'] },
  fiscalYears:   { table: 'FiscalYears',        ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  budgetSources: { table: 'BudgetSources',      ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  projects:      { table: 'Projects',           ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  activities:    { table: 'Activities',         ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  vendors:       { table: 'Vendors',            ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  vendorBank:    { table: 'VendorBank',         ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  methods:       { table: 'ProcurementMethods', ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  approvalFlows: { table: 'ApprovalFlows',      ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  docSequences:  { table: 'DocSequences',       ops: ['list', 'get'] },
  docTypes:      { table: 'DocTypes',           ops: ['list', 'get'] },
  stockItems:    { table: 'StockItems',         ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] },
  assets:        { table: 'Assets',             ops: ['list', 'get', 'create', 'update', 'delete', 'restore'] }
};

var OP_PERMISSION_ = { list: 'view', get: 'view', create: 'add', update: 'edit', 'delete': 'delete', restore: 'delete' };

function resolveResource_(name, op) {
  var r = RESOURCES_[name];
  if (!r) throw appError_('NOT_FOUND', 'ไม่รู้จักทรัพยากร ' + name);
  if (r.ops.indexOf(op) < 0) throw appError_('FORBIDDEN', 'ไม่รองรับคำสั่ง ' + op + ' กับ ' + getTableDef_(r.table).label);
  return r;
}

/** คืนค่า pk ของแถวจาก payload (รองรับ id เดี่ยวหรือคีย์ประกอบ) */
function pkFromPayload_(def, payload) {
  if (def.pk.length === 1) {
    var v = payload.id !== undefined ? payload.id : (payload.pk && typeof payload.pk !== 'object' ? payload.pk : (payload.pk || {})[def.pk[0]]);
    if (isBlank_(v)) throw appError_('VALIDATION', 'ต้องระบุรหัส (id)');
    return v;
  }
  var o = {};
  def.pk.forEach(function (k) {
    var v = payload.pk ? payload.pk[k] : undefined;
    if (isBlank_(v)) throw appError_('VALIDATION', 'ต้องระบุ ' + k);
    o[k] = v;
  });
  return o;
}

/** รายการ/ดึงข้อมูล/เพิ่ม/แก้/ลบ/กู้คืน — จุดเดียวที่หน้าเว็บใช้จัดการข้อมูลหลัก */
function resourceCall_(ctx, op, payload) {
  payload = payload || {};
  var r = resolveResource_(payload.resource, op);
  var def = getTableDef_(r.table);
  var module = TABLE_MODULE_[r.table];
  requireCan_(ctx, module, OP_PERMISSION_[op]);
  var rules = RESOURCE_RULES_[payload.resource] || {};
  var dbOpts = { expectedUpdatedAt: payload.expectedUpdatedAt };

  if (op === 'list') {
    var rows = dbList_(r.table, {
      includeDeleted: !!payload.includeDeleted && can_(ctx, module, 'delete'),
      where: function (row) {
        if (!payload.filter) return true;
        return Object.keys(payload.filter).every(function (k) {
          var want = payload.filter[k];
          return Array.isArray(want) ? want.map(String).indexOf(String(row[k])) >= 0 : String(row[k]) === String(want);
        });
      }
    });
    return rows.map(dbPublic_);
  }
  if (op === 'get') {
    var one = dbGet_(r.table, pkFromPayload_(def, payload), { includeDeleted: can_(ctx, module, 'delete') });
    if (!one) throw appError_('NOT_FOUND', 'ไม่พบข้อมูล');
    return dbPublic_(one);
  }

  var pk;
  if (op === 'create') {
    var data = JSON.parse(JSON.stringify(payload.data || {}));
    var opts = {};
    if (rules.beforeCreate) { var extra = rules.beforeCreate(ctx, data, opts); if (extra) opts = extra; }
    var created = dbInsert_(r.table, data, opts);
    if (rules.afterWrite) rules.afterWrite(ctx, created, null, opts);
    return dbPublic_(created);
  }

  pk = pkFromPayload_(def, payload);
  if (op === 'update') {
    return dbRun_(function () {
      var before = dbGet_(r.table, pk);
      if (!before) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการแก้ไข (อาจถูกลบแล้ว)');
      var changes = JSON.parse(JSON.stringify(payload.data || {}));
      var o2 = { expectedUpdatedAt: payload.expectedUpdatedAt };
      if (rules.beforeUpdate) {
        var ex2 = rules.beforeUpdate(ctx, before, changes, o2);
        if (ex2) Object.keys(ex2).forEach(function (k) { o2[k] = ex2[k]; });
      }
      var updated = dbUpdate_(r.table, pk, changes, o2);
      if (rules.afterWrite) rules.afterWrite(ctx, updated, before, o2);
      return dbPublic_(updated);
    });
  }
  if (op === 'delete') {
    return dbRun_(function () {
      var ex = dbGet_(r.table, pk);
      if (!ex) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการลบ (อาจถูกลบแล้ว)');
      if (rules.beforeDelete) rules.beforeDelete(ctx, ex);
      return dbSoftDelete_(r.table, pk, dbOpts);
    });
  }
  if (op === 'restore') return dbRestore_(r.table, pk, {});
  throw appError_('NOT_FOUND', 'ไม่รู้จักคำสั่ง');
}

// ---------- กติกาเฉพาะตาราง ----------

function activeAdminCount_(exceptUserId, replacement) {
  return dbList_('Users', { where: function (u) {
    if (u.user_id === exceptUserId) return false;
    return u.role_id === 'R_ADMIN' && toBool_(u.is_active);
  } }).length + (replacement ? 1 : 0);
}

function digitsOnly_(v) { return String(v === null || v === undefined ? '' : v).replace(/[\s\-]/g, ''); }

function validateAmountRange_(min, max, label) {
  if (!isBlank_(min) && !isBlank_(max) && Number(min) > Number(max)) {
    throw appError_('VALIDATION', label + ': วงเงินขั้นต่ำต้องไม่มากกว่าวงเงินสูงสุด');
  }
}

/** ค่าที่อนุญาตของ Settings ที่เป็น enum หรือมีช่วงจำกัด */
var SETTING_LIMITS_ = {
  'doc.paper': { values: ['A4'] },
  'vat.mode': { values: ENUMS.vatMode },
  'backup.frequency': { values: ['DAILY', 'WEEKLY'] },
  'ui.theme': { values: ['light', 'dark'] },
  'vat.rate': { min: 0, max: 100 }, 'wht.rate': { min: 0, max: 100 }, 'terms.late_fee_percent': { min: 0, max: 100 },
  'terms.delivery_days': { min: 0, max: 3650, int: true }, 'terms.warranty_days': { min: 0, max: 3650, int: true },
  'terms.fix_days': { min: 0, max: 3650, int: true }, 'terms.quote_validity_days': { min: 0, max: 3650, int: true },
  'backup.keep_count': { min: 1, max: 100, int: true }, 'ui.undo_seconds': { min: 0, max: 60, int: true },
  'ui.font_scale': { min: 80, max: 150, int: true }
};
var SETTING_READONLY_ = ['fiscal.current_be'];

function validateSettingValue_(setting, value) {
  var v = isBlank_(value) ? '' : String(value).trim();
  if (v === '') {
    if (setting.is_legal) return '';
    throw appError_('VALIDATION', 'ค่านี้ห้ามเว้นว่าง');
  }
  var lim = SETTING_LIMITS_[setting.key] || {};
  switch (setting.value_type) {
    case 'bool':
      if (['true', 'false'].indexOf(v.toLowerCase()) < 0) throw appError_('VALIDATION', 'ต้องเป็น true หรือ false');
      return v.toLowerCase();
    case 'number':
      var n = Number(v.replace(/,/g, ''));
      if (!isFinite(n)) throw appError_('VALIDATION', 'ต้องเป็นตัวเลข');
      if (lim.int && Math.floor(n) !== n) throw appError_('VALIDATION', 'ต้องเป็นจำนวนเต็ม');
      if (lim.min !== undefined && n < lim.min) throw appError_('VALIDATION', 'ต้องไม่น้อยกว่า ' + lim.min);
      if (lim.max !== undefined && n > lim.max) throw appError_('VALIDATION', 'ต้องไม่มากกว่า ' + lim.max);
      return String(n);
    case 'enum':
      if (lim.values && lim.values.indexOf(v) < 0) throw appError_('VALIDATION', 'ต้องเป็นหนึ่งใน: ' + lim.values.join(', '));
      return v;
    case 'json':
      try { JSON.parse(v); } catch (e) { throw appError_('VALIDATION', 'JSON ไม่ถูกต้อง'); }
      return v;
    default:
      return v;
  }
}

var RESOURCE_RULES_ = {
  schools: {
    beforeUpdate: function (ctx, before, changes) {
      if (changes.tax_id !== undefined && !isBlank_(changes.tax_id)) {
        changes.tax_id = digitsOnly_(changes.tax_id);
        if (!/^\d{13}$/.test(changes.tax_id)) throw appError_('VALIDATION', 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก');
      }
      delete changes.school_id;
      delete changes.logo_file_id;   // เปลี่ยนโลโก้ผ่านเมนูอัปโหลดเท่านั้น
    }
  },

  signatories: {
    beforeCreate: function (ctx, data) {
      if (!isBlank_(data.user_id)) data.user_id = String(data.user_id).trim().toLowerCase();
    },
    beforeUpdate: function (ctx, before, changes) {
      if (changes.sign_key !== undefined && changes.sign_key !== before.sign_key) {
        throw appError_('RULE', 'เปลี่ยนหน้าที่ผู้ลงนามไม่ได้ (แม่แบบเอกสารอ้างถึงหน้าที่นี้) ให้ปิดการใช้งานแล้วเพิ่มรายการใหม่');
      }
      if (changes.user_id !== undefined && !isBlank_(changes.user_id)) changes.user_id = String(changes.user_id).trim().toLowerCase();
    }
  },

  users: {
    beforeCreate: function (ctx, data) {
      if (!isBlank_(data.user_id)) data.user_id = String(data.user_id).trim().toLowerCase();
    },
    beforeUpdate: function (ctx, before, changes) {
      // ฟิลด์รหัสผ่านแก้ผ่านเมนูเปลี่ยน/รีเซ็ตรหัสเท่านั้น
      ['password_hash', 'password_changed_at', 'must_change_password', 'last_login_at'].forEach(function (k) { delete changes[k]; });
      if (changes.username !== undefined) {
        changes.username = normalizeUsername_(changes.username);
        if (isBlank_(changes.username)) {
          if (!isBlank_(before.password_hash)) throw appError_('VALIDATION', 'ผู้ใช้ที่มีรหัสผ่านแล้วต้องมีชื่อผู้ใช้ จะลบชื่อผู้ใช้ไม่ได้');
          changes.username = '';
        } else {
          var up = usernameProblem_(changes.username);
          if (up) throw appError_('VALIDATION', up);
        }
      }
      if (changes.role_id === 'R_ADMIN' && before.role_id !== 'R_ADMIN' && ctx.roleId !== 'R_ADMIN') {
        throw appError_('FORBIDDEN', 'เฉพาะผู้ดูแลระบบเท่านั้นที่กำหนดบทบาทผู้ดูแลระบบได้');
      }
      var self = before.user_id === ctx.email;
      if (self && changes.is_active !== undefined && !toBool_(changes.is_active)) throw appError_('RULE', 'ไม่สามารถปิดการใช้งานบัญชีของตนเองได้');
      if (self && changes.role_id !== undefined && changes.role_id !== before.role_id) throw appError_('RULE', 'ไม่สามารถเปลี่ยนบทบาทของตนเองได้ (ให้ผู้ดูแลระบบคนอื่นเปลี่ยนให้)');
      var newRole = changes.role_id !== undefined ? changes.role_id : before.role_id;
      var newActive = changes.is_active !== undefined ? toBool_(changes.is_active) : toBool_(before.is_active);
      if (before.role_id === 'R_ADMIN' && (newRole !== 'R_ADMIN' || !newActive) && activeAdminCount_(before.user_id, false) < 1) {
        throw appError_('RULE', 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน');
      }
    },
    beforeDelete: function (ctx, ex) {
      if (ex.user_id === ctx.email) throw appError_('RULE', 'ไม่สามารถลบบัญชีของตนเองได้');
      if (ex.role_id === 'R_ADMIN' && toBool_(ex.is_active) && activeAdminCount_(ex.user_id, false) < 1) {
        throw appError_('RULE', 'ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน');
      }
    }
  },

  permissions: {
    beforeCreate: function (ctx, data) {
      if (data.role_id === 'R_ADMIN') throw appError_('RULE', 'สิทธิ์ของผู้ดูแลระบบแก้ไขไม่ได้ (ป้องกันการล็อกตัวเองออกจากระบบ)');
    },
    beforeUpdate: function (ctx, before) {
      if (before.role_id === 'R_ADMIN') throw appError_('RULE', 'สิทธิ์ของผู้ดูแลระบบแก้ไขไม่ได้ (ป้องกันการล็อกตัวเองออกจากระบบ)');
    }
  },

  settings: {
    beforeUpdate: function (ctx, before, changes) {
      if (SETTING_READONLY_.indexOf(before.key) >= 0) throw appError_('RULE', 'ค่านี้ระบบตั้งให้อัตโนมัติ (เปลี่ยนที่ "ปีงบประมาณ")');
      var allowed = { value: true };
      Object.keys(changes).forEach(function (k) {
        if (!allowed[k]) throw appError_('RULE', 'แก้ได้เฉพาะ "ค่า" ของการตั้งค่า (ใช้ปุ่มยืนยันสำหรับค่าตามกฎหมาย)');
      });
      var nv = validateSettingValue_(before, changes.value);
      changes.value = nv;
      if (toBool_(before.is_legal) && String(nv) !== String(before.value)) {
        changes.verified = false; changes.verified_by = ''; changes.verified_at = '';
        return { action: 'SETTING_CHANGE', note: 'แก้ค่าตามกฎหมาย — ต้องยืนยันใหม่' };
      }
      return { action: 'SETTING_CHANGE' };
    }
  },

  fiscalYears: {
    beforeCreate: function (ctx, data, opts) {
      var be = Number(data.be_year);
      if (!isFinite(be) || Math.floor(be) !== be || be < 2500 || be > 2700) throw appError_('VALIDATION', 'ปี พ.ศ. ต้องอยู่ระหว่าง 2500-2700');
      data.fy_id = 'FY' + be;
      if (isBlank_(data.start_date)) data.start_date = (be - 544) + '-10-01';
      if (isBlank_(data.end_date)) data.end_date = (be - 543) + '-09-30';
      if (String(data.end_date) <= String(data.start_date)) throw appError_('VALIDATION', 'วันสิ้นสุดต้องหลังวันเริ่ม');
      data.is_closed = false;
      var makeCurrent = toBool_(data.is_current);
      data.is_current = false;
      return { makeCurrent: makeCurrent };
    },
    beforeUpdate: function (ctx, before, changes) {
      if (changes.be_year !== undefined && Number(changes.be_year) !== Number(before.be_year)) throw appError_('RULE', 'เปลี่ยนปี พ.ศ. ของปีงบประมาณไม่ได้');
      var start = changes.start_date !== undefined ? changes.start_date : before.start_date;
      var end = changes.end_date !== undefined ? changes.end_date : before.end_date;
      if (String(end) <= String(start)) throw appError_('VALIDATION', 'วันสิ้นสุดต้องหลังวันเริ่ม');
      if (changes.is_current !== undefined) {
        if (!toBool_(changes.is_current) && toBool_(before.is_current)) throw appError_('RULE', 'ต้องมีปีปัจจุบันเสมอ — ให้เลือกปีอื่นเป็นปีปัจจุบันแทน');
        if (toBool_(changes.is_current) && toBool_(before.is_closed)) throw appError_('RULE', 'ปีงบประมาณที่ปิดแล้วตั้งเป็นปีปัจจุบันไม่ได้');
      }
      if (changes.is_closed !== undefined && toBool_(changes.is_closed) && toBool_(before.is_current)) {
        throw appError_('RULE', 'ปิดปีงบประมาณที่เป็นปีปัจจุบันไม่ได้');
      }
    },
    beforeDelete: function (ctx, ex) {
      if (toBool_(ex.is_current)) throw appError_('RULE', 'ลบปีงบประมาณปัจจุบันไม่ได้');
    },
    afterWrite: function (ctx, row, before, opts) {
      var makeCurrent = (!before && opts && opts.makeCurrent) || (before && toBool_(row.is_current) && !toBool_(before.is_current));
      if (!before && !makeCurrent) {
        // ปีแรกที่สร้างในระบบที่ยังไม่มีปีปัจจุบัน → ตั้งให้
        if (!dbList_('FiscalYears', { where: function (f) { return toBool_(f.is_current); } }).length) makeCurrent = true;
      }
      if (makeCurrent) setCurrentFiscalYear_(row.fy_id);
    }
  },

  stockItems: {
    beforeDelete: function (ctx, ex) {
      if (dbList_('StockMoves', { where: function (m) { return m.stock_id === ex.stock_id; } }).length) {
        throw appError_('RULE', 'วัสดุนี้มีประวัติรับ-จ่ายแล้ว ลบไม่ได้ (ให้ปิดการใช้งานแทน)');
      }
    }
  },

  assets: {
    beforeCreate: function (ctx, data) {
      data.status = 'IN_USE';
      ['disposed_date', 'disposal_method', 'disposal_note'].forEach(function (k) { delete data[k]; });
    },
    beforeUpdate: function (ctx, before, changes) {
      if (before.status === 'DISPOSED') throw appError_('RULE', 'ครุภัณฑ์ที่จำหน่ายแล้วแก้ไขไม่ได้');
      if (changes.status === 'DISPOSED') throw appError_('RULE', 'จำหน่ายครุภัณฑ์ให้ใช้ปุ่ม "จำหน่าย" (ต้องระบุวิธีและเหตุผล)');
      ['disposed_date', 'disposal_method', 'disposal_note', 'case_id', 'insp_id'].forEach(function (k) { delete changes[k]; });
    },
    beforeDelete: function (ctx, ex) {
      if (ex.status === 'DISPOSED') throw appError_('RULE', 'ครุภัณฑ์ที่จำหน่ายแล้วลบไม่ได้');
      if (dbList_('AssetChecks', { where: function (c) { return c.asset_id === ex.asset_id; } }).length) {
        throw appError_('RULE', 'ครุภัณฑ์นี้มีประวัติการตรวจสอบแล้ว ลบไม่ได้');
      }
    }
  },

  budgetSources: {},

  projects: {
    beforeCreate: function (ctx, data) {
      var fy = dbGet_('FiscalYears', data.fy_id);
      if (!fy) throw appError_('VALIDATION', 'ไม่พบปีงบประมาณ');
      if (toBool_(fy.is_closed)) throw appError_('RULE', 'ปีงบประมาณ ' + fy.be_year + ' ปิดแล้ว เพิ่มโครงการไม่ได้');
      return { yearBe: fy.be_year };
    },
    beforeUpdate: function (ctx, before, changes) {
      if (changes.fy_id !== undefined && changes.fy_id !== before.fy_id) throw appError_('RULE', 'ย้ายโครงการข้ามปีงบประมาณไม่ได้ (ให้สร้างโครงการใหม่ในปีนั้น)');
    }
  },

  activities: {
    beforeCreate: function (ctx, data) {
      var prj = dbGet_('Projects', data.project_id);
      if (!prj) throw appError_('VALIDATION', 'ไม่พบโครงการ');
      var fy = dbGet_('FiscalYears', prj.fy_id);
      if (fy && toBool_(fy.is_closed)) throw appError_('RULE', 'ปีงบประมาณ ' + fy.be_year + ' ปิดแล้ว เพิ่มกิจกรรมไม่ได้');
    },
    beforeUpdate: function (ctx, before, changes) {
      var hasTxn = dbLoad_('BudgetTransactions').rows.some(function (t) { return t.activity_id === before.activity_id; });
      if (hasTxn && ((changes.project_id !== undefined && changes.project_id !== before.project_id) ||
        (changes.source_id !== undefined && changes.source_id !== before.source_id))) {
        throw appError_('RULE', 'กิจกรรมนี้มีรายการเคลื่อนไหวงบแล้ว เปลี่ยนโครงการหรือแหล่งงบไม่ได้');
      }
      if (changes.allocated_amount !== undefined) {
        var coerced = coerceValue_({ type: 'money', name: 'allocated_amount' }, changes.allocated_amount);
        if (!coerced.ok) throw appError_('VALIDATION', 'วงเงินที่ได้รับจัดสรร: ' + coerced.error);
        var diff = coerced.value - Number(before.allocated_amount || 0);
        var bal = activityBalanceById_(before.activity_id).balance;
        if (bal.remaining + diff < 0) {
          throw appError_('RULE', 'ลดวงเงินจัดสรรไม่ได้ เพราะจะต่ำกว่ายอดที่กันไว้/ใช้ไปแล้ว (คงเหลือ ' + fmtMoney_(bal.remaining) + ' บาท)');
        }
      }
    }
  },

  vendors: {
    beforeCreate: function (ctx, data) { normalizeVendorInput_(data); },
    beforeUpdate: function (ctx, before, changes) { normalizeVendorInput_(changes); }
  },

  vendorBank: {
    beforeCreate: function (ctx, data) { normalizeBankInput_(data); },
    beforeUpdate: function (ctx, before, changes) { normalizeBankInput_(changes); },
    afterWrite: function (ctx, row) {
      if (!toBool_(row.is_default)) return;
      dbList_('VendorBank', { where: function (b) { return b.vendor_id === row.vendor_id && b.vb_id !== row.vb_id && toBool_(b.is_default); } })
        .forEach(function (b) { dbUpdate_('VendorBank', b.vb_id, { is_default: false }, { note: 'ยกเลิกบัญชีหลักเดิม' }); });
    }
  },

  methods: {
    beforeCreate: function (ctx, data) {
      validateAmountRange_(data.min_amount, data.max_amount, 'วิธีจัดซื้อจัดจ้าง');
      data.is_verified = false; data.verified_by = ''; data.verified_at = '';
    },
    beforeUpdate: function (ctx, before, changes) {
      var min = changes.min_amount !== undefined ? changes.min_amount : before.min_amount;
      var max = changes.max_amount !== undefined ? changes.max_amount : before.max_amount;
      validateAmountRange_(min, max, 'วิธีจัดซื้อจัดจ้าง');
      ['is_verified', 'verified_by', 'verified_at'].forEach(function (k) {
        if (changes[k] !== undefined) throw appError_('RULE', 'ใช้ปุ่ม "ยืนยันความถูกต้อง" แทนการแก้ช่องนี้โดยตรง');
      });
      var legalChanged = ['min_amount', 'max_amount', 'legal_ref', 'doc_set'].some(function (k) {
        return changes[k] !== undefined && String(changes[k]) !== String(before[k] === null ? '' : before[k]);
      });
      if (legalChanged && toBool_(before.is_verified)) {
        changes.is_verified = false; changes.verified_by = ''; changes.verified_at = '';
        return { note: 'แก้ข้อมูลที่อิงกฎหมาย — ต้องยืนยันใหม่', action: 'SETTING_CHANGE' };
      }
    }
  },

  approvalFlows: {
    beforeCreate: function (ctx, data) { validateFlowInput_(data, null); },
    beforeUpdate: function (ctx, before, changes) {
      var merged = Object.assign({}, before, changes);
      validateFlowInput_(merged, before);
      if (merged.approver_type === 'REQUESTER') changes.approver_ref = '';
    }
  }
};

function normalizeVendorInput_(d) {
  if (d.tax_id !== undefined && !isBlank_(d.tax_id)) {
    d.tax_id = digitsOnly_(d.tax_id);
    if (!/^\d{13}$/.test(d.tax_id)) throw appError_('VALIDATION', 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก');
  }
  if (d.postal_code !== undefined && !isBlank_(d.postal_code) && !/^\d{5}$/.test(String(d.postal_code).trim())) {
    throw appError_('VALIDATION', 'รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก');
  }
}

function normalizeBankInput_(d) {
  if (d.account_no !== undefined && !isBlank_(d.account_no)) {
    d.account_no = digitsOnly_(d.account_no);
    if (!/^\d{6,20}$/.test(d.account_no)) throw appError_('VALIDATION', 'เลขที่บัญชีต้องเป็นตัวเลข 6-20 หลัก');
  }
}

function validateFlowInput_(d, before) {
  var type = d.approver_type;
  var ref = isBlank_(d.approver_ref) ? '' : String(d.approver_ref).trim();
  if (type === 'ROLE' && ref === '') throw appError_('VALIDATION', 'ต้องระบุบทบาทผู้อนุมัติ');
  if (type === 'ROLE' && !dbGet_('Roles', ref)) throw appError_('VALIDATION', 'ไม่พบบทบาท "' + ref + '"');
  if (type === 'USER' && ref !== '' && !dbGet_('Users', ref.toLowerCase())) throw appError_('VALIDATION', 'ไม่พบผู้ใช้ "' + ref + '"');
  validateAmountRange_(d.min_amount, d.max_amount, 'ลำดับการอนุมัติ');
  if (!isBlank_(d.step_order) && Number(d.step_order) < 1) throw appError_('VALIDATION', 'ลำดับต้องเริ่มจาก 1');
}

/** ตั้งปีงบประมาณปัจจุบัน (มีได้ปีเดียว) และซิงก์ค่าใน Settings */
function setCurrentFiscalYear_(fyId) {
  dbRun_(function () {
    dbList_('FiscalYears', { where: function (f) { return toBool_(f.is_current) && f.fy_id !== fyId; } })
      .forEach(function (f) { dbUpdate_('FiscalYears', f.fy_id, { is_current: false }, { note: 'เปลี่ยนปีปัจจุบัน' }); });
    var fy = dbGet_('FiscalYears', fyId);
    if (fy && !toBool_(fy.is_current)) dbUpdate_('FiscalYears', fyId, { is_current: true }, { note: 'ตั้งเป็นปีปัจจุบัน' });
    var st = dbGet_('Settings', 'fiscal.current_be');
    if (st && fy && String(st.value) !== String(fy.be_year)) {
      dbUpdate_('Settings', 'fiscal.current_be', { value: String(fy.be_year) }, { action: 'SETTING_CHANGE', note: 'ซิงก์จากปีงบประมาณปัจจุบัน' });
    }
  });
}

// ---------- ยืนยันค่าตามกฎหมาย ----------

/** ยืนยันความถูกต้องของค่าตามกฎหมาย (ต้องระบุแหล่งอ้างอิงเสมอ) */
function verifySetting_(ctx, payload) {
  requireCan_(ctx, 'settings', 'edit');
  var source = String(payload.source || '').trim();
  if (source.length < 3) throw appError_('VALIDATION', 'ต้องระบุแหล่งอ้างอิง เช่น ชื่อหนังสือเวียน/ระเบียบที่ตรวจสอบแล้ว');
  return dbRun_(function () {
    var st = dbGet_('Settings', payload.key);
    if (!st) throw appError_('NOT_FOUND', 'ไม่พบการตั้งค่า');
    if (!toBool_(st.is_legal)) throw appError_('RULE', 'ค่านี้ไม่ใช่ค่าตามกฎหมาย ไม่ต้องยืนยัน');
    if (isBlank_(st.value) || String(st.value) === '') throw appError_('RULE', 'ต้องกรอกค่าก่อนจึงจะยืนยันได้');
    var note = (st.note ? st.note + '\n' : '') + 'อ้างอิง ' + todayIso_() + ': ' + source;
    return dbUpdate_('Settings', payload.key, { verified: true, verified_by: ctx.email, verified_at: nowIso_(), note: note.substring(0, DB_MAX_LONGTEXT) },
      { action: 'SETTING_CHANGE', note: 'ยืนยันค่าตามกฎหมาย: ' + source });
  });
}

function verifyMethod_(ctx, payload) {
  requireCan_(ctx, 'settings', 'edit');
  var source = String(payload.source || '').trim();
  return dbRun_(function () {
    var m = dbGet_('ProcurementMethods', payload.method_id);
    if (!m) throw appError_('NOT_FOUND', 'ไม่พบวิธีจัดซื้อจัดจ้าง');
    var ref = String(m.legal_ref || '').trim();
    if (ref.length < 3 && source.length < 3) throw appError_('VALIDATION', 'ต้องระบุอ้างอิงกฎหมาย/ระเบียบที่ใช้ตรวจสอบ');
    var changes = { is_verified: true, verified_by: ctx.email, verified_at: nowIso_() };
    if (ref.length < 3) changes.legal_ref = source;
    return dbUpdate_('ProcurementMethods', payload.method_id, changes, { action: 'SETTING_CHANGE', note: 'ยืนยันวิธีจัดซื้อจัดจ้าง: ' + (source || ref) });
  });
}


/**
 * เพิ่มผู้ใช้พร้อมตั้งรหัสผ่านเริ่มต้น (ผู้ใช้ต้องเปลี่ยนรหัสเองเมื่อเข้าครั้งแรก)
 * ถ้าไม่ระบุรหัส ระบบสุ่มให้และส่งกลับมาครั้งเดียว
 */
/** รหัสผู้ใช้ใหม่ u-0001, u-0002, ... (นับต่อจากเลขสูงสุดที่มี รวมที่ถูกลบ) ต้องเรียกภายใน dbRun_ */
function nextUserId_() {
  var max = 0;
  dbList_('Users', { includeDeleted: true }).forEach(function (u) {
    var m = /^u-(\d+)$/.exec(String(u.user_id || ''));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return 'u-' + ('0000' + (max + 1)).slice(-4);
}

function userAdd_(ctx, p) {
  requireCan_(ctx, 'users', 'add');
  var d = (p && p.data) || {};
  var data = {
    username: normalizeUsername_(d.username), email: isBlank_(d.email) ? '' : normalizeEmail_(d.email),
    display_name: d.display_name, position_title: d.position_title, role_id: d.role_id,
    duty_codes: d.duty_codes, phone: d.phone, is_active: d.is_active === undefined ? true : d.is_active
  };
  if (isBlank_(data.username)) throw appError_('VALIDATION', 'กรุณากรอกชื่อผู้ใช้', { fields: { username: 'จำเป็นต้องกรอก' } });
  var up = usernameProblem_(data.username);
  if (up) throw appError_('VALIDATION', up, { fields: { username: up } });
  if (data.email !== '' && !validEmailFormat_(data.email)) throw appError_('VALIDATION', 'อีเมลไม่ถูกต้อง', { fields: { email: 'อีเมลไม่ถูกต้อง' } });
  if (data.role_id === 'R_ADMIN' && ctx.roleId !== 'R_ADMIN') throw appError_('FORBIDDEN', 'เฉพาะผู้ดูแลระบบเท่านั้นที่เพิ่มผู้ดูแลระบบได้');
  var isAdmin = data.role_id === 'R_ADMIN';
  var generated = isBlank_(p.password);
  var pw = generated ? generateTempPassword_(isAdmin ? 14 : 12) : String(p.password);
  var problem = passwordProblem_(pw, data.username, data.email, isAdmin);
  if (problem) throw appError_('VALIDATION', problem, { fields: { password: problem } });
  data.password_hash = passwordHashCreate_(pw);
  data.password_changed_at = nowIso_();
  data.must_change_password = true;
  var created = dbRun_(function () {
    data.user_id = nextUserId_();
    return dbInsert_('Users', data, { note: 'เพิ่มผู้ใช้ (ตั้งรหัสผ่านเริ่มต้น)' });
  });
  return { user: dbPublic_(created), username: data.username, tempPassword: generated ? pw : null };
}

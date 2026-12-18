/**
 * Api.gs  (server/Api.gs)
 * จุดเข้าเดียวของหน้าเว็บ: apiCall(token, action, payload) → { ok, data } | { ok:false, code, message }
 * Phase 3: ระบบพื้นฐาน
 *
 * ฟังก์ชัน global อื่นของโปรเจกต์ที่ผู้ใช้เรียกผ่าน google.script.run ได้มีเพียง apiCall (กับ doGet)
 * ฟังก์ชันติดตั้ง/เมนูมีการตรวจว่าเป็นเจ้าของสคริปต์ (assertOwner_) ส่วนฟังก์ชันภายในลงท้ายด้วย _ เรียกจากหน้าเว็บไม่ได้
 */

function apiCall(token, action, payload) {
  var t0 = Date.now();
  DATA_VERSION_MEMO_ = null;
  dbInvalidate_();
  setActor_(null);
  try {
    if (typeof action !== 'string' || action.length > 60) throw appError_('VALIDATION', 'คำสั่งไม่ถูกต้อง');
    var p = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
    var open = API_PUBLIC_[action];
    if (open) return { ok: true, data: open(p), ms: Date.now() - t0 };
    var route = API_ROUTES_[action];
    if (!route) throw appError_('NOT_FOUND', 'ไม่รู้จักคำสั่ง ' + action);
    var ctx = authSession_(token);
    setActor_(ctx.email);
    if (toBool_(ctx.user.must_change_password) && MUST_CHANGE_ALLOWED_.indexOf(action) < 0) {
      throw appError_('PASSWORD_CHANGE', 'กรุณาตั้งรหัสผ่านใหม่ก่อนใช้งานระบบ');
    }
    var data = route(ctx, p, token);
    return { ok: true, data: data, v: dataVersion_(), ms: Date.now() - t0 };
  } catch (e) {
    if (e && e.name === 'AppError') return { ok: false, code: e.code, message: e.message, details: e.details || null };
    var ref = Utilities.getUuid().substring(0, 8);
    console.error('[' + ref + '] ' + (e && e.stack ? e.stack : e));
    return { ok: false, code: 'INTERNAL', message: 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่ หากยังพบอีกให้แจ้งผู้ดูแลระบบพร้อมรหัสอ้างอิง ' + ref };
  } finally {
    setActor_(null);
    if (DATA_DIRTY_) { try { bumpDataVersion_(); } catch (e) { console.error('bump version failed', e); } }
  }
}

/** ข้อมูลผู้ใช้ที่ส่งให้หน้าเว็บ */
function meData_(ctx) {
  var u = ctx.user;
  return {
    email: ctx.email, username: u.username, must_change_password: toBool_(u.must_change_password), display_name: u.display_name, position_title: u.position_title,
    role_id: ctx.roleId, role_name: ctx.roleName, duties: ctx.duties, perms: permsForClient_(ctx)
  };
}

/** ชื่อทรัพยากรที่ให้บริการตารางนั้น (ใช้กับคอลัมน์ FK ในฟอร์ม) */
function resourceNameOfTable_(table) {
  var found = null;
  Object.keys(RESOURCES_).forEach(function (k) { if (RESOURCES_[k].table === table && !found) found = k; });
  return found;
}

/** คำอธิบายคอลัมน์ของทรัพยากรที่ผู้ใช้ดูได้ (ให้หน้าเว็บสร้างตาราง/ฟอร์มจาก Schema ได้เอง) */
function resourceMeta_(ctx) {
  var out = {};
  Object.keys(RESOURCES_).forEach(function (name) {
    var r = RESOURCES_[name];
    var def = getTableDef_(r.table);
    var module = TABLE_MODULE_[r.table];
    if (!can_(ctx, module, 'view')) return;
    var cols = getFullColumns_(def).filter(function (c) { return SYSTEM_COLUMNS_.indexOf(c.name) < 0 && !c.secret; }).map(function (c) {
      var m = { name: c.name, type: c.type, label: c.label, required: !!c.required, isPk: def.pk.indexOf(c.name) >= 0,
        sensitive: !!c.sensitive };
      if (c.values) m.values = c.values;
      if (c.listOf) m.listOf = c.listOf;
      if (c.fk) { m.fk = c.fk; m.fkResource = resourceNameOfTable_(c.fk.split('.')[0]); }
      if (c.defaultValue !== undefined) m.defaultValue = c.defaultValue;
      if (def.idPrefix && def.pk.length === 1 && def.pk[0] === c.name) m.autoId = true;
      return m;
    });
    var ops = r.ops.filter(function (op) { return can_(ctx, module, OP_PERMISSION_[op]); });
    out[name] = { name: name, table: r.table, label: def.label, module: module, pk: def.pk, ops: ops, columns: cols };
  });
  return out;
}

/** ค่าที่ผู้ใช้เลือกล่าสุด (จำไว้ใช้เป็นค่าเริ่มต้น) */
var PREF_KEYS_ALLOWED_ = LAST_USED_PREF_KEYS.concat(['ui.theme', 'ui.font_scale', 'ui.fy_id', 'ui.sidebar_collapsed']);

function prefsGet_(ctx) {
  var out = {};
  dbList_('UserPrefs', { where: function (p) { return p.user_id === ctx.email; } }).forEach(function (p) { out[p.pref_key] = p.pref_value; });
  return out;
}

function prefsSet_(ctx, p) {
  var values = p.values && typeof p.values === 'object' ? p.values : (p.key ? (function () { var o = {}; o[p.key] = p.value; return o; })() : {});
  var keys = Object.keys(values);
  if (!keys.length) throw appError_('VALIDATION', 'ไม่มีค่าที่จะบันทึก');
  keys.forEach(function (k) {
    if (PREF_KEYS_ALLOWED_.indexOf(k) < 0) throw appError_('VALIDATION', 'ไม่รู้จักค่าที่เลือก ' + k);
  });
  keys.forEach(function (k) { dbUpsertPref_(ctx.email, k, values[k]); });
  return prefsGet_(ctx);
}

function lookupUsers_() {
  return dbList_('Users', { where: function (u) { return toBool_(u.is_active); } }).map(function (u) {
    return { user_id: u.user_id, display_name: u.display_name, position_title: u.position_title, role_id: u.role_id, duty_codes: u.duty_codes };
  });
}

function auditList_(ctx, p) {
  requireCan_(ctx, 'audit', 'view');
  var limit = Math.min(Math.max(Number(p.limit) || 50, 1), 200);
  var offset = Math.max(Number(p.offset) || 0, 0);
  var rows = dbLoad_('AuditLog').rows.filter(function (r) {
    if (p.table && r.table_name !== p.table) return false;
    if (p.user && String(r.user_id).toLowerCase() !== String(p.user).toLowerCase()) return false;
    if (p.action && r.action !== p.action) return false;
    return true;
  });
  rows.sort(function (a, b) { return String(b.at) < String(a.at) ? -1 : (String(b.at) > String(a.at) ? 1 : (b._row - a._row)); });
  return { total: rows.length, rows: rows.slice(offset, offset + limit).map(dbPublic_) };
}

function bootstrapData_(ctx) {
  return {
    me: meData_(ctx),
    school: schoolBrand_(),
    fiscalYears: dbList_('FiscalYears').map(function (f) {
      return { fy_id: f.fy_id, be_year: f.be_year, is_current: toBool_(f.is_current), is_closed: toBool_(f.is_closed) };
    }).sort(function (a, b) { return b.be_year - a.be_year; }),
    resources: resourceMeta_(ctx),
    prefs: prefsGet_(ctx),
    constants: { STEP_LABELS: STEP_LABELS, DATE_KEY_INFO: DATE_KEY_INFO, ENUMS: ENUMS }
  };
}

var API_PUBLIC_ = {
  'auth.login': function (p) {
    var r = authLogin_(p.username, p.password);
    return { token: r.token, me: meData_(r.ctx) };
  }
};

/** คำสั่งที่ทำได้ขณะถูกบังคับให้เปลี่ยนรหัสผ่าน */
var MUST_CHANGE_ALLOWED_ = ['auth.changePassword', 'auth.logout', 'me'];

var API_ROUTES_ = {
  'auth.logout': function (ctx, p, token) { return authLogout_(token); },
  'auth.changePassword': function (ctx, p, token) {
    var r = authChangePassword_(ctx, token, p.oldPassword, p.newPassword);
    return { token: r.token, me: meData_(r.ctx) };
  },
  'users.add': function (ctx, p) { return userAdd_(ctx, p); },
  'users.resetPassword': function (ctx, p) { return authAdminResetPassword_(ctx, p.id, p.password); },
  'app.bootstrap': function (ctx) { return bootstrapData_(ctx); },
  'sys.version': function () { return { v: dataVersion_() }; },
  'me': function (ctx) { return meData_(ctx); },
  'prefs.get': function (ctx) { return prefsGet_(ctx); },
  'prefs.set': function (ctx, p) { return prefsSet_(ctx, p); },
  'lookup.users': function () { return lookupUsers_(); },
  'dashboard.get': function (ctx, p) { return dashboardData_(ctx, p.fy_id); },
  'resource.list': function (ctx, p) { return resourceCall_(ctx, 'list', p); },
  'resource.get': function (ctx, p) { return resourceCall_(ctx, 'get', p); },
  'resource.create': function (ctx, p) { return resourceCall_(ctx, 'create', p); },
  'resource.update': function (ctx, p) { return resourceCall_(ctx, 'update', p); },
  'resource.delete': function (ctx, p) { return resourceCall_(ctx, 'delete', p); },
  'resource.restore': function (ctx, p) { return resourceCall_(ctx, 'restore', p); },
  'school.brand': function () { return schoolBrand_(); },
  'school.logoSet': function (ctx, p) { return logoSet_(ctx, p); },
  'school.logoDelete': function (ctx) { return logoDelete_(ctx); },
  'backup.list': function (ctx) { return backupList_(ctx); },
  'sync.status': function () { return syncStatus_(); },
  'sync.conflicts': function (ctx, p) { return syncConflictsList_(p && p.status); },
  'sync.resolve': function (ctx, p) { return dbRun_(function () { return syncResolveConflict_(p.conflict_id, p.resolution, p.choices, p.note); }); },
  'backup.create': function (ctx) { return backupCreate_(ctx); },
  'setting.verify': function (ctx, p) { return verifySetting_(ctx, p); },
  'method.verify': function (ctx, p) { return verifyMethod_(ctx, p); },
  'budget.overview': function (ctx, p) {
    requireCan_(ctx, 'budget', 'view');
    var fy = p.fy_id ? dbGet_('FiscalYears', p.fy_id) : currentFiscalYear_();
    if (!fy) throw appError_('NOT_FOUND', 'ไม่พบปีงบประมาณ');
    return budgetOverview_(fy.fy_id);
  },
  'budget.ledger': function (ctx, p) { requireCan_(ctx, 'budget', 'view'); return budgetLedger_(p.activity_id); },
  'budget.adjust': function (ctx, p) {
    requireCan_(ctx, 'budget', 'edit');
    if (String(p.note || '').trim().length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลการปรับปรุงวงเงิน');
    return budgetPost_(p.activity_id, 'ADJUST', p.amount, { date: p.date, refDoc: p.ref_doc, note: String(p.note).trim() });
  },
  'case.formData': function (ctx) { return caseFormData_(ctx); },
  'case.list': function (ctx, p) { return caseList_(ctx, p); },
  'case.get': function (ctx, p) { return caseDetail_(ctx, p.case_id); },
  'case.save': function (ctx, p) { return caseSave_(ctx, p); },
  'case.submit': function (ctx, p) { return caseSubmit_(ctx, p); },
  'case.decide': function (ctx, p) { return caseDecide_(ctx, p); },
  'case.cancel': function (ctx, p) { return caseCancel_(ctx, p); },
  'case.copy': function (ctx, p) { return caseCopy_(ctx, p); },
  'case.delete': function (ctx, p) { return caseDelete_(ctx, p); },
  'case.start': function (ctx, p) { return caseStart_(ctx, p); },
  'case.info': function (ctx, p) { return caseSetInfo_(ctx, p); },
  'case.goStep': function (ctx, p) { return caseGoStep_(ctx, p); },
  'case.setDate': function (ctx, p) { return caseSetDate_(ctx, p); },
  'committee.save': function (ctx, p) { return committeeSave_(ctx, p); },
  'committee.delete': function (ctx, p) { return committeeDelete_(ctx, p); },
  'quote.save': function (ctx, p) { return quoteSave_(ctx, p); },
  'quote.delete': function (ctx, p) { return quoteDelete_(ctx, p); },
  'quote.select': function (ctx, p) { return quoteSelect_(ctx, p); },
  'quote.unselect': function (ctx, p) { return quoteUnselect_(ctx, p); },
  'order.create': function (ctx, p) { return orderCreate_(ctx, p); },
  'order.update': function (ctx, p) { return orderUpdate_(ctx, p); },
  'order.cancel': function (ctx, p) { return orderCancel_(ctx, p); },
  'insp.list': function (ctx, p) { return inspList_(ctx, p); },
  'insp.save': function (ctx, p) { return inspSave_(ctx, p); },
  'insp.delete': function (ctx, p) { return inspDelete_(ctx, p); },
  'pay.save': function (ctx, p) { return paySave_(ctx, p); },
  'pay.status': function (ctx, p) { return payStatus_(ctx, p); },
  'stock.list': function (ctx, p) { return stockList_(ctx, p); },
  'stock.moves': function (ctx, p) { return stockMoves_(ctx, p); },
  'stock.move': function (ctx, p) { return stockMove_(ctx, p); },
  'stock.void': function (ctx, p) { return stockVoid_(ctx, p); },
  'inv.pending': function (ctx) { return invPending_(ctx); },
  'inv.register': function (ctx, p) { return invRegister_(ctx, p); },
  'asset.list': function (ctx, p) { return assetList_(ctx, p); },
  'asset.check': function (ctx, p) { return assetCheck_(ctx, p); },
  'asset.dispose': function (ctx, p) { return assetDispose_(ctx, p); },
  'report.types': function (ctx) { return reportTypes_(ctx); },
  'report.get': function (ctx, p) { return reportGet_(ctx, p); },
  'report.csv': function (ctx, p) { return reportCsv_(ctx, p); },
  'approvals.queue': function (ctx) { return approvalQueue_(ctx); },
  'audit.list': function (ctx, p) { return auditList_(ctx, p); },
  'doc.list': function (ctx, p) { return docList_(ctx, p); },
  'doc.render': function (ctx, p) { return docRender_(ctx, p); },
  'doc.renderMany': function (ctx, p) { return docRenderMany_(ctx, p); },
  'doc.issue': function (ctx, p) { return docIssue_(ctx, p); },
  'doc.cancel': function (ctx, p) { return docCancel_(ctx, p); },
  'tpl.list': function (ctx) { return tplList_(ctx); },
  'tpl.get': function (ctx, p) { return tplGet_(ctx, p); },
  'tpl.save': function (ctx, p) { return tplSave_(ctx, p); },
  'tpl.activate': function (ctx, p) { return tplActivate_(ctx, p); },
  'tpl.reset': function (ctx, p) { return tplReset_(ctx, p); },
  'tpl.preview': function (ctx, p) { return tplPreview_(ctx, p); },
  'tpl.vars': function (ctx) { return tplVars_(ctx); },
  'tpl.export': function (ctx) { return tplExport_(ctx); },
  'tpl.import': function (ctx, p) { return tplImport_(ctx, p); },
  'setup.todo': function (ctx) { requireCan_(ctx, 'settings', 'view'); return computeSetupTodo_(getDbSpreadsheet_()); }
};

/**
 * Cases.gs  (server/Cases.gs)
 * แฟ้มงานจัดซื้อจัดจ้าง: สร้าง/แก้ไข/ส่งขออนุมัติ/อนุมัติ/ยกเลิก/คัดลอก/ลบ + หน้ารายละเอียด
 * Phase 4: ระบบจัดซื้อจัดจ้าง
 *
 * หลักการ
 *  - ตรวจสิทธิ์ที่ฝั่งเซิร์ฟเวอร์ทุกครั้ง (ขอบเขต ALL/OWN/COMMITTEE ตามตารางสิทธิ์)
 *  - งานเขียนทุกอย่างอยู่ใน dbRun_ (Lock เดียว) และ "ตรวจก่อน เขียนทีหลัง" เพราะ Google Sheets ไม่มี Transaction
 *  - ผู้อนุมัติแต่ละขั้นมาจากตาราง ApprovalFlows (ตั้งค่าได้) ไม่ใช่จากสิทธิ์ can_approve
 *  - ประวัติการอนุมัติเพิ่มอย่างเดียว (Approvals) ไม่มีการแก้/ลบ
 *  - วงเงินตามกฎหมายไม่ถูกตั้งเอง: ถ้าวิธีจัดซื้อ "ยืนยันแล้ว" และมีวงเงิน จึงจะบังคับ มิฉะนั้นเตือนเท่านั้น
 *
 * "วงเงินรวม" (total_amount) = ผลรวมของ (จำนวน × ราคาต่อหน่วย) ตามที่กรอก = ยอดที่ตัดจากงบประมาณ
 * การแยก/รวม VAT และหัก ณ ที่จ่ายเป็นเรื่องของเอกสารและการเบิกจ่าย (Phase 5-6)
 */

// ---------- ค่าตั้งค่า ----------

function cfgRaw_(key) { var s = dbGet_('Settings', key); return s ? s.value : null; }
function cfgNum_(key) {
  var v = cfgRaw_(key);
  if (isBlank_(v)) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}
function cfgBool_(key, def) { var v = cfgRaw_(key); return isBlank_(v) ? !!def : toBool_(v); }

/** คีย์ใน CaseTerms ที่จำค่าล่าสุดของผู้ใช้ และชนิดค่า */
var TERM_PREF_TYPES_ = {
  vat_enabled: 'bool', vat_mode: 'str', vat_rate: 'num', wht_enabled: 'bool', wht_rate: 'num',
  late_fee_percent: 'num', delivery_days: 'num', warranty_days: 'num', fix_days: 'num',
  quote_validity_days: 'num', delivery_place: 'str'
};

/** ค่าเริ่มต้นของเงื่อนไข: ตั้งค่าระบบ → ทับด้วยค่าที่ผู้ใช้ใช้ล่าสุด */
function termsDefaults_(ctx) {
  var d = {
    vat_enabled: cfgBool_('vat.enabled', false), vat_mode: cfgRaw_('vat.mode') || 'SEPARATE', vat_rate: cfgNum_('vat.rate'),
    wht_enabled: cfgBool_('wht.enabled', false), wht_rate: cfgNum_('wht.rate'),
    late_fee_percent: cfgNum_('terms.late_fee_percent'), delivery_days: cfgNum_('terms.delivery_days'),
    warranty_days: cfgNum_('terms.warranty_days'), fix_days: cfgNum_('terms.fix_days'),
    quote_validity_days: cfgNum_('terms.quote_validity_days'), delivery_place: '',
    scope_of_work: '', acceptance_terms: '', change_note: ''
  };
  var prefs = ctx ? prefsGet_(ctx) : {};
  Object.keys(TERM_PREF_TYPES_).forEach(function (k) {
    var raw = prefs[k];
    if (isBlank_(raw)) return;
    var t = TERM_PREF_TYPES_[k];
    if (t === 'bool') d[k] = toBool_(raw);
    else if (t === 'num') { var n = Number(raw); if (isFinite(n)) d[k] = n; }
    else d[k] = String(raw);
  });
  return d;
}

// ---------- ตรวจและทำความสะอาดข้อมูลนำเข้า ----------

function numField_(v, label, min, max, isInt, errors, key) {
  if (isBlank_(v)) return '';
  var n = Number(v);
  if (!isFinite(n)) { errors[key] = label + ' ต้องเป็นตัวเลข'; return ''; }
  if (isInt && Math.floor(n) !== n) { errors[key] = label + ' ต้องเป็นจำนวนเต็ม'; return ''; }
  if (n < min || n > max) { errors[key] = label + ' ต้องอยู่ระหว่าง ' + min + ' ถึง ' + max; return ''; }
  return n;
}

function textField_(v, label, maxLen, errors, key) {
  if (isBlank_(v)) return '';
  var s = String(v).trim();
  if (s.length > maxLen) { errors[key] = label + ' ยาวเกิน ' + maxLen + ' ตัวอักษร'; return ''; }
  if (s.charAt(0) === '=') { errors[key] = label + ' ห้ามขึ้นต้นด้วย ='; return ''; }
  return s;
}

function failFields_(errors, prefix) {
  var names = Object.keys(errors);
  if (!names.length) return;
  throw appError_('VALIDATION', (prefix ? prefix + ': ' : '') + errors[names[0]] + (names.length > 1 ? ' (และอีก ' + (names.length - 1) + ' รายการ)' : ''), { fields: errors });
}

function cleanTerms_(t) {
  t = t || {};
  var e = {};
  var o = {
    vat_enabled: toBool_(t.vat_enabled),
    wht_enabled: toBool_(t.wht_enabled),
    vat_mode: isBlank_(t.vat_mode) ? 'SEPARATE' : String(t.vat_mode),
    vat_rate: numField_(t.vat_rate, 'อัตรา VAT', 0, 100, false, e, 'vat_rate'),
    wht_rate: numField_(t.wht_rate, 'อัตราหัก ณ ที่จ่าย', 0, 100, false, e, 'wht_rate'),
    late_fee_percent: numField_(t.late_fee_percent, 'ค่าปรับรายวัน', 0, 100, false, e, 'late_fee_percent'),
    delivery_days: numField_(t.delivery_days, 'กำหนดส่งมอบ', 0, 3650, true, e, 'delivery_days'),
    warranty_days: numField_(t.warranty_days, 'ระยะรับประกัน', 0, 3650, true, e, 'warranty_days'),
    fix_days: numField_(t.fix_days, 'ระยะแก้ไข', 0, 3650, true, e, 'fix_days'),
    quote_validity_days: numField_(t.quote_validity_days, 'ระยะยืนราคา', 0, 3650, true, e, 'quote_validity_days'),
    delivery_place: textField_(t.delivery_place, 'สถานที่ส่งมอบ', DB_MAX_TEXT, e, 'delivery_place'),
    scope_of_work: textField_(t.scope_of_work, 'ขอบเขตงาน', DB_MAX_LONGTEXT, e, 'scope_of_work'),
    acceptance_terms: textField_(t.acceptance_terms, 'เงื่อนไขการตรวจรับ', DB_MAX_LONGTEXT, e, 'acceptance_terms'),
    change_note: textField_(t.change_note, 'สิ่งที่เปลี่ยนแปลง', DB_MAX_LONGTEXT, e, 'change_note')
  };
  if (ENUMS.vatMode.indexOf(o.vat_mode) < 0) e.vat_mode = 'วิธีคิด VAT ไม่ถูกต้อง';
  failFields_(e, 'เงื่อนไข');
  return o;
}

/** รายการพัสดุ/งานจ้าง: ข้ามแถวว่างทั้งแถว คำนวณราคารวมให้ */
function cleanItems_(items) {
  if (items === undefined || items === null) return [];
  if (!Array.isArray(items)) throw appError_('VALIDATION', 'รายการต้องเป็นลิสต์');
  if (items.length > 200) throw appError_('VALIDATION', 'รายการมากเกินไป (สูงสุด 200 รายการต่อแฟ้ม)');
  var out = [];
  items.forEach(function (it, idx) {
    it = it || {};
    var empty = isBlank_(it.description) && isBlank_(it.unit_price) && isBlank_(it.quantity) && isBlank_(it.spec);
    if (empty) return;
    var e = {};
    var n = out.length + 1;
    var desc = textField_(it.description, 'รายการ', DB_MAX_LONGTEXT, e, 'description');
    if (!desc && !e.description) e.description = 'ต้องระบุชื่อรายการ';
    var qty = isBlank_(it.quantity) ? NaN : Number(it.quantity);
    if (!isFinite(qty) || qty <= 0) e.quantity = 'จำนวนต้องมากกว่า 0';
    else if (qty > 1000000000) e.quantity = 'จำนวนมากเกินไป';
    var price = isBlank_(it.unit_price) ? NaN : Number(it.unit_price);
    if (!isFinite(price) || price < 0) e.unit_price = 'ราคาต่อหน่วยต้องไม่ติดลบ';
    else if (price > 1000000000000) e.unit_price = 'ราคามากเกินไป';
    var unit = textField_(it.unit, 'หน่วยนับ', 50, e, 'unit');
    if (!unit && !e.unit) e.unit = 'ต้องระบุหน่วยนับ';
    var spec = textField_(it.spec, 'คุณลักษณะ', DB_MAX_LONGTEXT, e, 'spec');
    var note = textField_(it.note, 'หมายเหตุ', DB_MAX_TEXT, e, 'note');
    failFields_(e, 'รายการที่ ' + n);
    out.push({
      line_no: n, description: desc, spec: spec, quantity: qty, unit: unit,
      unit_price: round2_(price), line_total: round2_(qty * price), note: note
    });
  });
  return out;
}

function itemsTotal_(items) {
  var t = 0;
  items.forEach(function (i) { t += Number(i.line_total) || 0; });
  return round2_(t);
}

/**
 * ทำให้แถวลูกในชีตตรงกับรายการที่ต้องการ โดยใช้แถวเดิมซ้ำก่อน (ไม่ทำให้ชีตบวมด้วยแถวที่ถูกซ่อน)
 * @param existing แถวเดิมที่ยังไม่ถูกลบ เรียงตามลำดับแล้ว
 * @param wanted รายการใหม่ (ฟิลด์ครบ)
 */
function syncChildRows_(table, existing, wanted, note) {
  var def = getTableDef_(table);
  var pkName = def.pk[0];
  for (var i = 0; i < wanted.length; i++) {
    if (i < existing.length) {
      var ch = {};
      Object.keys(wanted[i]).forEach(function (k) { ch[k] = wanted[i][k]; });
      dbUpdate_(table, existing[i][pkName], ch, { note: note });
    } else {
      dbInsert_(table, wanted[i], { note: note });
    }
  }
  for (var j = wanted.length; j < existing.length; j++) dbSoftDelete_(table, existing[j][pkName], { note: note });
}

// ---------- ข้อมูลของแฟ้มงาน ----------

function caseRow_(caseId) {
  if (isBlank_(caseId)) throw appError_('VALIDATION', 'ต้องระบุรหัสแฟ้มงาน');
  var c = dbGet_('Cases', String(caseId));
  if (!c) throw appError_('NOT_FOUND', 'ไม่พบแฟ้มงาน ' + caseId + ' (อาจถูกลบแล้ว)');
  return c;
}

function caseItems_(caseId) {
  return dbList_('CaseItems', { where: function (r) { return r.case_id === caseId; } })
    .sort(function (a, b) { return Number(a.line_no) - Number(b.line_no); });
}

function caseTerms_(caseId) { return dbGet_('CaseTerms', caseId); }

function caseDates_(caseId) {
  var m = {};
  dbList_('CaseDates', { where: function (r) { return r.case_id === caseId; } }).forEach(function (r) { m[r.date_key] = r; });
  return m;
}

/** บันทึก/แก้/ลบวันที่ของขั้นตอน (doc_date ว่าง = ลบ) */
function setCaseDate_(caseId, key, iso, note) {
  var cur = dbGet_('CaseDates', { case_id: caseId, date_key: key });
  if (isBlank_(iso)) {
    if (cur) dbSoftDelete_('CaseDates', { case_id: caseId, date_key: key }, { note: 'ลบวันที่ ' + key });
    return null;
  }
  if (cur) return dbUpdate_('CaseDates', { case_id: caseId, date_key: key }, { doc_date: iso, note: note || '' }, { note: 'แก้วันที่ ' + key });
  // ถ้าเคยถูกซ่อนไว้ ให้กู้คืนแล้วแก้ค่า แทนการเพิ่มแถวซ้ำ (pk ซ้ำไม่ได้)
  var hidden = dbGet_('CaseDates', { case_id: caseId, date_key: key }, { includeDeleted: true });
  if (hidden) {
    dbRestore_('CaseDates', { case_id: caseId, date_key: key }, {});
    return dbUpdate_('CaseDates', { case_id: caseId, date_key: key }, { doc_date: iso, note: note || '' }, { note: 'แก้วันที่ ' + key });
  }
  return dbInsert_('CaseDates', { case_id: caseId, date_key: key, doc_date: iso, note: note || '' });
}

function userName_(email) {
  if (!email) return '';
  var u = dbGet_('Users', String(email).toLowerCase());
  return u ? u.display_name : String(email);
}

// ---------- สิทธิ์เข้าถึงแฟ้มงาน ----------

function isCommitteeMemberOfCase_(ctx, caseId) {
  var cmts = dbList_('Committees', { where: function (c) { return c.case_id === caseId; } });
  if (!cmts.length) return false;
  var ids = {};
  cmts.forEach(function (c) { ids[c.committee_id] = true; });
  return dbList_('CommitteeMembers', { where: function (m) { return ids[m.committee_id] && m.user_id === ctx.email; } }).length > 0;
}

/** ดูแฟ้มงานนี้ได้หรือไม่ (ตามขอบเขตสิทธิ์ + ผู้อนุมัติ + ผู้เคยอนุมัติ) */
function canSeeCase_(ctx, c) {
  var scope = scopeOf_(ctx, 'cases');
  if (!scope) return false;
  if (scope === 'ALL') return true;
  if (c.requester_user_id === ctx.email) return true;
  if (c.status === 'Pending Approval' && approvalEligibility_(ctx, c).ok) return true;
  var done = dbList_('Approvals', { where: function (a) { return a.case_id === c.case_id && a.approver_user_id === ctx.email; } });
  if (done.length) return true;
  if (scope === 'COMMITTEE' && isCommitteeMemberOfCase_(ctx, c.case_id)) return true;
  return false;
}

function loadCaseFor_(ctx, caseId) {
  requireCan_(ctx, 'cases', 'view');
  var c = caseRow_(caseId);
  if (!canSeeCase_(ctx, c)) throw appError_('FORBIDDEN', 'คุณไม่มีสิทธิ์ดูแฟ้มงานนี้');
  return c;
}

/** ผู้ที่แก้ไข/ดำเนินการแทนผู้ขอได้ (พัสดุ/ผู้ดูแล หรือผู้มีสิทธิ์แก้ไขทุกแฟ้ม) */
function isCaseManager_(ctx) {
  return can_(ctx, 'procure', 'edit') || (scopeOf_(ctx, 'cases') === 'ALL' && can_(ctx, 'cases', 'edit'));
}

/** แก้ฉบับร่างได้หรือไม่ */
function canEditDraft_(ctx, c) {
  if (c.status !== 'Draft' || !can_(ctx, 'cases', 'edit')) return false;
  return c.requester_user_id === ctx.email || scopeOf_(ctx, 'cases') === 'ALL';
}

function requireManager_(ctx) {
  if (!can_(ctx, 'procure', 'edit')) throw appError_('FORBIDDEN', 'เฉพาะเจ้าหน้าที่พัสดุหรือผู้ดูแลระบบเท่านั้นที่ดำเนินการขั้นตอนนี้ได้');
}

// ---------- วิธีจัดซื้อ/งบประมาณของแฟ้มงาน ----------

function methodRangeProblem_(method, amount) {
  if (!method || !toBool_(method.is_verified)) return null;
  var min = isBlank_(method.min_amount) ? null : Number(method.min_amount);
  var max = isBlank_(method.max_amount) ? null : Number(method.max_amount);
  if (min !== null && amount < min) return 'วงเงิน ' + fmtMoney_(amount) + ' บาท ต่ำกว่าวงเงินขั้นต่ำของวิธี "' + method.name_th + '" (' + fmtMoney_(min) + ' บาท)';
  if (max !== null && amount > max) return 'วงเงิน ' + fmtMoney_(amount) + ' บาท เกินวงเงินสูงสุดของวิธี "' + method.name_th + '" (' + fmtMoney_(max) + ' บาท)';
  return null;
}

/** กันงบของแฟ้มนี้ที่ยังค้างอยู่ (RESERVE − RELEASE_RESERVE) */
function reservedNetForCase_(caseId) {
  var n = 0;
  dbList_('BudgetTransactions', { where: function (t) { return t.case_id === caseId; } }).forEach(function (t) {
    if (t.txn_type === 'RESERVE') n += Number(t.amount);
    else if (t.txn_type === 'RELEASE_RESERVE') n -= Number(t.amount);
  });
  return round2_(n);
}

/**
 * ปรับยอดกันงบของแฟ้มให้เท่ากับ target (เพิ่ม/ลดเฉพาะส่วนต่าง)
 * เพิ่มยอด: budgetPost_ จะตรวจงบคงเหลือในการล็อกเดียวกัน ถ้าไม่พอจะ throw ก่อนเขียนอะไร
 */
function syncReservation_(c, target, note) {
  var cur = reservedNetForCase_(c.case_id);
  var diff = round2_(Number(target) - cur);
  if (diff === 0) return cur;
  if (!c.activity_id) throw appError_('RULE', 'แฟ้มงานนี้ยังไม่ได้ระบุกิจกรรม/แหล่งงบ จึงกันงบไม่ได้');
  budgetPost_(c.activity_id, diff > 0 ? 'RESERVE' : 'RELEASE_RESERVE', Math.abs(diff),
    { caseId: c.case_id, note: note || (diff > 0 ? 'กันงบตามแฟ้มงาน' : 'คืนยอดกันงบ') });
  return round2_(Number(target));
}

// ---------- บันทึกแฟ้มงาน (ร่าง) ----------

/**
 * สร้าง/แก้ไขฉบับร่าง พร้อมรายการและเงื่อนไข
 * payload: { case_id?, case:{...}, items:[...], terms:{...}, expectedUpdatedAt? }
 */
function caseSave_(ctx, p) {
  var d = p.case || {};
  var isNew = isBlank_(p.case_id);
  if (isNew) requireCan_(ctx, 'cases', 'add'); else requireCan_(ctx, 'cases', 'edit');
  var items = cleanItems_(p.items);
  var terms = cleanTerms_(p.terms);
  var e = {};
  var title = textField_(d.title, 'สิ่งที่จะซื้อ/จ้าง', DB_MAX_TEXT, e, 'title');
  if (!title && !e.title) e.title = 'ต้องระบุว่าจะซื้อหรือจ้างอะไร';
  var purpose = textField_(d.purpose, 'เหตุผลและความจำเป็น', DB_MAX_LONGTEXT, e, 'purpose');
  var dept = textField_(d.department, 'ฝ่าย/กลุ่มงาน', DB_MAX_TEXT, e, 'department');
  var reqName = textField_(d.requester_name, 'ชื่อผู้ขอ', DB_MAX_TEXT, e, 'requester_name');
  var priceSource = textField_(d.price_source, 'ได้ราคาจาก', DB_MAX_TEXT, e, 'price_source');
  var note = textField_(d.note, 'หมายเหตุ', DB_MAX_LONGTEXT, e, 'note');
  var refPrice = numField_(d.reference_price, 'ราคากลาง', 0, 1000000000000, false, e, 'reference_price');
  if (ENUMS.caseType.indexOf(d.case_type) < 0) e.case_type = 'ต้องเลือกซื้อหรือจ้าง';
  failFields_(e);

  return dbRun_(function () {
    var existing = null;
    if (!isNew) {
      existing = caseRow_(p.case_id);
      if (!canSeeCase_(ctx, existing)) throw appError_('FORBIDDEN', 'คุณไม่มีสิทธิ์แก้ไขแฟ้มงานนี้');
      if (existing.status !== 'Draft') throw appError_('RULE', 'แก้ไขได้เฉพาะฉบับร่าง (แฟ้มนี้อยู่ในสถานะ ' + existing.status + ')');
      if (!canEditDraft_(ctx, existing)) throw appError_('FORBIDDEN', 'เฉพาะผู้ขอหรือเจ้าหน้าที่พัสดุเท่านั้นที่แก้ไขแฟ้มนี้ได้');
      if (p.expectedUpdatedAt && String(existing.updated_at) !== String(p.expectedUpdatedAt)) {
        throw appError_('CONFLICT', 'แฟ้มงานนี้ถูกแก้ไขโดยผู้อื่นแล้ว กรุณาโหลดใหม่ก่อนแก้ไข');
      }
    }

    // ผู้ขอ: ผู้ใช้ทั่วไปเป็นผู้ขอเองเสมอ เจ้าหน้าที่พัสดุ/ผู้ดูแลยื่นแทนผู้อื่นได้
    var requester = isNew ? ctx.email : existing.requester_user_id;
    if (!isBlank_(d.requester_user_id)) {
      var want = String(d.requester_user_id).trim().toLowerCase();
      if (want !== requester) {
        if (!isCaseManager_(ctx)) throw appError_('FORBIDDEN', 'เปลี่ยนผู้ขอได้เฉพาะเจ้าหน้าที่พัสดุหรือผู้ดูแลระบบ');
        var ru = dbGet_('Users', want);
        if (!ru || !toBool_(ru.is_active)) throw appError_('VALIDATION', 'ผู้ขอที่เลือกไม่ได้เป็นผู้ใช้ที่ใช้งานอยู่');
        requester = want;
      }
    }

    // กิจกรรม → โครงการ + ปีงบประมาณ
    var activity = null, fy = null, projectId = '';
    if (!isBlank_(d.activity_id)) {
      activity = dbGet_('Activities', d.activity_id);
      if (!activity) throw appError_('VALIDATION', 'ไม่พบกิจกรรมที่เลือก');
      if (!toBool_(activity.is_active)) throw appError_('RULE', 'กิจกรรมที่เลือกถูกปิดการใช้งาน');
      fy = fiscalYearOfActivity_(activity);
      projectId = activity.project_id;
    } else {
      fy = !isBlank_(d.fy_id) ? dbGet_('FiscalYears', d.fy_id) : currentFiscalYear_();
      if (existing && isBlank_(d.fy_id)) fy = dbGet_('FiscalYears', existing.fy_id) || fy;
      if (!fy) throw appError_('RULE', 'ยังไม่มีปีงบประมาณปัจจุบัน — ให้ผู้ดูแลระบบตั้งค่าก่อน');
    }
    if (toBool_(fy.is_closed)) throw appError_('RULE', 'ปีงบประมาณ ' + fy.be_year + ' ปิดแล้ว สร้างหรือแก้แฟ้มงานไม่ได้');

    var methodId = d.method_id;
    if (isBlank_(methodId)) throw appError_('VALIDATION', 'ต้องเลือกวิธีจัดซื้อจัดจ้าง');
    var method = dbGet_('ProcurementMethods', methodId);
    if (!method) throw appError_('VALIDATION', 'ไม่พบวิธีจัดซื้อจัดจ้างที่เลือก');
    if (!toBool_(method.is_active)) throw appError_('RULE', 'วิธีจัดซื้อจัดจ้างที่เลือกถูกปิดการใช้งาน');

    var total = itemsTotal_(items);
    var data = {
      fy_id: fy.fy_id, case_type: d.case_type, title: title, purpose: purpose, project_id: projectId,
      activity_id: activity ? activity.activity_id : '', method_id: methodId, requester_user_id: requester,
      department: dept, requester_name: reqName, price_source: priceSource, reference_price: refPrice, total_amount: total, note: note
    };

    var saved;
    if (isNew) {
      data.status = 'Draft';
      data.current_step = 'S1';
      saved = dbInsert_('Cases', data, { yearBe: fy.be_year, note: 'สร้างแฟ้มงาน (ฉบับร่าง)' });
      setCaseDate_(saved.case_id, 'REQ_START', todayIso_());
    } else {
      saved = dbUpdate_('Cases', existing.case_id, data, { note: 'แก้ไขฉบับร่าง' });
    }
    var caseId = saved.case_id;

    syncChildRows_('CaseItems', caseItems_(caseId), items.map(function (it) {
      var o = JSON.parse(JSON.stringify(it)); o.case_id = caseId; return o;
    }), 'รายการในแฟ้ม ' + caseId);

    var tRow = JSON.parse(JSON.stringify(terms)); tRow.case_id = caseId;
    if (caseTerms_(caseId)) dbUpdate_('CaseTerms', caseId, tRow, { note: 'เงื่อนไขของแฟ้ม ' + caseId });
    else dbInsert_('CaseTerms', tRow, { note: 'เงื่อนไขของแฟ้ม ' + caseId });

    rememberLastUsed_(ctx, saved, terms, items);
    return caseDetail_(ctx, caseId);
  });
}

/** จำค่าที่ใช้ล่าสุดของผู้ใช้ไว้เป็นค่าเริ่มต้นของงานถัดไป (ไม่กระทบการบันทึกหากล้มเหลว) */
function rememberLastUsed_(ctx, c, terms, items) {
  try {
    var vals = {};
    Object.keys(TERM_PREF_TYPES_).forEach(function (k) { vals[k] = terms[k] === undefined || terms[k] === null ? '' : String(terms[k]); });
    vals.department = c.department || '';
    vals.method_id = c.method_id || '';
    vals.price_source = c.price_source || '';
    if (c.activity_id) {
      var act = dbGet_('Activities', c.activity_id);
      if (act) vals.source_id = act.source_id;
    }
    if (items && items.length) vals.unit = items[items.length - 1].unit;
    Object.keys(vals).forEach(function (k) {
      if (PREF_KEYS_ALLOWED_.indexOf(k) >= 0) dbUpsertPref_(ctx.email, k, vals[k]);
    });
  } catch (err) {
    console.error('rememberLastUsed_ failed', err);
  }
}

// ---------- ลำดับอนุมัติ ----------

/** ขั้นอนุมัติที่ใช้กับแฟ้มนี้ (ตามชนิดงานและวงเงิน) เรียงตามลำดับ */
function applicableFlows_(c) {
  var amt = Number(c.total_amount) || 0;
  return dbList_('ApprovalFlows', { where: function (f) {
    if (!toBool_(f.is_active)) return false;
    if (f.case_type !== 'ALL' && f.case_type !== c.case_type) return false;
    if (!isBlank_(f.min_amount) && amt < Number(f.min_amount)) return false;
    if (!isBlank_(f.max_amount) && amt > Number(f.max_amount)) return false;
    return true;
  } }).sort(function (a, b) {
    return Number(a.step_order) - Number(b.step_order) || (a.flow_id < b.flow_id ? -1 : 1);
  });
}

/** ประวัติอนุมัติทั้งหมดของแฟ้ม เรียงตามลำดับที่บันทึก */
function caseApprovals_(caseId) {
  return dbList_('Approvals', { where: function (a) { return a.case_id === caseId; } })
    .sort(function (a, b) { return a._row - b._row; });
}

/** รอบอนุมัติปัจจุบัน = รายการหลังการไม่อนุมัติ/ส่งกลับครั้งล่าสุด */
function currentCycle_(approvals) {
  var cut = -1;
  approvals.forEach(function (a, i) { if (a.decision === 'REJECTED' || a.decision === 'RETURNED') cut = i; });
  return approvals.slice(cut + 1);
}

function approverLabel_(flow, c) {
  if (flow.approver_type === 'REQUESTER') return 'ผู้ขอ: ' + userName_(c.requester_user_id);
  if (flow.approver_type === 'ROLE') {
    var r = dbGet_('Roles', flow.approver_ref);
    return r ? r.name_th : '(ไม่พบบทบาท ' + flow.approver_ref + ')';
  }
  return isBlank_(flow.approver_ref) ? '(ยังไม่ได้กำหนดผู้อนุมัติ)' : userName_(flow.approver_ref);
}

/** แผนการอนุมัติ: แต่ละขั้นอยู่สถานะ DONE | CURRENT | PENDING */
function approvalPlan_(c) {
  var flows = applicableFlows_(c);
  var cycle = currentCycle_(caseApprovals_(c.case_id));
  var doneByFlow = {};
  cycle.forEach(function (a) { if (a.decision === 'APPROVED') doneByFlow[a.flow_id] = a; });
  var current = null;
  var steps = flows.map(function (f) {
    var done = doneByFlow[f.flow_id];
    var st = 'PENDING';
    if (done) st = 'DONE';
    else if (!current) { st = 'CURRENT'; current = f; }
    return {
      flow_id: f.flow_id, step_order: f.step_order, step_name: f.step_name, approver_type: f.approver_type,
      approver_ref: f.approver_ref, approver_label: approverLabel_(f, c), state: st,
      done_by: done ? done.approver_user_id : '', done_by_name: done ? userName_(done.approver_user_id) : '',
      done_at: done ? done.decided_at : '', comment: done ? done.comment : ''
    };
  });
  return { flows: flows, steps: steps, current: current, hasMoreAfterCurrent: current ? flows.indexOf(current) < flows.length - 1 : false };
}

/** ผู้ใช้นี้อนุมัติขั้นปัจจุบันของแฟ้มได้หรือไม่ (พร้อมเหตุผลกรณีไม่ได้) */
function approvalEligibility_(ctx, c) {
  if (c.status !== 'Pending Approval') return { ok: false, reason: 'แฟ้มนี้ไม่ได้อยู่ระหว่างรออนุมัติ' };
  var plan = approvalPlan_(c);
  var f = plan.current;
  if (!f) return { ok: false, reason: 'ไม่มีขั้นอนุมัติที่รออยู่' };
  if (!can_(ctx, 'cases', 'view')) return { ok: false, reason: 'ไม่มีสิทธิ์ดูแฟ้มงาน' };
  var match = false;
  if (f.approver_type === 'REQUESTER') match = c.requester_user_id === ctx.email;
  else if (f.approver_type === 'ROLE') match = !isBlank_(f.approver_ref) && ctx.roleId === f.approver_ref;
  else if (f.approver_type === 'USER') match = !isBlank_(f.approver_ref) && String(f.approver_ref).toLowerCase() === ctx.email;
  if (!match) return { ok: false, reason: 'ขั้น "' + f.step_name + '" รอ ' + approverLabel_(f, c), flow: f };
  if (c.requester_user_id === ctx.email && f.approver_type !== 'REQUESTER' && !cfgBool_('workflow.allow_self_approval', false)) {
    return { ok: false, reason: 'ผู้ขอไม่สามารถอนุมัติแฟ้มงานของตนเองได้ (ผู้ดูแลระบบเปิดอนุญาตได้ที่ตั้งค่า workflow.allow_self_approval)', flow: f, self: true };
  }
  return { ok: true, flow: f };
}

/** ตรวจก่อนส่งขออนุมัติ คืนรายการปัญหา (ว่าง = ส่งได้) */
function submitProblems_(ctx, c, items, terms) {
  var problems = [];
  if (isBlank_(c.title)) problems.push('ยังไม่ได้ระบุสิ่งที่จะซื้อ/จ้าง');
  if (!items.length) problems.push('ยังไม่มีรายการพัสดุ/งานจ้าง');
  if (!(Number(c.total_amount) > 0)) problems.push('วงเงินรวมต้องมากกว่า 0');
  if (isBlank_(c.purpose)) problems.push('ยังไม่ได้ระบุเหตุผลและความจำเป็น');
  var activity = c.activity_id ? dbGet_('Activities', c.activity_id) : null;
  if (!activity) problems.push('ยังไม่ได้เลือกกิจกรรม/แหล่งงบประมาณ');
  else {
    if (!toBool_(activity.is_active)) problems.push('กิจกรรมที่เลือกถูกปิดการใช้งาน');
    try {
      var fy = fiscalYearOfActivity_(activity);
      if (toBool_(fy.is_closed)) problems.push('ปีงบประมาณของกิจกรรมนี้ปิดแล้ว');
      var rem = activityBalanceById_(activity.activity_id).balance.remaining;
      if (Number(c.total_amount) > rem) {
        problems.push(can_(ctx, 'budget', 'view')
          ? 'งบคงเหลือของกิจกรรมไม่พอ (คงเหลือ ' + fmtMoney_(rem) + ' บาท ต้องการ ' + fmtMoney_(c.total_amount) + ' บาท)'
          : 'งบคงเหลือของกิจกรรมที่เลือกไม่พอสำหรับวงเงินนี้ กรุณาติดต่อเจ้าหน้าที่การเงิน');
      }
    } catch (err) { problems.push(err.message); }
  }
  var method = dbGet_('ProcurementMethods', c.method_id);
  if (!method) problems.push('ไม่พบวิธีจัดซื้อจัดจ้าง');
  else {
    if (!toBool_(method.is_active)) problems.push('วิธีจัดซื้อจัดจ้างที่เลือกถูกปิดการใช้งาน');
    var rp = methodRangeProblem_(method, Number(c.total_amount));
    if (rp) problems.push(rp);
  }
  var flows = applicableFlows_(c);
  if (!flows.length) problems.push('ยังไม่มีลำดับอนุมัติที่ใช้กับวงเงินนี้ — แจ้งผู้ดูแลระบบให้ตั้งค่า');
  flows.forEach(function (f) {
    if (f.approver_type === 'REQUESTER') return;
    if (isBlank_(f.approver_ref)) problems.push('ขั้นอนุมัติ "' + f.step_name + '" ยังไม่ได้กำหนดผู้อนุมัติ — แจ้งผู้ดูแลระบบ');
    else if (f.approver_type === 'ROLE' && !dbGet_('Roles', f.approver_ref)) problems.push('ขั้นอนุมัติ "' + f.step_name + '" อ้างบทบาทที่ไม่มีอยู่');
    else if (f.approver_type === 'USER') {
      var u = dbGet_('Users', String(f.approver_ref).toLowerCase());
      if (!u || !toBool_(u.is_active)) problems.push('ผู้อนุมัติของขั้น "' + f.step_name + '" ไม่ได้เป็นผู้ใช้ที่ใช้งานอยู่');
    }
  });
  return problems;
}

function insertApproval_(c, flow, decision, who, comment, rejectReason) {
  return dbInsert_('Approvals', {
    case_id: c.case_id, flow_id: flow ? flow.flow_id : '', step_order: flow ? flow.step_order : 0,
    step_name: flow ? flow.step_name : 'ส่งขออนุมัติ', approver_user_id: who, decision: decision,
    comment: comment || '', reject_reason: rejectReason || '', decided_at: nowIso_()
  }, { note: 'บันทึกผลอนุมัติ ' + decision });
}

/** ถ้าไม่เหลือขั้นรออนุมัติแล้ว → กันงบและเปลี่ยนเป็น Approved คืน true เมื่ออนุมัติครบ */
function finalizeIfComplete_(c, actor) {
  var plan = approvalPlan_(c);
  if (plan.current) return false;
  syncReservation_(c, c.total_amount, 'กันงบเมื่ออนุมัติครบทุกขั้น');
  dbUpdate_('Cases', c.case_id, { status: 'Approved', current_step: 'S2' }, { action: 'APPROVE', note: 'อนุมัติครบทุกขั้น' });
  return true;
}

/** ส่งขออนุมัติ */
function caseSubmit_(ctx, p) {
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'Draft') throw appError_('RULE', 'ส่งขออนุมัติได้เฉพาะฉบับร่าง (แฟ้มนี้อยู่ในสถานะ ' + c.status + ')');
    if (!canEditDraft_(ctx, c)) throw appError_('FORBIDDEN', 'เฉพาะผู้ขอหรือเจ้าหน้าที่พัสดุเท่านั้นที่ส่งขออนุมัติได้');
    var items = caseItems_(c.case_id);
    var problems = submitProblems_(ctx, c, items, caseTerms_(c.case_id));
    if (problems.length) throw appError_('VALIDATION', 'ส่งขออนุมัติไม่ได้: ' + problems[0] + (problems.length > 1 ? ' (และอีก ' + (problems.length - 1) + ' ข้อ)' : ''), { problems: problems });

    var plan = approvalPlan_(c);
    var comment = ctx.email === c.requester_user_id ? 'ส่งขออนุมัติ' : 'ส่งขออนุมัติ (ยื่นแทนผู้ขอ)';
    // ขั้น "ผู้ขอ" ที่อยู่ต้นลำดับถือว่าอนุมัติเมื่อส่ง
    var i = 0;
    while (i < plan.flows.length && plan.flows[i].approver_type === 'REQUESTER') {
      insertApproval_(c, plan.flows[i], 'APPROVED', ctx.email, comment, '');
      i++;
    }
    if (i === 0) insertApproval_(c, null, 'APPROVED', ctx.email, comment, '');
    setCaseDate_(c.case_id, 'APPROVE', todayIso_());
    dbUpdate_('Cases', c.case_id, { status: 'Pending Approval', current_step: 'S2' }, { note: 'ส่งขออนุมัติ' });
    queueAudit_('UPDATE', 'Cases', c.case_id, null, { submitted_by: ctx.email }, 'ส่งขออนุมัติ');
    var fresh = caseRow_(c.case_id);
    finalizeIfComplete_(fresh, ctx.email);
    return caseDetail_(ctx, c.case_id);
  });
}

/** ผู้อนุมัติตัดสินใจขั้นปัจจุบัน: APPROVED | REJECTED | RETURNED */
function caseDecide_(ctx, p) {
  var decision = String(p.decision || '');
  if (ENUMS.decision.indexOf(decision) < 0) throw appError_('VALIDATION', 'ผลการพิจารณาไม่ถูกต้อง');
  var comment = String(p.comment || '').trim();
  var reason = String(p.reject_reason || '').trim();
  if (comment.length > DB_MAX_LONGTEXT || reason.length > DB_MAX_LONGTEXT) throw appError_('VALIDATION', 'ข้อความยาวเกินไป');
  if (decision === 'REJECTED' && reason.length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลที่ไม่อนุมัติ');
  if (decision === 'RETURNED' && comment.length < 3) throw appError_('VALIDATION', 'ต้องระบุสิ่งที่ให้แก้ไขเมื่อส่งกลับ');
  if (comment.charAt(0) === '=' || reason.charAt(0) === '=') throw appError_('VALIDATION', 'ข้อความห้ามขึ้นต้นด้วย =');

  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    var el = approvalEligibility_(ctx, c);
    if (!el.ok) throw appError_('FORBIDDEN', el.reason);
    var flow = el.flow;
    if (decision === 'APPROVED') {
      // เขียนประวัติหลังตรวจงบ: ถ้าเป็นขั้นสุดท้ายต้องกันงบได้ก่อน มิฉะนั้นไม่บันทึกอะไร
      var plan = approvalPlan_(c);
      var isLast = !plan.hasMoreAfterCurrent;
      if (isLast) syncReservation_(c, c.total_amount, 'กันงบเมื่ออนุมัติครบทุกขั้น');
      insertApproval_(c, flow, 'APPROVED', ctx.email, comment, '');
      queueAudit_('APPROVE', 'Cases', c.case_id, null, { step: flow.step_name, by: ctx.email }, comment);
      if (isLast) dbUpdate_('Cases', c.case_id, { status: 'Approved', current_step: 'S2' }, { note: 'อนุมัติครบทุกขั้น' });
    } else if (decision === 'REJECTED') {
      insertApproval_(c, flow, 'REJECTED', ctx.email, comment, reason);
      dbUpdate_('Cases', c.case_id, { status: 'Rejected', current_step: 'S2' }, { action: 'REJECT', note: 'ไม่อนุมัติที่ขั้น ' + flow.step_name });
    } else {
      insertApproval_(c, flow, 'RETURNED', ctx.email, comment, '');
      dbUpdate_('Cases', c.case_id, { status: 'Draft', current_step: 'S1' }, { note: 'ส่งกลับแก้ไขที่ขั้น ' + flow.step_name });
    }
    return caseDetail_(ctx, c.case_id);
  });
}

// ---------- ยกเลิก / คัดลอก / ลบ ----------

function caseHasInspections_(caseId) {
  return dbList_('Inspections', { where: function (r) { return r.case_id === caseId; } }).length > 0;
}

function activeOrderOf_(caseId) {
  return dbList_('Orders', { where: function (o) { return o.case_id === caseId && o.status !== 'CANCELLED'; } })[0] || null;
}

function caseCancel_(ctx, p) {
  var reason = String(p.reason || '').trim();
  if (reason.length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลที่ยกเลิก');
  if (reason.length > DB_MAX_LONGTEXT || reason.charAt(0) === '=') throw appError_('VALIDATION', 'เหตุผลไม่ถูกต้อง');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (['Draft', 'Pending Approval', 'Approved', 'In Progress'].indexOf(c.status) < 0) {
      throw appError_('RULE', 'ยกเลิกไม่ได้ เพราะแฟ้มนี้อยู่ในสถานะ ' + c.status);
    }
    var early = c.status === 'Draft' || c.status === 'Pending Approval';
    var isOwner = c.requester_user_id === ctx.email && can_(ctx, 'cases', 'edit');
    if (!(isCaseManager_(ctx) || (early && isOwner))) throw appError_('FORBIDDEN', 'คุณไม่มีสิทธิ์ยกเลิกแฟ้มงานนี้ในสถานะนี้');
    if (caseHasInspections_(c.case_id)) throw appError_('RULE', 'มีการตรวจรับแล้ว ยกเลิกแฟ้มงานไม่ได้ (ต้องจัดการการตรวจรับก่อน)');

    var ord = activeOrderOf_(c.case_id);
    if (ord) dbUpdate_('Orders', ord.order_id, { status: 'CANCELLED' }, { note: 'ยกเลิกตามแฟ้มงาน ' + c.case_id });
    var held = reservedNetForCase_(c.case_id);
    if (held > 0) syncReservation_(c, 0, 'คืนยอดกันงบ เพราะยกเลิกแฟ้มงาน');
    dbUpdate_('Cases', c.case_id, { status: 'Cancelled', cancel_reason: reason }, { note: 'ยกเลิกแฟ้มงาน: ' + reason });
    return caseDetail_(ctx, c.case_id);
  });
}

/** คัดลอกเป็นฉบับร่างใหม่ (รายการ+เงื่อนไข) ไม่คัดลอกวันที่ กรรมการ ใบเสนอราคา ผลอนุมัติ */
function caseCopy_(ctx, p) {
  requireCan_(ctx, 'cases', 'add');
  var src = loadCaseFor_(ctx, p.case_id);
  var terms = caseTerms_(src.case_id) || {};
  var items = caseItems_(src.case_id);
  var activity = src.activity_id ? dbGet_('Activities', src.activity_id) : null;
  var usableActivity = activity && toBool_(activity.is_active);
  return caseSave_(ctx, {
    case: {
      case_type: src.case_type, title: src.title, purpose: src.purpose,
      activity_id: usableActivity ? src.activity_id : '', method_id: src.method_id,
      department: src.department, price_source: src.price_source, reference_price: src.reference_price, note: ''
    },
    items: items.map(function (i) { return { description: i.description, spec: i.spec, quantity: i.quantity, unit: i.unit, unit_price: i.unit_price, note: i.note }; }),
    terms: terms
  });
}

/** ลบถาวรแบบซ่อน: เฉพาะฉบับร่าง/ยกเลิก ที่ไม่เคยมีประวัติอนุมัติหรือใบสั่ง */
function caseDelete_(ctx, p) {
  requireCan_(ctx, 'cases', 'delete');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'Draft' && c.status !== 'Cancelled') throw appError_('RULE', 'ลบได้เฉพาะฉบับร่างหรือแฟ้มที่ยกเลิกแล้ว');
    if (caseApprovals_(c.case_id).length) throw appError_('RULE', 'แฟ้มนี้มีประวัติการอนุมัติ ลบไม่ได้ (ให้ใช้ "ยกเลิก" แทน เพื่อเก็บหลักฐาน)');
    if (dbList_('Orders', { where: function (o) { return o.case_id === c.case_id; } }).length) throw appError_('RULE', 'แฟ้มนี้มีใบสั่ง ลบไม่ได้');
    if (dbList_('BudgetTransactions', { where: function (t) { return t.case_id === c.case_id; } }).length) throw appError_('RULE', 'แฟ้มนี้มีรายการเคลื่อนไหวงบ ลบไม่ได้');
    var memberIds = {};
    dbList_('Committees', { where: function (m) { return m.case_id === c.case_id; } }).forEach(function (cm) { memberIds[cm.committee_id] = true; });
    dbList_('CommitteeMembers', { where: function (m) { return memberIds[m.committee_id]; } }).forEach(function (m) { dbSoftDelete_('CommitteeMembers', m.cm_id, { note: 'ลบแฟ้ม ' + c.case_id }); });
    Object.keys(memberIds).forEach(function (id) { dbSoftDelete_('Committees', id, { note: 'ลบแฟ้ม ' + c.case_id }); });
    dbList_('Quotations', { where: function (q) { return q.case_id === c.case_id; } }).forEach(function (q) { dbSoftDelete_('Quotations', q.quote_id, { note: 'ลบแฟ้ม ' + c.case_id }); });
    dbList_('CaseItems', { where: function (i) { return i.case_id === c.case_id; } }).forEach(function (i) { dbSoftDelete_('CaseItems', i.item_id, { note: 'ลบแฟ้ม ' + c.case_id }); });
    dbList_('CaseDates', { where: function (d) { return d.case_id === c.case_id; } }).forEach(function (d) { dbSoftDelete_('CaseDates', { case_id: d.case_id, date_key: d.date_key }, { note: 'ลบแฟ้ม ' + c.case_id }); });
    if (caseTerms_(c.case_id)) dbSoftDelete_('CaseTerms', c.case_id, { note: 'ลบแฟ้ม ' + c.case_id });
    dbSoftDelete_('Cases', c.case_id, { note: 'ลบแฟ้มงาน' });
    return { deleted: c.case_id };
  });
}

// ---------- รายการ / รายละเอียด ----------

function caseSummary_(c, lookups) {
  var act = c.activity_id ? lookups.activities[c.activity_id] : null;
  return {
    case_id: c.case_id, fy_id: c.fy_id, case_type: c.case_type, title: c.title, status: c.status, current_step: c.current_step,
    total_amount: c.total_amount, requester_user_id: c.requester_user_id, requester_name: c.requester_name || lookups.users[c.requester_user_id] || c.requester_user_id,
    department: c.department, activity_id: c.activity_id, activity_name: act ? act.name_th : '',
    method_id: c.method_id, method_name: lookups.methods[c.method_id] || '',
    vendor_id: c.vendor_id, vendor_name: c.vendor_id ? (lookups.vendors[c.vendor_id] || '') : '',
    created_at: c.created_at, updated_at: c.updated_at
  };
}

function caseLookups_() {
  var l = { users: {}, activities: {}, methods: {}, vendors: {} };
  dbList_('Users').forEach(function (u) { l.users[u.user_id] = u.display_name; });
  dbList_('Activities', { includeDeleted: true }).forEach(function (a) { l.activities[a.activity_id] = a; });
  dbList_('ProcurementMethods', { includeDeleted: true }).forEach(function (m) { l.methods[m.method_id] = m.name_th; });
  dbList_('Vendors', { includeDeleted: true }).forEach(function (v) { l.vendors[v.vendor_id] = v.name; });
  return l;
}

/** รายการแฟ้มงานที่ผู้ใช้เห็นได้ (กรองตามปีงบ/สถานะ/ประเภท/ข้อความ/ของฉัน) */
function caseList_(ctx, p) {
  requireCan_(ctx, 'cases', 'view');
  var lookups = caseLookups_();
  var q = String(p.q || '').trim().toLowerCase();
  var statuses = Array.isArray(p.status) ? p.status : (p.status ? [p.status] : null);
  var rows = dbList_('Cases', { where: function (c) {
    if (p.fy_id && c.fy_id !== p.fy_id) return false;
    if (statuses && statuses.indexOf(c.status) < 0) return false;
    if (p.case_type && c.case_type !== p.case_type) return false;
    if (p.mine && c.requester_user_id !== ctx.email) return false;
    if (!canSeeCase_(ctx, c)) return false;
    if (q) {
      var hay = (c.case_id + ' ' + c.title + ' ' + (c.requester_name || lookups.users[c.requester_user_id] || '') + ' ' + (c.vendor_id ? lookups.vendors[c.vendor_id] || '' : '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  } });
  rows.sort(function (a, b) { return a.case_id < b.case_id ? 1 : (a.case_id > b.case_id ? -1 : 0); });
  var total = rows.length;
  return { total: total, rows: rows.slice(0, 1000).map(function (c) { return caseSummary_(c, lookups); }) };
}

/** แฟ้มที่รอ "ฉัน" อนุมัติ */
function approvalQueue_(ctx) {
  if (!can_(ctx, 'cases', 'view')) return { total: 0, rows: [] };
  var lookups = caseLookups_();
  var rows = dbList_('Cases', { where: function (c) { return c.status === 'Pending Approval' && approvalEligibility_(ctx, c).ok; } });
  rows.sort(function (a, b) { return a.case_id < b.case_id ? -1 : 1; });
  return { total: rows.length, rows: rows.map(function (c) {
    var s = caseSummary_(c, lookups);
    var f = approvalPlan_(c).current;
    s.waiting_step = f ? f.step_name : '';
    return s;
  }) };
}

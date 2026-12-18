/**
 * desktop/LocalMode.js — โหมดคนเดียว/ออฟไลน์ (โหลดต่อท้ายไฟล์ server/*.gs ทั้งหมด)
 * ไม่แก้ตรรกะเดิม แต่ "ทับ" ฟังก์ชันเฉพาะจุดเพื่อ:
 *   1) ไม่มี Login — ใช้ผู้ใช้ในเครื่อง (ผู้ดูแลระบบ) เสมอ
 *   2) ขั้นอนุมัติเป็นการ "บันทึกผล" ที่ลงนามบนกระดาษ: ระบุชื่อผู้อนุมัติและวันที่ตามเอกสาร
 *   3) ไม่บังคับให้ผู้อนุมัติแต่ละขั้นเป็นผู้ใช้ในระบบ
 * ใช้เฉพาะในโปรแกรมออฟไลน์ ไม่ถูกนำไปใส่ใน Google Apps Script
 */
var LOCAL_MODE_ = true;
var LOCAL_APPROVAL_INFO_ = null;

/** ผู้ใช้เดียวของเครื่อง */
authSession_ = function () {
  var ctx = buildAuthCtx_(Session.getEffectiveUser().getEmail());
  // คนเดียวใช้ทุกเมนู: เปิดสิทธิ์ทุกโมดูล (รวมโมดูลที่เพิ่มภายหลัง ซึ่งข้อมูลเก่าไม่มีแถวสิทธิ์)
  ['inspections', 'payments', 'stock', 'assets', 'templates', 'reports'].forEach(function (m) {
    ctx.perms[m] = { view: true, add: true, edit: true, 'delete': true, approve: true, print: true, scope: 'ALL' };
  });
  return ctx;
};

/** ใครก็บันทึกผลอนุมัติขั้นปัจจุบันได้ (เพราะผู้ใช้คนเดียวบันทึกแทนผู้อนุมัติที่ลงนามบนกระดาษ) */
approvalEligibility_ = function (ctx, c) {
  if (c.status !== 'Pending Approval') return { ok: false, reason: 'แฟ้มนี้ไม่ได้อยู่ระหว่างรออนุมัติ' };
  var f = approvalPlan_(c).current;
  if (!f) return { ok: false, reason: 'ไม่มีขั้นอนุมัติที่รออยู่' };
  return { ok: true, flow: f };
};

/** ตัดข้อตรวจที่ว่าผู้อนุมัติแต่ละขั้นต้องเป็นผู้ใช้ในระบบ (ผู้ใช้เดียวไม่มีผู้อนุมัติเป็นบัญชีแยก) */
var submitProblemsAll_ = submitProblems_;
submitProblems_ = function (ctx, c, items, terms) {
  return submitProblemsAll_(ctx, c, items, terms).filter(function (m) {
    return !/ยังไม่ได้กำหนดผู้อนุมัติ|ไม่ได้เป็นผู้ใช้ที่ใช้งานอยู่|อ้างบทบาทที่ไม่มีอยู่/.test(m);
  });
};

/** รายการ "ต้องทำ" ที่เกี่ยวกับผู้ใช้/รหัสผ่าน/ผู้อนุมัติที่เป็นบัญชี ไม่ใช้ในโหมดคนเดียว */
var computeSetupTodoAll_ = computeSetupTodo_;
computeSetupTodo_ = function (ss) {
  return computeSetupTodoAll_(ss).filter(function (t) {
    return !/ยังไม่มีชื่อผู้ใช้\/รหัสผ่าน|เพิ่มผู้ใช้ที่ทำหน้าที่|กำหนดผู้อนุมัติของขั้น/.test(t.text);
  });
};

/** บันทึกผลอนุมัติ: ต้องระบุชื่อผู้อนุมัติ วันที่ตามเอกสารเว้นว่างได้ (ใช้วันนี้) */
var caseDecideAll_ = caseDecide_;
caseDecide_ = function (ctx, p) {
  var name = String((p && p.approver_name) || '').trim();
  if (!name) throw appError_('VALIDATION', 'กรุณาระบุชื่อผู้อนุมัติ (ผู้ที่ลงนามในเอกสาร)', { fields: { approver_name: 'จำเป็นต้องกรอก' } });
  if (name.length > DB_MAX_TEXT || name.charAt(0) === '=') throw appError_('VALIDATION', 'ชื่อผู้อนุมัติไม่ถูกต้อง', { fields: { approver_name: 'ไม่ถูกต้อง' } });
  var date = String((p && p.decision_date) || '').trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw appError_('VALIDATION', 'วันที่ไม่ถูกต้อง', { fields: { decision_date: 'รูปแบบ ปปปป-ดด-วว' } });
  if (date && !isRealDate_(date)) throw appError_('VALIDATION', 'วันที่ไม่ถูกต้อง', { fields: { decision_date: 'ไม่มีวันที่นี้จริง' } });
  LOCAL_APPROVAL_INFO_ = { name: name, date: date };
  try { return caseDecideAll_(ctx, p); } finally { LOCAL_APPROVAL_INFO_ = null; }
};

insertApproval_ = function (c, flow, decision, who, comment, rejectReason) {
  var info = LOCAL_APPROVAL_INFO_ || {};
  return dbInsert_('Approvals', {
    case_id: c.case_id, flow_id: flow ? flow.flow_id : '', step_order: flow ? flow.step_order : 0,
    step_name: flow ? flow.step_name : 'ส่งขออนุมัติ', approver_user_id: who,
    approver_name: info.name || (flow ? '' : (c.requester_name || '')), decision_date: info.date || '',
    decision: decision, comment: comment || '', reject_reason: rejectReason || '', decided_at: nowIso_()
  }, { note: 'บันทึกผลอนุมัติ ' + decision });
};

/* ---------- โลโก้: เก็บในข้อมูลของโปรแกรม (ไม่ใช้ Drive) ---------- */
var LOGO_PROP_ = 'LOGO_DATAURL';
logoDataUrl_ = function () { return PropertiesService.getScriptProperties().getProperty(LOGO_PROP_) || null; };
logoSet_ = function (ctx, p) {
  requireCan_(ctx, 'settings', 'edit');
  var img = parseLogoDataUrl_(p && p.dataUrl);
  PropertiesService.getScriptProperties().setProperty(LOGO_PROP_, 'data:' + img.mime + ';base64,' + img.base64);
  queueAudit_('UPDATE', 'Schools', DEFAULT_SCHOOL_ID, null, { logo: 'เปลี่ยน' }, 'เปลี่ยนโลโก้โรงเรียน');
  return schoolBrand_();
};
logoDelete_ = function (ctx) {
  requireCan_(ctx, 'settings', 'edit');
  if (!PropertiesService.getScriptProperties().getProperty(LOGO_PROP_)) throw appError_('RULE', 'ยังไม่มีโลโก้');
  PropertiesService.getScriptProperties().deleteProperty(LOGO_PROP_);
  queueAudit_('UPDATE', 'Schools', DEFAULT_SCHOOL_ID, null, { logo: 'ลบ' }, 'ลบโลโก้โรงเรียน');
  return schoolBrand_();
};

/* ---------- สำรองข้อมูล: ตัวโปรแกรมเขียนไฟล์ให้ ส่วนนี้แค่บันทึกว่าสำรองเมื่อไร ---------- */
backupCreate_ = function (ctx) {
  requireCan_(ctx, 'settings', 'edit');
  var at = nowIso_();
  dbRun_(function () {
    metaSet_(getDbSpreadsheet_(), 'last_backup_at', at);
    queueAudit_('BACKUP', 'Meta', 'local', null, { at: at }, 'สำรองข้อมูล');
  });
  return { created_at: at };
};
backupList_ = function (ctx) {
  requireCan_(ctx, 'settings', 'edit');
  return { items: [], total: 0, last_backup_at: metaGet_(getDbSpreadsheet_(), 'last_backup_at') || null, folder_url: '' };
};

/** เริ่มโปรแกรม: สร้าง/อัปเกรดฐานข้อมูลตามโครงสร้างล่าสุด (ไม่ทับข้อมูลเดิม) */
function localBoot_() {
  SYNC_COUNT_SUPPRESS_ = true;   // งานของระบบ (ติดตั้ง/อัปเกรด/ใส่รหัสให้ข้อมูลเดิม) ไม่นับเป็นการแก้ไขของผู้ใช้
  try {
    setupDatabase();
    ensureDatasetId_();
    // แม่แบบเอกสารมาตรฐาน: เพิ่มที่ยังไม่มี/อัปเดตเฉพาะที่ผู้ใช้ยังไม่แก้ (ทำซ้ำได้) ใส่ก่อน syncMigrate_ เพื่อให้ได้รหัสรายระเบียนที่แน่นอน
    SYNC_BOOT_SEED_ = true;
    try { tplSeedDefaults_(); } finally { SYNC_BOOT_SEED_ = false; }
    syncMigrate_();
  } finally { SYNC_COUNT_SUPPRESS_ = false; }
  return { ok: true, schema: SCHEMA_VERSION };
}

/** จุดเรียกเดียวของหน้าจอ */
function localCall_(action, payload) {
  return apiCall('local', action, payload);
}

/* ---------------- ข้อมูลตัวอย่างสำหรับลองใช้ (ข้อมูลสมมติทั้งหมด) ---------------- */
var SAMPLE_FLAG_ = 'SAMPLE_LOADED';

function localSampleApi_(action, payload) {
  var x = apiCall('local', action, payload);
  if (!x.ok) throw new Error(x.message || ('เรียก ' + action + ' ไม่สำเร็จ'));
  return x.data;
}

/** สร้างข้อมูลตัวอย่าง: โครงการ กิจกรรม ผู้ขาย และแฟ้มงาน 2 งาน (อนุมัติแล้ว 1, ฉบับร่าง 1) */
function localSampleLoad_() {
  if (dbList_('Cases').length) throw appError_('RULE', 'มีแฟ้มงานอยู่แล้ว จึงไม่โหลดข้อมูลตัวอย่าง (ข้อมูลตัวอย่างใช้ได้เฉพาะตอนยังไม่มีงานจริง)');
  if (PropertiesService.getScriptProperties().getProperty(SAMPLE_FLAG_)) throw appError_('RULE', 'โหลดข้อมูลตัวอย่างไว้แล้ว');
  var a = localSampleApi_;
  var fy = (dbList_('FiscalYears').filter(function (f) { return toBool_(f.is_current); })[0] || dbList_('FiscalYears')[0]).fy_id;
  var src = dbList_('BudgetSources')[0];
  var proj = a('resource.create', { resource: 'projects', data: { fy_id: fy, name_th: 'ตัวอย่าง: โครงการพัฒนาการเรียนการสอน' } });
  var act = a('resource.create', { resource: 'activities', data: { project_id: proj.project_id, source_id: src.source_id, name_th: 'ตัวอย่าง: กิจกรรมจัดซื้อวัสดุการเรียน', allocated_amount: 200000 } });
  a('resource.create', { resource: 'vendors', data: { vendor_type: 'COMPANY', name: 'ตัวอย่าง: ร้านเครื่องเขียนสมมติ', phone: '000-000-0000' } });
  var form = a('case.formData');
  var method = form.methods[0].method_id;
  function mk(title, qty, price) {
    return a('case.save', {
      case: { case_type: 'BUY', title: title, purpose: 'ข้อมูลตัวอย่างสำหรับทดลองใช้โปรแกรม', activity_id: act.activity_id, method_id: method, department: 'ฝ่ายวิชาการ (ตัวอย่าง)', requester_name: 'ครูตัวอย่าง ใจดี' },
      items: [{ description: 'กระดาษ A4 (ตัวอย่าง)', quantity: qty, unit: 'รีม', unit_price: price }], terms: {}
    });
  }
  var c1 = mk('ตัวอย่าง: ซื้อกระดาษถ่ายเอกสาร', 20, 120).case;
  localSampleApi_('case.submit', { case_id: c1.case_id });
  ['ผู้อนุมัติตัวอย่าง 1', 'ผู้อนุมัติตัวอย่าง 2', 'ผู้อนุมัติตัวอย่าง 3', 'ผู้อนุมัติตัวอย่าง 4'].forEach(function (n) {
    var cur = localSampleApi_('case.get', { case_id: c1.case_id }).case;
    if (cur.status === 'Pending Approval') localSampleApi_('case.decide', { case_id: c1.case_id, decision: 'APPROVED', approver_name: n });
  });
  mk('ตัวอย่าง: ซื้อหมึกพิมพ์ (ฉบับร่าง)', 4, 650);
  PropertiesService.getScriptProperties().setProperty(SAMPLE_FLAG_, '1');
  return { loaded: true };
}

API_ROUTES_['sample.status'] = function (ctx) { return { loaded: !!PropertiesService.getScriptProperties().getProperty(SAMPLE_FLAG_) }; };
API_ROUTES_['sample.load'] = function (ctx) { requireCan_(ctx, 'settings', 'edit'); return localSampleLoad_(); };

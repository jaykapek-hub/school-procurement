/**
 * Schema.gs  (server/Schema.gs)
 * นิยามโครงสร้างฐานข้อมูลทั้งหมด (1 ตาราง = 1 ชีต) — เป็นข้อมูลล้วน ไม่แตะ Spreadsheet
 * Phase 2: ฐานข้อมูล   อ้างอิงการออกแบบ: Phase1-System-Design.md หัวข้อ 4
 *
 * กติกาสำคัญ
 *  - โปรแกรมต้องอ่าน/เขียนชีตโดย "ชื่อคอลัมน์ในแถวหัวตาราง" เสมอ ไม่ใช้ลำดับคอลัมน์
 *  - Google Sheets ไม่บังคับ FK/Unique ให้ → ชั้น Db.gs (Phase 3) ต้องตรวจจาก Schema นี้ก่อนบันทึก
 *  - ลบข้อมูล = ตั้ง is_deleted = TRUE (ไม่ลบแถวจริง)
 *  - วันที่เก็บเป็นข้อความ ISO (yyyy-MM-dd) และเวลาเป็น ISO พร้อมโซนเวลา เพื่อไม่ให้ชีตแปลงค่าเอง
 *  - ปีทั้งหมดเป็น พ.ศ.
 *
 * ยอดคงเหลืองบกิจกรรม (คำนวณ ไม่เก็บซ้ำ):
 *   คงเหลือ = Activities.allocated_amount + Σ ADJUST − Σ RESERVE + Σ RELEASE_RESERVE − Σ SPEND + Σ REFUND
 *   (BudgetTransactions เป็น append-only: แก้ผิดด้วยการเพิ่มรายการกลับรายการ ไม่แก้แถวเดิม)
 */

var SCHEMA_VERSION = 9;
var DEFAULT_SCHOOL_ID = 'SCH-001';

/** ชนิดข้อมูลที่ใช้ได้ */
var COLUMN_TYPES = ['id', 'text', 'longtext', 'int', 'number', 'money', 'bool', 'date', 'datetime', 'enum', 'email', 'json'];

/** ค่ารายการ (enum) ที่ใช้ร่วมกัน */
var ENUMS = {
  caseType: ['BUY', 'HIRE'],
  caseTypeOrAll: ['ALL', 'BUY', 'HIRE'],
  caseStatus: ['Draft', 'Submitted', 'Pending Approval', 'Approved', 'Rejected', 'In Progress', 'Completed', 'Cancelled'],
  step: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12', 'S13'],
  dateKey: ['REQ_START', 'APPROVE', 'TOR_ORDER', 'CONCUR', 'REPORT', 'QUOTE', 'RESULT', 'WINNER_ANNOUNCE',
    'ANNOUNCE_REQ', 'INSPECT_ORDER', 'ORDER', 'DUE', 'DELIVERY', 'INSPECT_REPORT', 'PAYMENT_REQ', 'PAID'],
  vendorType: ['PERSON', 'COMPANY'],
  committeeType: ['TOR', 'INSPECT'],
  committeeRole: ['CHAIR', 'MEMBER', 'MEMBER_SECRETARY'],
  decision: ['APPROVED', 'REJECTED', 'RETURNED'],
  approverType: ['REQUESTER', 'ROLE', 'USER'],
  orderStatus: ['OPEN', 'PARTIAL', 'CLOSED', 'CANCELLED'],
  inspectionResult: ['PENDING', 'FULL', 'PARTIAL', 'FAILED', 'WAIT_FIX', 'DONE'],
  itemResult: ['PASS', 'PARTIAL', 'FAIL'],
  paymentStatus: ['DRAFT', 'REQUESTED', 'APPROVED', 'PAID', 'CANCELLED'],
  stockMove: ['RECEIVE', 'ISSUE', 'ADJUST'],
  assetStatus: ['IN_USE', 'DAMAGED', 'PENDING_CHECK', 'DISPOSED'],
  checkResult: ['FOUND', 'MISSING', 'DAMAGED'],
  budgetTxn: ['ADJUST', 'RESERVE', 'RELEASE_RESERVE', 'SPEND', 'REFUND'],
  attachmentKind: ['QUOTE', 'SPEC', 'DELIVERY_NOTE', 'INVOICE', 'PHOTO', 'OTHER'],
  vatMode: ['SEPARATE', 'INCLUSIVE'],
  settingType: ['string', 'number', 'bool', 'enum', 'json'],
  scope: ['ALL', 'OWN', 'COMMITTEE'],
  yearType: ['FISCAL', 'CALENDAR'],
  resetPolicy: ['YEARLY', 'NEVER'],
  docSource: ['EXCEL_REF', 'PROJECT_SPEC'],
  docKind: ['DOCUMENT', 'REPORT'],
  docStatus: ['ISSUED', 'CANCELLED'],
  paper: ['A4'],
  auditAction: ['SETUP', 'CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'APPROVE', 'REJECT', 'PRINT', 'LOGIN',
    'EXPORT', 'BACKUP', 'RESTORE_BACKUP', 'SETTING_CHANGE', 'NUMBER_ISSUED'],
  dutyCode: ['DIRECTOR', 'DEPUTY_DIRECTOR', 'HEAD_OFFICER', 'PROCUREMENT_OFFICER', 'FINANCE_OFFICER'],
  module: ['dashboard', 'budget', 'cases', 'procure', 'vendors', 'vendor_bank', 'orders', 'inspections',
    'payments', 'stock', 'templates', 'settings', 'users', 'audit']
};

/** ขั้นตอนของแฟ้มงาน (ใช้แสดงผล/จัดกลุ่มเอกสาร) */
var STEP_LABELS = {
  S1: 'ขอดำเนินโครงการ', S2: 'ขออนุมัติ', S3: 'แต่งตั้งกรรมการ TOR', S4: 'กำหนดขอบเขต (TOR)',
  S5: 'ขอความเห็นชอบ', S6: 'รายงานขอซื้อ/ขอจ้าง', S7: 'เสนอราคา/ต่อรอง', S8: 'พิจารณาผล/ประกาศ',
  S9: 'แต่งตั้งกรรมการตรวจรับ', S10: 'ใบสั่งซื้อ/ใบสั่งจ้าง', S11: 'ส่งมอบ/ตรวจรับ', S12: 'เบิกจ่าย',
  S13: 'ขึ้นทะเบียนพัสดุ'
};

/** วันที่แต่ละประเภทที่บันทึกในแฟ้มงาน (CaseDates.date_key) พร้อมขั้นตอนที่เกี่ยวข้อง */
var DATE_KEY_INFO = {
  REQ_START: { label: 'วันที่ขอดำเนินโครงการ', step: 'S1' },
  APPROVE: { label: 'วันที่ขออนุมัติ', step: 'S2' },
  TOR_ORDER: { label: 'วันที่คำสั่งแต่งตั้ง TOR', step: 'S3' },
  CONCUR: { label: 'วันที่ขอความเห็นชอบ', step: 'S5' },
  REPORT: { label: 'วันที่รายงานขอซื้อ/ขอจ้าง', step: 'S6' },
  QUOTE: { label: 'วันที่เสนอราคา', step: 'S7' },
  RESULT: { label: 'วันที่รายงานผลพิจารณา', step: 'S8' },
  WINNER_ANNOUNCE: { label: 'วันที่ประกาศผู้ชนะ', step: 'S8' },
  ANNOUNCE_REQ: { label: 'วันที่ขออนุมัติประชาสัมพันธ์ผล', step: 'S8' },
  INSPECT_ORDER: { label: 'วันที่คำสั่งแต่งตั้งกรรมการตรวจรับ', step: 'S9' },
  ORDER: { label: 'วันที่สั่งซื้อ/จ้าง', step: 'S10' },
  DUE: { label: 'วันครบกำหนดส่งมอบ', step: 'S10' },
  DELIVERY: { label: 'วันที่ส่งของ/ตรวจรับ', step: 'S11' },
  INSPECT_REPORT: { label: 'วันที่รายงานผลตรวจรับ', step: 'S11' },
  PAYMENT_REQ: { label: 'วันที่ขออนุมัติจ่ายเงิน', step: 'S12' },
  PAID: { label: 'วันที่เบิกเงิน', step: 'S12' }
};

/** ค่าที่ระบบจะ "จำค่าล่าสุด" ของผู้ใช้ไว้ใน UserPrefs (ใช้เป็นค่าเริ่มต้นในฟอร์มงานใหม่) */
var LAST_USED_PREF_KEYS = [
  'vat_enabled', 'vat_mode', 'vat_rate', 'wht_enabled', 'wht_rate', 'late_fee_percent',
  'delivery_days', 'warranty_days', 'fix_days', 'quote_validity_days',
  'department', 'source_id', 'method_id', 'price_source', 'unit', 'tor_committee', 'inspect_committee',
  'delivery_place'
];

/** สีแท็บชีตตามกลุ่ม */
var GROUP_COLORS = {
  system: '#64748b', budget: '#0ea5e9', procure: '#16a34a', vendor: '#f59e0b',
  finance: '#e11d48', document: '#8b5cf6', audit: '#334155', stock: '#0d9488'
};

/** สร้างนิยามคอลัมน์ */
function col_(name, type, label, opt) {
  var c = { name: name, type: type, label: label };
  if (opt) { for (var k in opt) { if (Object.prototype.hasOwnProperty.call(opt, k)) c[k] = opt[k]; } }
  return c;
}

function enumCol_(name, label, values, opt) {
  var o = { values: values };
  if (opt) { for (var k in opt) { if (Object.prototype.hasOwnProperty.call(opt, k)) o[k] = opt[k]; } }
  return col_(name, 'enum', label, o);
}

/** คอลัมน์ร่วมที่ระบบเติมท้ายตารางให้อัตโนมัติ */
function commonColumns_(mode) {
  if (mode === 'none') return [];
  var base = [
    col_('school_id', 'id', 'รหัสโรงเรียน', { fk: 'Schools.school_id', required: true, defaultValue: DEFAULT_SCHOOL_ID }),
    col_('created_at', 'datetime', 'สร้างเมื่อ'),
    col_('created_by', 'text', 'สร้างโดย')
  ];
  if (mode === 'append') return base;
  return base.concat([
    col_('updated_at', 'datetime', 'แก้ไขเมื่อ'),
    col_('updated_by', 'text', 'แก้ไขโดย'),
    col_('is_deleted', 'bool', 'ลบแล้ว (ซ่อน)', { defaultValue: false })
  ]);
}

/**
 * คอลัมน์ "ตัวระบุรายระเบียน" สำหรับสำรอง/รวมข้อมูลระหว่างเครื่อง (Schema v7)
 * ใส่ให้ทุกตารางที่มีคอลัมน์ร่วม (commonMode full/append) ยกเว้นตารางที่ตั้ง noRecMeta
 *  - record_id: UUID ถาวรของระเบียน   - revision_id: UUID ของฉบับแก้ไขปัจจุบัน   - base_revision_id: ฉบับก่อนหน้าที่แก้ต่อมา
 *  - device_id: เครื่องที่แก้ล่าสุด     - rec_schema_version: เวอร์ชันโครงสร้างตอนบันทึก   - deleted_at: เวลาที่ลบแบบซ่อน
 */
function recMetaColumns_() {
  return [
    col_('record_id', 'text', 'รหัสระเบียน (UUID)'),
    col_('revision_id', 'text', 'รหัสฉบับแก้ไข'),
    col_('base_revision_id', 'text', 'ฉบับที่แก้ต่อจาก'),
    col_('device_id', 'text', 'เครื่องที่แก้ล่าสุด'),
    col_('rec_schema_version', 'int', 'เวอร์ชันโครงสร้างของระเบียน'),
    col_('deleted_at', 'datetime', 'ลบเมื่อ')
  ];
}
var REC_META_NAMES_ = ['record_id', 'revision_id', 'base_revision_id', 'device_id', 'rec_schema_version', 'deleted_at'];

/**
 * รายการตารางทั้งหมด เรียงตามลำดับพึ่งพา (ตารางที่ถูกอ้างอิงมาก่อน)
 * ตัวเลือกของตาราง: name, label, group, pk[], idPrefix, idPerYear, idWidth,
 *   commonMode ('full' | 'append' | 'none'), unique[[col,...]], sensitive, note, cols[]
 */
function buildTables_() {
  var T = [];

  // ---------- ระบบและตั้งค่า ----------
  T.push({
    name: 'Meta', label: 'ข้อมูลระบบภายใน', group: 'system', pk: ['key'], commonMode: 'none',
    note: 'เก็บเวอร์ชัน Schema และตัวนับรหัสระเบียน (idc:...)',
    cols: [
      col_('key', 'text', 'คีย์', { required: true }),
      col_('value', 'text', 'ค่า'),
      col_('updated_at', 'datetime', 'แก้ไขเมื่อ')
    ]
  });

  T.push({
    name: 'Schools', label: 'ข้อมูลโรงเรียน', group: 'system', pk: ['school_id'], commonMode: 'full',
    cols: [
      col_('school_id', 'id', 'รหัสโรงเรียน', { required: true }),
      col_('name_th', 'text', 'ชื่อโรงเรียน', { required: true }),
      col_('name_short', 'text', 'ชื่อย่อ'),
      col_('address', 'longtext', 'ที่อยู่'),
      col_('tax_id', 'text', 'เลขประจำตัวผู้เสียภาษีของโรงเรียน'),
      col_('affiliation', 'text', 'สังกัด'),
      col_('phone', 'text', 'โทรศัพท์'),
      col_('logo_file_id', 'text', 'ไฟล์ตราโรงเรียน (Drive)'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'Roles', label: 'บทบาทผู้ใช้', group: 'system', pk: ['role_id'], commonMode: 'full',
    cols: [
      col_('role_id', 'id', 'รหัสบทบาท', { required: true }),
      col_('name_th', 'text', 'ชื่อบทบาท', { required: true }),
      col_('description', 'longtext', 'คำอธิบาย'),
      col_('is_system', 'bool', 'บทบาทของระบบ (ห้ามลบ)', { defaultValue: false }),
      col_('sort_order', 'int', 'ลำดับแสดง')
    ]
  });

  T.push({
    name: 'Users', label: 'ผู้ใช้งาน', group: 'system', pk: ['user_id'], commonMode: 'full', unique: [['username']],
    note: 'user_id = รหัสอ้างอิงภายในระบบ (ผู้ใช้ใหม่ได้รหัสอัตโนมัติ เช่น u-0001 ผู้ใช้เก่าอาจเป็นอีเมล) เปลี่ยนไม่ได้ เข้าสู่ระบบด้วย username + รหัสผ่าน (เก็บเป็นแฮช) อีเมลเป็นข้อมูลติดต่อ ไม่บังคับ',
    cols: [
      col_('user_id', 'text', 'รหัสผู้ใช้ (ระบบสร้างให้)', { required: true }),
      col_('username', 'text', 'ชื่อผู้ใช้ (ใช้เข้าสู่ระบบ)'),
      col_('display_name', 'text', 'ชื่อ-สกุล (รวมคำนำหน้า)', { required: true }),
      col_('position_title', 'text', 'ตำแหน่ง (ตามที่ใช้ในเอกสาร)'),
      col_('role_id', 'id', 'บทบาท', { fk: 'Roles.role_id', required: true }),
      col_('duty_codes', 'text', 'หน้าที่เฉพาะ (คั่นด้วย ,) เช่น DIRECTOR,HEAD_OFFICER',
        { listOf: ENUMS.dutyCode }),
      col_('phone', 'text', 'โทรศัพท์'),
      col_('email', 'email', 'อีเมล (ไม่บังคับ)'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true }),
      col_('last_login_at', 'datetime', 'เข้าใช้ล่าสุด'),
      col_('password_hash', 'text', 'รหัสผ่าน (แฮช — ห้ามแก้ด้วยมือ)', { secret: true, sensitive: true }),
      col_('password_changed_at', 'datetime', 'ตั้ง/เปลี่ยนรหัสผ่านล่าสุด'),
      col_('must_change_password', 'bool', 'ต้องเปลี่ยนรหัสผ่านเมื่อเข้าครั้งถัดไป')
    ]
  });

  T.push({
    name: 'Signatories', label: 'ผู้ลงนามในเอกสาร', group: 'system', pk: ['signatory_id'], commonMode: 'full',
    idPrefix: 'SG', idWidth: 2, unique: [['sign_key']],
    note: 'ชื่อและตำแหน่งที่พิมพ์ท้ายเอกสาร (Phase 5 ดึงไปใช้) sign_key ตรงกับ duty_codes ของผู้ใช้',
    cols: [
      col_('signatory_id', 'id', 'รหัส', { required: true }),
      enumCol_('sign_key', 'หน้าที่ผู้ลงนาม', ENUMS.dutyCode, { required: true }),
      col_('position_title', 'text', 'ตำแหน่งที่พิมพ์ในเอกสาร', { required: true }),
      col_('prefix', 'text', 'คำนำหน้า (นาย/นาง/นางสาว/ยศ ฯลฯ)'),
      col_('full_name', 'text', 'ชื่อ-สกุล (ไม่รวมคำนำหน้า)'),
      col_('user_id', 'text', 'ผู้ใช้ในระบบ (ถ้ามี)', { fk: 'Users.user_id' }),
      col_('sort_order', 'int', 'ลำดับแสดง'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Permissions', label: 'สิทธิ์ตามบทบาท', group: 'system', pk: ['role_id', 'module'], commonMode: 'full',
    cols: [
      col_('role_id', 'id', 'บทบาท', { fk: 'Roles.role_id', required: true }),
      enumCol_('module', 'โมดูล', ENUMS.module, { required: true }),
      col_('can_view', 'bool', 'ดู', { defaultValue: false }),
      col_('can_add', 'bool', 'เพิ่ม', { defaultValue: false }),
      col_('can_edit', 'bool', 'แก้ไข', { defaultValue: false }),
      col_('can_delete', 'bool', 'ลบ (ซ่อน)', { defaultValue: false }),
      col_('can_approve', 'bool', 'อนุมัติ', { defaultValue: false }),
      col_('can_print', 'bool', 'พิมพ์', { defaultValue: false }),
      enumCol_('scope', 'ขอบเขตข้อมูล', ENUMS.scope, { required: true, defaultValue: 'ALL' })
    ]
  });

  T.push({
    name: 'Settings', label: 'ตั้งค่าระบบ', group: 'system', pk: ['key'], commonMode: 'full',
    note: 'is_legal = ค่าที่อิงกฎหมาย/ระเบียบ ต้องให้ผู้มีหน้าที่ตรวจและยืนยัน (verified) ก่อนใช้คำนวณ',
    cols: [
      col_('key', 'text', 'คีย์', { required: true }),
      col_('value', 'text', 'ค่า'),
      enumCol_('value_type', 'ชนิดค่า', ENUMS.settingType, { required: true, defaultValue: 'string' }),
      col_('group', 'text', 'กลุ่ม'),
      col_('label_th', 'text', 'คำอธิบาย', { required: true }),
      col_('is_legal', 'bool', 'เป็นค่าตามกฎหมาย/ระเบียบ', { defaultValue: false }),
      col_('verified', 'bool', 'ยืนยันความถูกต้องแล้ว', { defaultValue: false }),
      col_('verified_by', 'text', 'ผู้ยืนยัน'),
      col_('verified_at', 'datetime', 'วันที่ยืนยัน'),
      col_('note', 'longtext', 'หมายเหตุ/แหล่งอ้างอิง')
    ]
  });

  T.push({
    name: 'UserPrefs', label: 'ค่าที่ผู้ใช้เลือกล่าสุด', group: 'system', pk: ['user_id', 'pref_key'], commonMode: 'full',
    cols: [
      col_('user_id', 'text', 'ผู้ใช้', { fk: 'Users.user_id', required: true }),
      col_('pref_key', 'text', 'คีย์', { required: true }),
      col_('pref_value', 'text', 'ค่า')
    ]
  });

  T.push({
    name: 'FiscalYears', label: 'ปีงบประมาณ', group: 'budget', pk: ['fy_id'], commonMode: 'full', unique: [['be_year']],
    cols: [
      col_('fy_id', 'id', 'รหัสปีงบประมาณ', { required: true }),
      col_('be_year', 'int', 'ปี พ.ศ.', { required: true }),
      col_('start_date', 'date', 'วันเริ่ม', { required: true }),
      col_('end_date', 'date', 'วันสิ้นสุด', { required: true }),
      col_('is_current', 'bool', 'ปีปัจจุบัน', { defaultValue: false }),
      col_('is_closed', 'bool', 'ปิดปีแล้ว', { defaultValue: false })
    ]
  });

  T.push({
    name: 'DocSequences', label: 'ชุดเลขที่เอกสาร', group: 'document', pk: ['seq_id'], commonMode: 'full',
    note: 'รูปแบบ format ใช้ {prefix} {seq} {year}',
    cols: [
      col_('seq_id', 'id', 'รหัสชุดเลข', { required: true }),
      col_('name_th', 'text', 'ชื่อชุดเลข', { required: true }),
      col_('prefix', 'text', 'คำนำหน้า'),
      col_('format', 'text', 'รูปแบบ', { required: true, defaultValue: '{seq}/{year}' }),
      enumCol_('year_type', 'ปีที่ใช้', ENUMS.yearType, { required: true, defaultValue: 'FISCAL' }),
      col_('year_digits', 'int', 'จำนวนหลักของปี (2 หรือ 4)', { required: true, defaultValue: 4 }),
      col_('pad_width', 'int', 'เติมศูนย์ให้ครบ (0 = ไม่เติม)', { defaultValue: 0 }),
      enumCol_('reset_policy', 'การเริ่มนับใหม่', ENUMS.resetPolicy, { required: true, defaultValue: 'YEARLY' }),
      col_('start_number', 'int', 'เลขเริ่มต้น', { required: true, defaultValue: 1 }),
      col_('current_year', 'int', 'ปีของเลขล่าสุด'),
      col_('last_number', 'int', 'เลขล่าสุดที่ออกแล้ว', { defaultValue: 0 }),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'AuditLog', label: 'ประวัติการใช้งาน (Audit Log)', group: 'audit', pk: ['log_id'], commonMode: 'none',
    idPrefix: 'LOG', idWidth: 6, note: 'เพิ่มอย่างเดียว ห้ามแก้/ลบ',
    cols: [
      col_('log_id', 'id', 'รหัสบันทึก', { required: true }),
      col_('at', 'datetime', 'เวลา', { required: true }),
      col_('user_id', 'text', 'ผู้ใช้'),
      enumCol_('action', 'การกระทำ', ENUMS.auditAction, { required: true }),
      col_('table_name', 'text', 'ตาราง'),
      col_('record_id', 'text', 'รหัสระเบียน'),
      col_('old_json', 'json', 'ค่าเดิม'),
      col_('new_json', 'json', 'ค่าใหม่'),
      col_('note', 'longtext', 'หมายเหตุ'),
      col_('school_id', 'id', 'รหัสโรงเรียน', { fk: 'Schools.school_id', defaultValue: DEFAULT_SCHOOL_ID })
    ]
  });

  T.push({
    name: 'RevisionIndex', label: 'ดัชนีฉบับแก้ไขของระเบียน (ใช้รวมข้อมูลระหว่างเครื่อง)', group: 'audit', pk: ['revision_id'], commonMode: 'none',
    note: 'เพิ่มอย่างเดียว ห้ามแก้/ลบ เก็บสายฉบับแก้ไข (revision → base) ไม่ใช่เวลา เพื่อตัดสินว่าฉบับไหนต่อยอดจากฉบับไหน',
    cols: [
      col_('revision_id', 'text', 'รหัสฉบับแก้ไข', { required: true }),
      col_('record_id', 'text', 'รหัสระเบียน', { required: true }),
      col_('table_name', 'text', 'ตาราง', { required: true }),
      col_('base_revision_id', 'text', 'ฉบับที่แก้ต่อจาก'),
      col_('device_id', 'text', 'เครื่อง'),
      col_('changed_at', 'datetime', 'เวลา (แสดงประกอบ ไม่ใช้ตัดสิน)'),
      col_('content_hash', 'text', 'แฮชเนื้อหา'),
      col_('reason', 'text', 'สาเหตุ (create/update/delete/restore/migrate/reconcile/merge/resolve-*)'),
      col_('merged_from_revision_id', 'text', 'รวมมาจากฉบับ (กรณีตัดสินข้อขัดแย้ง/รวมข้อมูล)'),
      col_('operation_id', 'text', 'รหัสปฏิบัติการรวมข้อมูล')
    ]
  });

  T.push({
    name: 'SyncConflicts', label: 'ข้อขัดแย้งข้อมูลจากการรวมระหว่างเครื่อง', group: 'audit', pk: ['conflict_id'], commonMode: 'none',
    idPrefix: 'CF', idWidth: 5, note: 'เก็บทั้งสองฉบับไว้ ไม่ลบ ผู้ใช้เป็นผู้ตัดสิน (ใช้ของเครื่องนี้ / ใช้ของไฟล์นำเข้า / แก้เอง)',
    cols: [
      col_('conflict_id', 'id', 'รหัสข้อขัดแย้ง', { required: true }),
      col_('status', 'text', 'สถานะ (OPEN/RESOLVED)', { required: true, defaultValue: 'OPEN' }),
      col_('table_name', 'text', 'ตาราง', { required: true }),
      col_('row_key', 'text', 'รหัสที่ผู้ใช้เห็น'),
      col_('target_record_id', 'text', 'รหัสระเบียน (record_id)', { required: true }),
      col_('local_revision_id', 'text', 'ฉบับในเครื่อง ณ ตอนพบ'),
      col_('incoming_revision_id', 'text', 'ฉบับจากไฟล์นำเข้า'),
      col_('incoming_device_id', 'text', 'เครื่องที่แก้ฉบับนำเข้า'),
      col_('incoming_dataset_id', 'text', 'ชุดข้อมูลของไฟล์นำเข้า'),
      col_('local_snapshot', 'longtext', 'ข้อมูลฉบับในเครื่อง (JSON)'),
      col_('incoming_snapshot', 'longtext', 'ข้อมูลฉบับนำเข้า (JSON)'),
      col_('changed_fields', 'longtext', 'ฟิลด์ที่ต่างกัน (JSON)'),
      col_('operation_id', 'text', 'ปฏิบัติการรวมข้อมูลที่พบ'),
      col_('detected_at', 'datetime', 'พบเมื่อ'),
      col_('resolution', 'text', 'ผลการตัดสิน (KEEP_LOCAL/TAKE_INCOMING/MANUAL)'),
      col_('resolved_at', 'datetime', 'ตัดสินเมื่อ'),
      col_('resolution_note', 'longtext', 'หมายเหตุ'),
      col_('result_revision_id', 'text', 'ฉบับที่เกิดจากการตัดสิน')
    ]
  });

  T.push({
    name: 'SyncLog', label: 'บันทึกการสำรอง กู้คืน และรวมข้อมูล', group: 'audit', pk: ['log_id'], commonMode: 'none',
    idPrefix: 'SL', idWidth: 6, note: 'เพิ่มอย่างเดียว ห้ามแก้/ลบ',
    cols: [
      col_('log_id', 'id', 'รหัสบันทึก', { required: true }),
      col_('operation_id', 'text', 'รหัสปฏิบัติการ'),
      col_('kind', 'text', 'ชนิด (BACKUP/EXPORT/RESTORE/MERGE/RESOLVE/ROLLBACK)', { required: true }),
      col_('at', 'datetime', 'เวลา', { required: true }),
      col_('device_id', 'text', 'เครื่อง'),
      col_('result', 'text', 'ผล (OK/FAILED/CANCELLED)'),
      col_('summary', 'longtext', 'สรุป (JSON)')
    ]
  });

  // ---------- งบประมาณ ----------
  T.push({
    name: 'BudgetSources', label: 'แหล่งงบประมาณ', group: 'budget', pk: ['source_id'], commonMode: 'full',
    idPrefix: 'SRC', idWidth: 3, unique: [['name_th']],
    cols: [
      col_('source_id', 'id', 'รหัสแหล่งงบ', { required: true }),
      col_('name_th', 'text', 'ชื่อแหล่งงบประมาณ', { required: true }),
      col_('budget_type', 'text', 'ประเภทงบประมาณ'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'Projects', label: 'โครงการ', group: 'budget', pk: ['project_id'], commonMode: 'full',
    idPrefix: 'PRJ', idPerYear: true, idWidth: 3, unique: [['fy_id', 'name_th']],
    cols: [
      col_('project_id', 'id', 'รหัสโครงการ', { required: true }),
      col_('fy_id', 'id', 'ปีงบประมาณ', { fk: 'FiscalYears.fy_id', required: true }),
      col_('name_th', 'text', 'ชื่อโครงการ', { required: true }),
      col_('department', 'text', 'ฝ่าย/กลุ่มงาน'),
      col_('owner_user_id', 'text', 'ผู้รับผิดชอบ', { fk: 'Users.user_id' }),
      col_('description', 'longtext', 'รายละเอียด'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'Activities', label: 'กิจกรรม (ผูกวงเงินจัดสรร)', group: 'budget', pk: ['activity_id'], commonMode: 'full',
    idPrefix: 'ACT', idWidth: 4, unique: [['project_id', 'source_id', 'name_th']],
    cols: [
      col_('activity_id', 'id', 'รหัสกิจกรรม', { required: true }),
      col_('project_id', 'id', 'โครงการ', { fk: 'Projects.project_id', required: true }),
      col_('source_id', 'id', 'แหล่งงบประมาณ', { fk: 'BudgetSources.source_id', required: true }),
      col_('name_th', 'text', 'ชื่อกิจกรรม', { required: true }),
      col_('expense_category', 'text', 'หมวดรายจ่าย'),
      col_('allocated_amount', 'money', 'วงเงินที่ได้รับจัดสรร', { required: true, defaultValue: 0 }),
      col_('note', 'longtext', 'หมายเหตุ'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'ProcurementMethods', label: 'วิธีจัดซื้อจัดจ้าง (ตั้งค่าได้)', group: 'procure', pk: ['method_id'],
    commonMode: 'full', idPrefix: 'MTH', idWidth: 3,
    note: 'วงเงินและเงื่อนไขต้องกรอกและยืนยันโดยผู้มีหน้าที่ตามระเบียบปัจจุบัน — ระบบไม่ตั้งตัวเลขให้',
    cols: [
      col_('method_id', 'id', 'รหัสวิธี', { required: true }),
      col_('name_th', 'text', 'ชื่อวิธี', { required: true }),
      col_('doc_set', 'text', 'ชุดเอกสารที่ใช้', { required: true }),
      col_('min_amount', 'money', 'วงเงินขั้นต่ำ (ถ้ามี)'),
      col_('max_amount', 'money', 'วงเงินสูงสุด (ถ้ามี)'),
      col_('legal_ref', 'longtext', 'อ้างอิงกฎหมาย/ระเบียบ'),
      col_('is_verified', 'bool', 'ยืนยันความถูกต้องแล้ว', { defaultValue: false }),
      col_('verified_by', 'text', 'ผู้ยืนยัน'),
      col_('verified_at', 'datetime', 'วันที่ยืนยัน'),
      col_('sort_order', 'int', 'ลำดับแสดง'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Vendors', label: 'ผู้ขาย/ผู้รับจ้าง', group: 'vendor', pk: ['vendor_id'], commonMode: 'full',
    idPrefix: 'VND', idWidth: 4, unique: [['tax_id']],
    note: 'tax_id ห้ามซ้ำ (ยกเว้นว่าง) — ตรวจที่ชั้น Db.gs',
    cols: [
      col_('vendor_id', 'id', 'รหัสผู้ขาย', { required: true }),
      enumCol_('vendor_type', 'ประเภท', ENUMS.vendorType, { required: true, defaultValue: 'PERSON' }),
      col_('name', 'text', 'ชื่อบุคคล/บริษัท', { required: true }),
      col_('tax_id', 'text', 'เลขประจำตัวผู้เสียภาษี'),
      col_('house_no', 'text', 'บ้านเลขที่'),
      col_('moo', 'text', 'หมู่'),
      col_('subdistrict', 'text', 'ตำบล/แขวง'),
      col_('district', 'text', 'อำเภอ/เขต'),
      col_('province', 'text', 'จังหวัด'),
      col_('postal_code', 'text', 'รหัสไปรษณีย์'),
      col_('address_text', 'longtext', 'ที่อยู่ (ข้อความเต็ม ถ้าไม่แยกช่อง)'),
      col_('phone', 'text', 'โทรศัพท์'),
      col_('email', 'email', 'อีเมล'),
      col_('contact_person', 'text', 'ผู้ติดต่อ'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'VendorBank', label: 'บัญชีธนาคารผู้ขาย (จำกัดสิทธิ์)', group: 'vendor', pk: ['vb_id'], commonMode: 'full',
    idPrefix: 'VB', idWidth: 4, sensitive: true,
    cols: [
      col_('vb_id', 'id', 'รหัส', { required: true }),
      col_('vendor_id', 'id', 'ผู้ขาย', { fk: 'Vendors.vendor_id', required: true }),
      col_('bank_name', 'text', 'ธนาคาร'),
      col_('branch', 'text', 'สาขา'),
      col_('account_no', 'text', 'เลขที่บัญชี', { sensitive: true }),
      col_('account_name', 'text', 'ชื่อบัญชี'),
      col_('is_default', 'bool', 'บัญชีหลัก', { defaultValue: false })
    ]
  });

  // ---------- แฟ้มงานจัดซื้อจัดจ้าง ----------
  T.push({
    name: 'Cases', label: 'แฟ้มงานจัดซื้อจัดจ้าง', group: 'procure', pk: ['case_id'], commonMode: 'full',
    idPrefix: 'CASE', idPerYear: true, idWidth: 4,
    cols: [
      col_('case_id', 'id', 'รหัสแฟ้มงาน', { required: true }),
      col_('fy_id', 'id', 'ปีงบประมาณ', { fk: 'FiscalYears.fy_id', required: true }),
      enumCol_('case_type', 'ประเภทงาน', ENUMS.caseType, { required: true }),
      col_('title', 'text', 'สิ่งที่จะซื้อ/จ้าง', { required: true }),
      col_('purpose', 'longtext', 'เพื่อ (เหตุผลและความจำเป็น)'),
      col_('project_id', 'id', 'โครงการ', { fk: 'Projects.project_id' }),
      col_('activity_id', 'id', 'กิจกรรม', { fk: 'Activities.activity_id' }),
      col_('method_id', 'id', 'วิธีจัดซื้อจัดจ้าง', { fk: 'ProcurementMethods.method_id', required: true }),
      col_('requester_user_id', 'text', 'ผู้ขอ', { fk: 'Users.user_id', required: true }),
      col_('requester_name', 'text', 'ชื่อผู้ขอ (พิมพ์เอง ใช้ในโหมดคนเดียว)'),
      col_('department', 'text', 'ฝ่าย/กลุ่มงาน'),
      col_('price_source', 'text', 'ได้ราคาจาก'),
      col_('reference_price', 'money', 'ราคากลาง (ถ้ามี)'),
      col_('total_amount', 'money', 'วงเงินรวม', { defaultValue: 0 }),
      enumCol_('status', 'สถานะ', ENUMS.caseStatus, { required: true, defaultValue: 'Draft' }),
      enumCol_('current_step', 'ขั้นตอนปัจจุบัน', ENUMS.step, { required: true, defaultValue: 'S1' }),
      col_('project_no', 'text', 'เลขที่โครงการ'),
      col_('contract_control_no', 'text', 'เลขคุมสัญญา'),
      col_('vendor_id', 'id', 'ผู้ได้รับคัดเลือก', { fk: 'Vendors.vendor_id' }),
      col_('cancel_reason', 'longtext', 'เหตุผลที่ยกเลิก'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'CaseItems', label: 'รายการในแฟ้มงาน', group: 'procure', pk: ['item_id'], commonMode: 'full',
    idPrefix: 'ITM', idWidth: 5,
    cols: [
      col_('item_id', 'id', 'รหัสรายการ', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('line_no', 'int', 'ลำดับที่', { required: true }),
      col_('description', 'longtext', 'รายการ', { required: true }),
      col_('spec', 'longtext', 'ขนาด/ลักษณะ/คุณลักษณะ'),
      col_('quantity', 'number', 'จำนวน', { required: true }),
      col_('unit', 'text', 'หน่วยนับ', { required: true }),
      col_('unit_price', 'money', 'ราคาต่อหน่วย', { required: true }),
      col_('line_total', 'money', 'ราคารวม'),
      col_('note', 'text', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'CaseDates', label: 'วันที่แต่ละขั้นของแฟ้มงาน', group: 'procure', pk: ['case_id', 'date_key'],
    commonMode: 'full',
    note: 'ใช้ date_key แทน step เพราะบางขั้นมีหลายวันที่ (เช่น ส่งของ/รายงานผลตรวจรับ)',
    cols: [
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      enumCol_('date_key', 'ชนิดวันที่', ENUMS.dateKey, { required: true }),
      col_('doc_date', 'date', 'วันที่', { required: true }),
      col_('note', 'text', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'CaseTerms', label: 'เงื่อนไขของแฟ้มงาน (VAT/ภาษี/ค่าปรับ/กำหนดเวลา)', group: 'procure', pk: ['case_id'],
    commonMode: 'full',
    cols: [
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('vat_enabled', 'bool', 'คิดภาษีมูลค่าเพิ่ม', { defaultValue: false }),
      enumCol_('vat_mode', 'วิธีคิด VAT', ENUMS.vatMode, { defaultValue: 'SEPARATE' }),
      col_('vat_rate', 'number', 'อัตรา VAT (%)'),
      col_('wht_enabled', 'bool', 'หักภาษี ณ ที่จ่าย', { defaultValue: false }),
      col_('wht_rate', 'number', 'อัตราหัก ณ ที่จ่าย (%)'),
      col_('late_fee_percent', 'number', 'ค่าปรับรายวัน (ร้อยละ)'),
      col_('delivery_days', 'int', 'กำหนดส่งมอบ (วัน)'),
      col_('warranty_days', 'int', 'ระยะรับประกัน (วัน)'),
      col_('fix_days', 'int', 'ระยะแก้ไขหากชำรุด (วัน)'),
      col_('quote_validity_days', 'int', 'ระยะยืนราคา (วัน)'),
      col_('delivery_place', 'text', 'สถานที่ส่งมอบ'),
      col_('scope_of_work', 'longtext', 'ขอบเขตงาน/คุณลักษณะเฉพาะ (TOR)'),
      col_('acceptance_terms', 'longtext', 'เงื่อนไขการตรวจรับ'),
      col_('change_note', 'longtext', 'สิ่งที่เปลี่ยนแปลง')
    ]
  });

  T.push({
    name: 'Committees', label: 'คณะกรรมการ (TOR / ตรวจรับ)', group: 'procure', pk: ['committee_id'], commonMode: 'full',
    idPrefix: 'CMT', idWidth: 4,
    cols: [
      col_('committee_id', 'id', 'รหัสคณะกรรมการ', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      enumCol_('committee_type', 'ประเภท', ENUMS.committeeType, { required: true }),
      col_('order_no', 'text', 'เลขที่คำสั่งแต่งตั้ง'),
      col_('order_date', 'date', 'วันที่คำสั่ง'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'CommitteeMembers', label: 'กรรมการ', group: 'procure', pk: ['cm_id'], commonMode: 'full',
    idPrefix: 'CM', idWidth: 5,
    cols: [
      col_('cm_id', 'id', 'รหัส', { required: true }),
      col_('committee_id', 'id', 'คณะกรรมการ', { fk: 'Committees.committee_id', required: true }),
      col_('seq_no', 'int', 'ลำดับ', { required: true }),
      col_('user_id', 'text', 'ผู้ใช้ในระบบ (ถ้ามี)', { fk: 'Users.user_id' }),
      col_('person_name', 'text', 'ชื่อ-สกุล', { required: true }),
      col_('position_title', 'text', 'ตำแหน่ง'),
      enumCol_('committee_role', 'หน้าที่ในคณะ', ENUMS.committeeRole, { required: true, defaultValue: 'MEMBER' })
    ]
  });

  T.push({
    name: 'Quotations', label: 'ใบเสนอราคา/ผลการเสนอราคา', group: 'procure', pk: ['quote_id'], commonMode: 'full',
    idPrefix: 'QT', idWidth: 5,
    cols: [
      col_('quote_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('vendor_id', 'id', 'ผู้เสนอราคา', { fk: 'Vendors.vendor_id', required: true }),
      col_('quote_date', 'date', 'วันที่เสนอราคา'),
      col_('offered_price', 'money', 'ราคาที่เสนอ', { required: true }),
      col_('negotiated_price', 'money', 'ราคาหลังต่อรอง'),
      col_('is_winner', 'bool', 'ผู้ได้รับคัดเลือก', { defaultValue: false }),
      col_('selection_reason', 'longtext', 'เหตุผลในการคัดเลือก')
    ]
  });

  T.push({
    name: 'ApprovalFlows', label: 'ลำดับการอนุมัติ (ตั้งค่าได้)', group: 'procure', pk: ['flow_id'], commonMode: 'full',
    idPrefix: 'AF', idWidth: 2,
    cols: [
      col_('flow_id', 'id', 'รหัสขั้น', { required: true }),
      col_('step_order', 'int', 'ลำดับ', { required: true }),
      col_('step_name', 'text', 'ชื่อขั้นอนุมัติ', { required: true }),
      enumCol_('approver_type', 'ชนิดผู้อนุมัติ', ENUMS.approverType, { required: true }),
      col_('approver_ref', 'text', 'ผู้อนุมัติ (role_id หรืออีเมล; REQUESTER ไม่ต้องกรอก)'),
      enumCol_('case_type', 'ใช้กับงาน', ENUMS.caseTypeOrAll, { required: true, defaultValue: 'ALL' }),
      col_('min_amount', 'money', 'ใช้เมื่อวงเงินตั้งแต่ (ว่าง = ทุกวงเงิน)'),
      col_('max_amount', 'money', 'ถึงวงเงิน (ว่าง = ไม่จำกัด)'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Approvals', label: 'ประวัติการอนุมัติ (เพิ่มอย่างเดียว)', group: 'procure', pk: ['appr_id'],
    commonMode: 'append', idPrefix: 'AP', idWidth: 5,
    note: 'ห้ามแก้ไข/ลบ — แก้ไขด้วยการเพิ่มแถวใหม่ที่อ้าง corrects_appr_id พร้อมเหตุผล',
    cols: [
      col_('appr_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('flow_id', 'id', 'ขั้นอนุมัติ', { fk: 'ApprovalFlows.flow_id' }),
      col_('step_order', 'int', 'ลำดับขั้น', { required: true }),
      col_('step_name', 'text', 'ชื่อขั้น (สำเนา ณ เวลานั้น)', { required: true }),
      col_('approver_user_id', 'text', 'ผู้ดำเนินการ', { fk: 'Users.user_id', required: true }),
      col_('approver_name', 'text', 'ชื่อผู้อนุมัติ (พิมพ์เอง ใช้ในโหมดคนเดียว)'),
      col_('decision_date', 'date', 'วันที่ตามเอกสาร (ลงนามบนกระดาษ)'),
      enumCol_('decision', 'ผล', ENUMS.decision, { required: true }),
      col_('comment', 'longtext', 'ความเห็น/หมายเหตุ'),
      col_('reject_reason', 'longtext', 'เหตุผลกรณีไม่อนุมัติ'),
      col_('decided_at', 'datetime', 'วันและเวลา', { required: true }),
      col_('corrects_appr_id', 'id', 'แก้ไขรายการเดิม', { fk: 'Approvals.appr_id' }),
      col_('correction_reason', 'longtext', 'เหตุผลการแก้ไข')
    ]
  });

  // ---------- ใบสั่ง ตรวจรับ เบิกจ่าย ----------
  T.push({
    name: 'Orders', label: 'ใบสั่งซื้อ/ใบสั่งจ้าง', group: 'procure', pk: ['order_id'], commonMode: 'full',
    idPrefix: 'ORD', idPerYear: true, idWidth: 4,
    cols: [
      col_('order_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('vendor_id', 'id', 'ผู้ขาย/ผู้รับจ้าง', { fk: 'Vendors.vendor_id', required: true }),
      col_('doc_no', 'text', 'เลขที่ใบสั่ง'),
      col_('order_date', 'date', 'วันที่สั่ง'),
      col_('due_date', 'date', 'วันครบกำหนด'),
      col_('order_amount', 'money', 'วงเงินตามใบสั่ง', { required: true }),
      enumCol_('status', 'สถานะ', ENUMS.orderStatus, { required: true, defaultValue: 'OPEN' })
    ]
  });

  T.push({
    name: 'Inspections', label: 'การตรวจรับ (หลายงวดได้)', group: 'finance', pk: ['insp_id'], commonMode: 'full',
    idPrefix: 'INS', idPerYear: true, idWidth: 4,
    cols: [
      col_('insp_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('order_id', 'id', 'ใบสั่ง', { fk: 'Orders.order_id', required: true }),
      col_('installment_no', 'int', 'งวดที่', { required: true, defaultValue: 1 }),
      col_('doc_no', 'text', 'เลขที่เอกสารตรวจรับ'),
      col_('delivered_date', 'date', 'วันที่ส่งมอบ'),
      col_('inspect_date', 'date', 'วันที่ตรวจรับ'),
      enumCol_('result', 'ผลการตรวจรับ', ENUMS.inspectionResult, { required: true, defaultValue: 'PENDING' }),
      col_('accepted_amount', 'money', 'มูลค่าที่ตรวจรับ'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'InspectionItems', label: 'รายการที่ตรวจรับ', group: 'finance', pk: ['ii_id'], commonMode: 'full',
    idPrefix: 'II', idWidth: 5,
    cols: [
      col_('ii_id', 'id', 'รหัส', { required: true }),
      col_('insp_id', 'id', 'การตรวจรับ', { fk: 'Inspections.insp_id', required: true }),
      col_('item_id', 'id', 'รายการ', { fk: 'CaseItems.item_id', required: true }),
      col_('qty_ordered', 'number', 'จำนวนตามเอกสาร', { required: true }),
      col_('qty_received', 'number', 'จำนวนที่ได้รับจริง', { required: true }),
      enumCol_('item_result', 'ผลรายการ', ENUMS.itemResult, { required: true, defaultValue: 'PASS' }),
      col_('registered_as', 'text', 'ขึ้นทะเบียนเป็น (STOCK/ASSET)'),
      col_('note', 'text', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Payments', label: 'การเบิกจ่าย (แยกจากการตรวจรับ)', group: 'finance', pk: ['pay_id'], commonMode: 'full',
    idPrefix: 'PAY', idPerYear: true, idWidth: 4,
    cols: [
      col_('pay_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('insp_id', 'id', 'อ้างอิงการตรวจรับ', { fk: 'Inspections.insp_id' }),
      col_('gross_amount', 'money', 'ยอดที่ตรวจรับ', { required: true }),
      col_('vat_amount', 'money', 'ภาษีมูลค่าเพิ่ม', { defaultValue: 0 }),
      col_('wht_amount', 'money', 'ภาษีหัก ณ ที่จ่าย', { defaultValue: 0 }),
      col_('net_amount', 'money', 'ยอดจ่ายสุทธิ', { required: true }),
      col_('request_date', 'date', 'วันที่ขอเบิก'),
      col_('pay_date', 'date', 'วันที่เบิกจ่าย'),
      col_('doc_no', 'text', 'เลขที่เอกสารเบิกจ่าย'),
      col_('loan_ref', 'text', 'เลขที่ บค./บจ.'),
      enumCol_('status', 'สถานะการจ่าย', ENUMS.paymentStatus, { required: true, defaultValue: 'DRAFT' }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'BudgetTransactions', label: 'บัญชีเคลื่อนไหวงบประมาณ (เพิ่มอย่างเดียว)', group: 'budget', pk: ['txn_id'],
    commonMode: 'append', idPrefix: 'BT', idWidth: 6,
    note: 'ยอดคงเหลือคำนวณจากตารางนี้ + Activities.allocated_amount ดูสูตรที่หัวไฟล์ Schema.gs',
    cols: [
      col_('txn_id', 'id', 'รหัส', { required: true }),
      col_('activity_id', 'id', 'กิจกรรม', { fk: 'Activities.activity_id', required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id' }),
      enumCol_('txn_type', 'ประเภทรายการ', ENUMS.budgetTxn, { required: true }),
      col_('amount', 'money', 'จำนวนเงิน (ADJUST ติดลบได้)', { required: true, allowNegative: true }),
      col_('txn_date', 'date', 'วันที่', { required: true }),
      col_('ref_doc', 'text', 'เอกสารอ้างอิง'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Attachments', label: 'ไฟล์แนบ (เก็บใน Google Drive)', group: 'document', pk: ['att_id'], commonMode: 'full',
    idPrefix: 'ATT', idWidth: 5,
    cols: [
      col_('att_id', 'id', 'รหัส', { required: true }),
      col_('ref_table', 'text', 'ตารางที่อ้าง', { required: true }),
      col_('ref_id', 'text', 'รหัสระเบียนที่อ้าง', { required: true }),
      enumCol_('kind', 'ชนิดไฟล์แนบ', ENUMS.attachmentKind, { required: true, defaultValue: 'OTHER' }),
      col_('file_name', 'text', 'ชื่อไฟล์', { required: true }),
      col_('drive_file_id', 'text', 'รหัสไฟล์ใน Drive', { required: true }),
      col_('mime_type', 'text', 'ชนิดไฟล์'),
      col_('size_bytes', 'int', 'ขนาด (ไบต์)')
    ]
  });

  // ---------- เอกสาร ----------
  T.push({
    name: 'DocTypes', label: 'รายการประเภทเอกสาร', group: 'document', pk: ['doc_type'], commonMode: 'full',
    cols: [
      col_('doc_type', 'id', 'รหัสประเภทเอกสาร', { required: true }),
      col_('name_th', 'text', 'ชื่อเอกสาร', { required: true }),
      enumCol_('step', 'ขั้นตอน', ENUMS.step.concat(['REPORT']), { required: true }),
      enumCol_('case_type', 'ใช้กับงาน', ENUMS.caseTypeOrAll, { required: true, defaultValue: 'ALL' }),
      col_('seq_id', 'id', 'ชุดเลขที่ (ว่าง = ไม่มีเลขที่)', { fk: 'DocSequences.seq_id' }),
      enumCol_('source', 'ที่มาของแบบ', ENUMS.docSource, { required: true }),
      enumCol_('kind', 'ชนิด', ENUMS.docKind, { required: true, defaultValue: 'DOCUMENT' }),
      col_('sort_order', 'int', 'ลำดับ'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true })
    ]
  });

  T.push({
    name: 'DocTemplates', label: 'แม่แบบเอกสาร (มีเวอร์ชัน)', group: 'document', pk: ['tpl_id', 'version'],
    commonMode: 'full',
    note: 'tpl_id = TPL-<รหัสประเภทเอกสาร> ทุกครั้งที่บันทึกเป็นเวอร์ชันใหม่ (is_active = เวอร์ชันที่ใช้พิมพ์) แม่แบบมาตรฐานอยู่ใน DefaultTemplates.gs',
    cols: [
      col_('tpl_id', 'id', 'รหัสแม่แบบ', { required: true }),
      col_('version', 'int', 'เวอร์ชัน', { required: true }),
      col_('doc_type', 'id', 'ประเภทเอกสาร', { fk: 'DocTypes.doc_type', required: true }),
      col_('name', 'text', 'ชื่อแม่แบบ', { required: true }),
      col_('html_body', 'longtext', 'เนื้อหา HTML + ตัวแปร {{...}}', { maxLen: 45000 }),
      col_('header_html', 'longtext', 'หัวกระดาษ', { maxLen: 10000 }),
      col_('footer_html', 'longtext', 'ท้ายกระดาษ', { maxLen: 10000 }),
      enumCol_('paper', 'ขนาดกระดาษ', ENUMS.paper, { required: true, defaultValue: 'A4' }),
      col_('margins_json', 'json', 'ขอบกระดาษ'),
      col_('font_family', 'text', 'ฟอนต์', { defaultValue: 'TH Sarabun New' }),
      col_('is_active', 'bool', 'ใช้งานอยู่', { defaultValue: false }),
      col_('is_default', 'bool', 'แม่แบบมาตรฐานของระบบ', { defaultValue: false }),
      col_('change_note', 'longtext', 'บันทึกการแก้ไข')
    ]
  });

  T.push({
    name: 'DocIssued', label: 'ทะเบียนเอกสารที่ออกแล้ว', group: 'document', pk: ['doc_id'], commonMode: 'full',
    idPrefix: 'DOC', idPerYear: true, idWidth: 5,
    note: 'tpl_id + tpl_version อ้างคู่คีย์ของ DocTemplates (ตรวจที่ชั้น Db.gs)',
    cols: [
      col_('doc_id', 'id', 'รหัส', { required: true }),
      col_('case_id', 'id', 'แฟ้มงาน', { fk: 'Cases.case_id', required: true }),
      col_('doc_type', 'id', 'ประเภทเอกสาร', { fk: 'DocTypes.doc_type', required: true }),
      col_('tpl_id', 'id', 'แม่แบบที่ใช้'),
      col_('tpl_version', 'int', 'เวอร์ชันแม่แบบที่ใช้'),
      col_('doc_no', 'text', 'เลขที่เอกสาร'),
      col_('doc_date', 'date', 'วันที่เอกสาร'),
      enumCol_('status', 'สถานะ', ENUMS.docStatus, { required: true, defaultValue: 'ISSUED' }),
      col_('snapshot_json', 'json', 'ข้อมูล ณ วันที่ออกเอกสาร'),
      col_('drive_file_id', 'text', 'ไฟล์ PDF ใน Drive'),
      col_('cancel_reason', 'longtext', 'เหตุผลที่ยกเลิก')
    ]
  });

  T.push({
    name: 'StockItems', label: 'ทะเบียนวัสดุ (คงคลัง)', group: 'stock', pk: ['stock_id'], commonMode: 'full',
    idPrefix: 'STK', idWidth: 4, unique: [['code']],
    cols: [
      col_('stock_id', 'id', 'รหัส', { required: true }),
      col_('code', 'text', 'รหัสวัสดุ (ไม่บังคับ แต่ห้ามซ้ำ)'),
      col_('name', 'text', 'ชื่อวัสดุ', { required: true }),
      col_('category', 'text', 'หมวดหมู่'),
      col_('unit', 'text', 'หน่วยนับ', { required: true }),
      col_('min_stock', 'number', 'จุดสั่งซื้อ/คงเหลือขั้นต่ำ', { defaultValue: 0 }),
      col_('location', 'text', 'สถานที่เก็บ'),
      col_('is_active', 'bool', 'ใช้งาน', { defaultValue: true }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'StockMoves', label: 'รับ-จ่ายวัสดุ', group: 'stock', pk: ['move_id'], commonMode: 'full',
    idPrefix: 'MOV', idPerYear: true, idWidth: 5,
    note: 'ยอดคงเหลือ = รับ + ปรับปรุง − จ่าย (ไม่นับรายการที่ถูกยกเลิก)',
    cols: [
      col_('move_id', 'id', 'รหัส', { required: true }),
      col_('stock_id', 'id', 'วัสดุ', { fk: 'StockItems.stock_id', required: true }),
      enumCol_('move_type', 'ประเภท', ENUMS.stockMove, { required: true }),
      col_('qty', 'number', 'จำนวน (ปรับปรุงติดลบได้)', { required: true, allowNegative: true }),
      col_('unit_cost', 'money', 'ราคาต่อหน่วย'),
      col_('move_date', 'date', 'วันที่', { required: true }),
      col_('doc_no', 'text', 'เลขที่เอกสาร'),
      col_('case_id', 'id', 'แฟ้มงานที่มา', { fk: 'Cases.case_id' }),
      col_('insp_id', 'id', 'ตรวจรับที่มา', { fk: 'Inspections.insp_id' }),
      col_('issued_to', 'text', 'ผู้เบิก/หน่วยงาน'),
      col_('purpose', 'text', 'วัตถุประสงค์'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'Assets', label: 'ทะเบียนครุภัณฑ์', group: 'stock', pk: ['asset_id'], commonMode: 'full',
    idPrefix: 'AST', idWidth: 4, unique: [['asset_code']],
    cols: [
      col_('asset_id', 'id', 'รหัส', { required: true }),
      col_('asset_code', 'text', 'เลขที่/รหัสครุภัณฑ์', { required: true }),
      col_('name', 'text', 'ชื่อครุภัณฑ์', { required: true }),
      col_('category', 'text', 'ประเภท'),
      col_('spec', 'longtext', 'ยี่ห้อ/รุ่น/ลักษณะ'),
      col_('serial_no', 'text', 'เลขเครื่อง/Serial'),
      col_('acquired_date', 'date', 'วันที่ได้รับ'),
      col_('cost', 'money', 'ราคาทุน'),
      col_('location', 'text', 'สถานที่ตั้ง'),
      col_('custodian', 'text', 'ผู้รับผิดชอบ'),
      enumCol_('status', 'สถานะ', ENUMS.assetStatus, { required: true, defaultValue: 'IN_USE' }),
      col_('case_id', 'id', 'แฟ้มงานที่มา', { fk: 'Cases.case_id' }),
      col_('insp_id', 'id', 'ตรวจรับที่มา', { fk: 'Inspections.insp_id' }),
      col_('disposed_date', 'date', 'วันที่จำหน่าย'),
      col_('disposal_method', 'text', 'วิธีจำหน่าย'),
      col_('disposal_note', 'longtext', 'เหตุผล/หมายเหตุการจำหน่าย'),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  T.push({
    name: 'AssetChecks', label: 'ตรวจสอบพัสดุประจำปี', group: 'stock', pk: ['check_id'], commonMode: 'full',
    idPrefix: 'CHK', idPerYear: true, idWidth: 5,
    cols: [
      col_('check_id', 'id', 'รหัส', { required: true }),
      col_('asset_id', 'id', 'ครุภัณฑ์', { fk: 'Assets.asset_id', required: true }),
      col_('fy_id', 'id', 'ปีงบประมาณ', { fk: 'FiscalYears.fy_id', required: true }),
      col_('check_date', 'date', 'วันที่ตรวจ', { required: true }),
      enumCol_('result', 'ผลตรวจ', ENUMS.checkResult, { required: true }),
      col_('note', 'longtext', 'หมายเหตุ')
    ]
  });

  return T;
}

var TABLES = buildTables_();

/** ค้นหานิยามตารางตามชื่อ */
function getTableDef_(name) {
  for (var i = 0; i < TABLES.length; i++) {
    if (TABLES[i].name === name) return TABLES[i];
  }
  return null;
}

/** คอลัมน์ทั้งหมดของตาราง = คอลัมน์ของตาราง + คอลัมน์ร่วม (ไม่ซ้ำชื่อ) */
function getFullColumns_(tableDef) {
  var cols = tableDef.cols.slice();
  var have = {};
  cols.forEach(function (c) { have[c.name] = true; });
  commonColumns_(tableDef.commonMode).forEach(function (c) {
    if (!have[c.name]) cols.push(c);
  });
  if (tableDef.commonMode !== 'none' && !tableDef.noRecMeta) {
    recMetaColumns_().forEach(function (c) {
      if (!have[c.name]) cols.push(c);
    });
  }
  return cols;
}

/** ตรวจความถูกต้องของ Schema — คืนรายการข้อผิดพลาด (ว่าง = ผ่าน) */
function validateSchema_(tables) {
  tables = tables || TABLES;
  var errors = [];
  var byName = {};
  tables.forEach(function (t) {
    if (byName[t.name]) errors.push('ชื่อตารางซ้ำ: ' + t.name);
    byName[t.name] = t;
  });

  var seenSheetNames = {};
  tables.forEach(function (t, idx) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(t.name)) errors.push(t.name + ': ชื่อตารางต้องเป็นอังกฤษ/ตัวเลข/_');
    if (seenSheetNames[t.name.toLowerCase()]) errors.push('ชื่อชีตซ้ำ (ไม่สนตัวพิมพ์): ' + t.name);
    seenSheetNames[t.name.toLowerCase()] = true;
    if (!t.pk || !t.pk.length) errors.push(t.name + ': ไม่มี pk');
    if (!GROUP_COLORS[t.group]) errors.push(t.name + ': group ไม่รู้จัก ' + t.group);
    if (['full', 'append', 'none'].indexOf(t.commonMode) < 0) errors.push(t.name + ': commonMode ไม่ถูกต้อง');

    var cols = getFullColumns_(t);
    var names = {};
    cols.forEach(function (c) {
      if (!/^[a-z][a-z0-9_]*$/.test(c.name)) errors.push(t.name + '.' + c.name + ': ชื่อคอลัมน์ต้องเป็น snake_case');
      if (names[c.name]) errors.push(t.name + '.' + c.name + ': ชื่อคอลัมน์ซ้ำ');
      names[c.name] = c;
      if (COLUMN_TYPES.indexOf(c.type) < 0) errors.push(t.name + '.' + c.name + ': ชนิดข้อมูลไม่รู้จัก ' + c.type);
      if (c.type === 'enum' && (!c.values || !c.values.length)) errors.push(t.name + '.' + c.name + ': enum ไม่มีค่า');
      if (c.type === 'enum' && c.defaultValue !== undefined && c.values.indexOf(c.defaultValue) < 0) {
        errors.push(t.name + '.' + c.name + ': defaultValue ไม่อยู่ใน enum');
      }
      if (!c.label) errors.push(t.name + '.' + c.name + ': ไม่มี label');
    });

    t.pk.forEach(function (p) {
      if (!names[p]) errors.push(t.name + ': pk อ้างคอลัมน์ที่ไม่มี ' + p);
      else if (!names[p].required) errors.push(t.name + '.' + p + ': คอลัมน์ pk ต้อง required');
    });
    (t.unique || []).forEach(function (u) {
      u.forEach(function (c) { if (!names[c]) errors.push(t.name + ': unique อ้างคอลัมน์ที่ไม่มี ' + c); });
    });

    cols.forEach(function (c) {
      if (!c.fk) return;
      var parts = String(c.fk).split('.');
      var target = byName[parts[0]];
      if (!target) { errors.push(t.name + '.' + c.name + ': fk อ้างตารางที่ไม่มี ' + c.fk); return; }
      var tcols = getFullColumns_(target);
      var tcol = tcols.filter(function (x) { return x.name === parts[1]; })[0];
      if (!tcol) { errors.push(t.name + '.' + c.name + ': fk อ้างคอลัมน์ที่ไม่มี ' + c.fk); return; }
      if (tables.indexOf(target) > idx) errors.push(t.name + '.' + c.name + ': ตารางปลายทาง ' + parts[0] + ' ต้องอยู่ก่อน ' + t.name + ' ในรายการ');
      var targetIsPk = target.pk.length === 1 && target.pk[0] === parts[1];
      if (!targetIsPk) errors.push(t.name + '.' + c.name + ': fk ต้องอ้างคอลัมน์ pk เดี่ยวของตารางปลายทาง ' + c.fk);
      if (tcol.type !== c.type && !(tcol.type === 'email' && c.type === 'email') && !(tcol.type === 'id' && c.type === 'id')) {
        errors.push(t.name + '.' + c.name + ': ชนิดข้อมูลไม่ตรงกับ ' + c.fk + ' (' + c.type + ' vs ' + tcol.type + ')');
      }
    });
  });
  return errors;
}

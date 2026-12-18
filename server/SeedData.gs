/**
 * SeedData.gs  (server/SeedData.gs)
 * ข้อมูลตั้งต้นของระบบ — สร้างเป็นออบเจ็กต์ล้วน ไม่แตะ Spreadsheet
 * Phase 2: ฐานข้อมูล   อ้างอิง: Phase1-System-Design.md หัวข้อ 3, 5, 7, 8
 *
 * หลักการ
 *  - ค่าที่อิงกฎหมาย/ระเบียบ (Settings.is_legal, ProcurementMethods) ตั้ง verified = FALSE เสมอ
 *    วงเงินของวิธีจัดซื้อจัดจ้าง "ไม่ตั้งตัวเลขให้" ผู้มีหน้าที่ต้องกรอกและกดยืนยันเอง
 *  - ค่าที่มาจาก Excel เดิม (เช่น หัก ณ ที่จ่าย 1%, ค่าปรับ 0.2) เป็นเพียงค่าเริ่มต้นเพื่อความสะดวก
 *    ยังไม่ถือว่าถูกต้องตามระเบียบปัจจุบันจนกว่าจะยืนยัน
 *  - ไม่ใช้ข้อมูลบุคคลจริงจากไฟล์ Excel
 */

/**
 * @param {Object} ctx { adminEmail, adminName, nowIso }
 * @return {Object} { ชื่อตาราง: [ระเบียบ...] } (ยังไม่ใส่คอลัมน์ร่วม)
 */
function buildSeedData_(ctx) {
  ctx = ctx || {};
  var adminEmail = String(ctx.adminEmail || 'admin@example.local').toLowerCase();
  var adminName = ctx.adminName || 'ผู้ดูแลระบบ';
  var seed = {};

  // ---------- โรงเรียน ----------
  seed.Schools = [{
    school_id: DEFAULT_SCHOOL_ID,
    name_th: 'โรงเรียน (กรุณากรอกชื่อโรงเรียน)',
    is_active: true
  }];

  // ---------- บทบาท ----------
  seed.Roles = [
    { role_id: 'R_ADMIN', name_th: 'ผู้ดูแลระบบ', description: 'จัดการระบบ ผู้ใช้ และการตั้งค่าทั้งหมด', is_system: true, sort_order: 1 },
    { role_id: 'R_DIRECTOR', name_th: 'ผู้อำนวยการโรงเรียน', description: 'ตรวจสอบภาพรวม พิจารณาอนุมัติ ดูรายงาน', is_system: true, sort_order: 2 },
    { role_id: 'R_PROCUREMENT', name_th: 'เจ้าหน้าที่พัสดุ', description: 'จัดการคำขอ ดำเนินการจัดซื้อจัดจ้าง จัดทำเอกสาร บันทึกตรวจรับ', is_system: true, sort_order: 3 },
    { role_id: 'R_FINANCE', name_th: 'เจ้าหน้าที่การเงิน', description: 'ตรวจสอบงบประมาณ บันทึกเบิกจ่าย รายงานการเงิน', is_system: true, sort_order: 4 },
    { role_id: 'R_STAFF', name_th: 'ครูและบุคลากร', description: 'สร้างคำขอซื้อ/ขอจ้าง ติดตามสถานะ', is_system: true, sort_order: 5 }
  ];

  // ---------- ผู้ใช้ (ผู้ติดตั้งเป็นผู้ดูแลระบบคนแรก) ----------
  seed.Users = [{
    user_id: adminEmail,
    display_name: adminName,
    position_title: 'ผู้ดูแลระบบ',
    role_id: 'R_ADMIN',
    duty_codes: '',
    is_active: true
  }];

  // ---------- ผู้ลงนามในเอกสาร (ตำแหน่งตั้งต้น ชื่อให้ผู้ดูแลระบบกรอกเอง) ----------
  seed.Signatories = [
    { signatory_id: 'SG-01', sign_key: 'DIRECTOR', position_title: 'ผู้อำนวยการโรงเรียน', sort_order: 1, is_active: true },
    { signatory_id: 'SG-02', sign_key: 'HEAD_OFFICER', position_title: 'หัวหน้าเจ้าหน้าที่', sort_order: 2, is_active: true },
    { signatory_id: 'SG-03', sign_key: 'PROCUREMENT_OFFICER', position_title: 'เจ้าหน้าที่พัสดุ', sort_order: 3, is_active: true },
    { signatory_id: 'SG-04', sign_key: 'FINANCE_OFFICER', position_title: 'เจ้าหน้าที่การเงิน', sort_order: 4, is_active: true }
  ];

  // ---------- สิทธิ์ตามบทบาท (ตามตารางหัวข้อ 8 ของ Phase 1) ----------
  seed.Permissions = buildPermissionSeed_();

  // ---------- ตั้งค่าระบบ ----------
  seed.Settings = buildSettingsSeed_();

  // ---------- ปีงบประมาณ ----------
  seed.FiscalYears = [
    { fy_id: 'FY2569', be_year: 2569, start_date: '2025-10-01', end_date: '2026-09-30', is_current: false, is_closed: false },
    { fy_id: 'FY2570', be_year: 2570, start_date: '2026-10-01', end_date: '2027-09-30', is_current: true, is_closed: false }
  ];

  // ---------- แหล่งงบประมาณ (แก้ไข/เพิ่มได้) ----------
  seed.BudgetSources = [
    { source_id: 'SRC-001', name_th: 'เงินอุดหนุน', budget_type: 'เงินอุดหนุน', is_active: true },
    { source_id: 'SRC-002', name_th: 'เงินรายได้สถานศึกษา', budget_type: 'เงินรายได้', is_active: true }
  ];

  // ---------- วิธีจัดซื้อจัดจ้าง ----------
  seed.ProcurementMethods = [{
    method_id: 'MTH-001',
    name_th: 'เฉพาะเจาะจง',
    doc_set: 'SPECIFIC',
    legal_ref: '',
    is_verified: false,
    sort_order: 1,
    is_active: true,
    note: 'ยังไม่ได้กรอกวงเงิน/อ้างอิงระเบียบ — ผู้มีหน้าที่ต้องตรวจกับระเบียบปัจจุบันแล้วกด "ยืนยัน"'
  }];

  // ---------- ลำดับการอนุมัติเริ่มต้น ----------
  seed.ApprovalFlows = [
    { flow_id: 'AF-01', step_order: 1, step_name: 'ผู้ขอซื้อ/ขอจ้าง', approver_type: 'REQUESTER', approver_ref: '', case_type: 'ALL', is_active: true },
    { flow_id: 'AF-02', step_order: 2, step_name: 'เจ้าหน้าที่พัสดุ', approver_type: 'ROLE', approver_ref: 'R_PROCUREMENT', case_type: 'ALL', is_active: true },
    { flow_id: 'AF-03', step_order: 3, step_name: 'เจ้าหน้าที่การเงิน', approver_type: 'ROLE', approver_ref: 'R_FINANCE', case_type: 'ALL', is_active: true },
    { flow_id: 'AF-04', step_order: 4, step_name: 'หัวหน้าเจ้าหน้าที่', approver_type: 'USER', approver_ref: '', case_type: 'ALL', is_active: true,
      note: 'ต้องกำหนดผู้ใช้ที่เป็นหัวหน้าเจ้าหน้าที่ (อีเมล) ก่อนใช้งาน หรือปิดขั้นนี้' },
    { flow_id: 'AF-05', step_order: 5, step_name: 'ผู้อำนวยการโรงเรียน', approver_type: 'ROLE', approver_ref: 'R_DIRECTOR', case_type: 'ALL', is_active: true }
  ];

  // ---------- ชุดเลขที่เอกสาร ----------
  seed.DocSequences = buildSequenceSeed_();

  // ---------- ประเภทเอกสาร ----------
  seed.DocTypes = buildDocTypeSeed_();

  return seed;
}

/** สิทธิ์: ตัวอักษร V=ดู A=เพิ่ม E=แก้ D=ลบ(ซ่อน) P=อนุมัติ R=พิมพ์ */
function buildPermissionSeed_() {
  var rows = [];
  function add(role, module, flags, scope) {
    rows.push({
      role_id: role, module: module,
      can_view: flags.indexOf('V') >= 0, can_add: flags.indexOf('A') >= 0,
      can_edit: flags.indexOf('E') >= 0, can_delete: flags.indexOf('D') >= 0,
      can_approve: flags.indexOf('P') >= 0, can_print: flags.indexOf('R') >= 0,
      scope: scope || 'ALL'
    });
  }

  // ผู้ดูแลระบบ (พิมพ์ได้ในโมดูลที่ออกเอกสาร เพื่อทดสอบแม่แบบ — ไม่อยู่ในตารางเดิมของ Phase 1)
  add('R_ADMIN', 'dashboard', 'V');
  add('R_ADMIN', 'budget', 'VAED');
  add('R_ADMIN', 'cases', 'VAED');
  add('R_ADMIN', 'procure', 'VAEDR');
  add('R_ADMIN', 'vendors', 'VAED');
  add('R_ADMIN', 'vendor_bank', 'VAED');
  add('R_ADMIN', 'orders', 'VAEDR');
  add('R_ADMIN', 'inspections', 'VAEDR');
  add('R_ADMIN', 'payments', 'VR');
  add('R_ADMIN', 'stock', 'VAED');
  add('R_ADMIN', 'templates', 'VAED');
  add('R_ADMIN', 'settings', 'VAED');
  add('R_ADMIN', 'users', 'VAED');
  add('R_ADMIN', 'audit', 'V');

  // ผู้อำนวยการ
  add('R_DIRECTOR', 'dashboard', 'V');
  add('R_DIRECTOR', 'budget', 'V');
  add('R_DIRECTOR', 'cases', 'VP');
  add('R_DIRECTOR', 'procure', 'VP');
  add('R_DIRECTOR', 'vendors', 'V');
  add('R_DIRECTOR', 'orders', 'VP');
  add('R_DIRECTOR', 'inspections', 'V');
  add('R_DIRECTOR', 'payments', 'VP');
  add('R_DIRECTOR', 'stock', 'V');
  add('R_DIRECTOR', 'templates', 'V');
  add('R_DIRECTOR', 'settings', 'V');
  add('R_DIRECTOR', 'users', 'V');
  add('R_DIRECTOR', 'audit', 'V');

  // เจ้าหน้าที่พัสดุ
  add('R_PROCUREMENT', 'dashboard', 'V');
  add('R_PROCUREMENT', 'budget', 'V');
  add('R_PROCUREMENT', 'cases', 'VAE');
  add('R_PROCUREMENT', 'procure', 'VAER');
  add('R_PROCUREMENT', 'vendors', 'VAE');
  add('R_PROCUREMENT', 'orders', 'VAER');
  add('R_PROCUREMENT', 'inspections', 'VAER');
  add('R_PROCUREMENT', 'payments', 'V');
  add('R_PROCUREMENT', 'stock', 'VAE');

  // เจ้าหน้าที่การเงิน
  add('R_FINANCE', 'dashboard', 'V');
  add('R_FINANCE', 'budget', 'VAE');
  add('R_FINANCE', 'cases', 'V');
  add('R_FINANCE', 'procure', 'V');
  add('R_FINANCE', 'vendors', 'V');
  add('R_FINANCE', 'vendor_bank', 'VAE');
  add('R_FINANCE', 'orders', 'V');
  add('R_FINANCE', 'inspections', 'V');
  add('R_FINANCE', 'payments', 'VAER');
  add('R_FINANCE', 'stock', 'V');

  // ครู/บุคลากร
  add('R_STAFF', 'dashboard', 'V', 'OWN');
  add('R_STAFF', 'cases', 'VAE', 'OWN');
  add('R_STAFF', 'procure', 'V', 'OWN');
  add('R_STAFF', 'inspections', 'VAE', 'COMMITTEE');
  add('R_STAFF', 'stock', 'V');

  return rows;
}

function buildSettingsSeed_() {
  var rows = [];
  function s(key, value, type, group, label, opt) {
    opt = opt || {};
    rows.push({
      key: key, value: value, value_type: type, group: group, label_th: label,
      is_legal: !!opt.legal, verified: false, note: opt.note || ''
    });
  }

  // ทั่วไป / เอกสาร
  s('doc.font_family', 'TH Sarabun New', 'string', 'เอกสาร', 'ฟอนต์เริ่มต้นของเอกสาร');
  s('doc.paper', 'A4', 'enum', 'เอกสาร', 'ขนาดกระดาษเริ่มต้น');
  s('fiscal.current_be', '2570', 'number', 'ทั่วไป', 'ปีงบประมาณปัจจุบัน (พ.ศ.)');

  // ภาษี — ค่า "ใช้/ไม่ใช้" เป็นการตั้งค่า ส่วนอัตราเป็นข้อมูลตามกฎหมาย
  s('vat.enabled', 'false', 'bool', 'ภาษี', 'คิดภาษีมูลค่าเพิ่มเป็นค่าเริ่มต้น');
  s('vat.mode', 'SEPARATE', 'enum', 'ภาษี', 'วิธีคิด VAT เริ่มต้น (SEPARATE = แยก, INCLUSIVE = รวมในราคา)');
  s('vat.rate', '', 'number', 'ภาษี', 'อัตราภาษีมูลค่าเพิ่ม (%)',
    { legal: true, note: 'ไม่ได้ตั้งค่าให้ — กรอกตามประกาศที่มีผลบังคับใช้ แล้วกดยืนยัน' });
  s('wht.enabled', 'false', 'bool', 'ภาษี', 'หักภาษี ณ ที่จ่ายเป็นค่าเริ่มต้น');
  s('wht.rate', '1', 'number', 'ภาษี', 'อัตราหัก ณ ที่จ่าย (%)',
    { legal: true, note: 'ค่าตั้งต้นตาม Excel เดิม ยังไม่ได้ยืนยันกับระเบียบ/ประเภทงานปัจจุบัน' });

  // เงื่อนไขสัญญา (ค่าตั้งต้นตามตัวอย่างใน Excel เดิม แก้รายงานได้ที่แฟ้มงาน)
  s('terms.late_fee_percent', '0.2', 'number', 'เงื่อนไข', 'ค่าปรับรายวัน (ร้อยละของมูลค่า)',
    { legal: true, note: 'ค่าตั้งต้นตาม Excel เดิม ยังไม่ได้ยืนยันกับระเบียบปัจจุบัน' });
  s('terms.delivery_days', '1', 'number', 'เงื่อนไข', 'กำหนดส่งมอบเริ่มต้น (วัน)', { note: 'ค่าตัวอย่างจาก Excel เดิม' });
  s('terms.warranty_days', '15', 'number', 'เงื่อนไข', 'ระยะเวลารับประกันเริ่มต้น (วัน)', { note: 'ค่าตัวอย่างจาก Excel เดิม' });
  s('terms.fix_days', '15', 'number', 'เงื่อนไข', 'ระยะเวลาแก้ไขหากชำรุดเริ่มต้น (วัน)', { note: 'ค่าตัวอย่างจาก Excel เดิม' });
  s('terms.quote_validity_days', '30', 'number', 'เงื่อนไข', 'ระยะเวลายืนราคาเริ่มต้น (วัน)', { note: 'ค่าตัวอย่างจาก Excel เดิม' });

  // ระบบ
  s('workflow.warn_date_order', 'true', 'bool', 'ระบบ', 'เตือนเมื่อวันที่ของขั้นตอนย้อนลำดับ');
  s('workflow.allow_self_approval', 'false', 'bool', 'ระบบ', 'อนุญาตให้ผู้ขอซื้อ/ขอจ้างอนุมัติแฟ้มงานของตนเองในขั้นอนุมัติอื่น ๆ (ปกติปิดไว้)');
  s('backup.frequency', 'DAILY', 'enum', 'ระบบ', 'ความถี่สำรองข้อมูล (DAILY/WEEKLY)');
  s('backup.keep_count', '10', 'number', 'ระบบ', 'จำนวนชุดสำรองที่เก็บไว้');
  s('ui.undo_seconds', '10', 'number', 'หน้าจอ', 'เวลาที่ให้กด "เลิกทำ" หลังลบ (วินาที)');
  s('ui.theme', 'light', 'enum', 'หน้าจอ', 'ธีมเริ่มต้น (light/dark)');
  s('ui.font_scale', '100', 'number', 'หน้าจอ', 'ขนาดตัวอักษร (%)');

  return rows;
}

function buildSequenceSeed_() {
  function seq(id, name, prefix, format, digits, note) {
    return {
      seq_id: id, name_th: name, prefix: prefix, format: format, year_type: 'FISCAL',
      year_digits: digits, pad_width: 0, reset_policy: 'YEARLY', start_number: 1,
      current_year: '', last_number: 0, is_active: true
    };
  }
  return [
    seq('SEQ_MEMO', 'บันทึกข้อความ/รายงาน', '', '{seq}/{year}', 4),
    seq('SEQ_COMMAND', 'คำสั่งแต่งตั้ง', '', '{seq}/{year}', 4),
    seq('SEQ_ANNOUNCE', 'ประกาศ', '', '{seq}/{year}', 4),
    seq('SEQ_PO', 'ใบสั่งซื้อ', '', '{seq}/{year}', 4),
    seq('SEQ_WO', 'ใบสั่งจ้าง', '', '{seq}/{year}', 4),
    seq('SEQ_INSPECT', 'ใบตรวจรับพัสดุ', '', '{seq}/{year}', 4),
    seq('SEQ_BC', 'เลขคุม บค.', 'บค.', '{prefix} {seq}/{year}', 2),
    seq('SEQ_BJ', 'เลขคุม บจ.', 'บจ.', '{prefix} {seq}/{year}', 2)
  ];
}

function buildDocTypeSeed_() {
  // [รหัส, ชื่อ, ขั้นตอน, ประเภทงาน, ชุดเลข, ที่มา, ชนิด]
  var list = [
    ['REQ_START', 'บันทึกขอดำเนินโครงการ', 'S1', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['REQ_START_ATT', 'แบบประมาณการ (แนบท้ายขออนุมัติ)', 'S1', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['APPROVE_REQ', 'บันทึกขออนุมัติ', 'S2', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['ORDER_TOR', 'คำสั่งแต่งตั้งคณะกรรมการกำหนดขอบเขต (TOR)', 'S3', 'ALL', 'SEQ_COMMAND', 'EXCEL_REF', 'DOCUMENT'],
    ['TOR', 'ขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะ (TOR)', 'S4', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['TOR_ATT', 'รายละเอียดแนบท้าย TOR', 'S4', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['CONCUR', 'บันทึกขอความเห็นชอบ', 'S5', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['REPORT_BUY', 'รายงานขอซื้อ', 'S6', 'BUY', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['REPORT_HIRE', 'รายงานขอจ้าง', 'S6', 'HIRE', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['REPORT_ATT', 'รายละเอียดแนบท้ายรายงานขอซื้อ/ขอจ้าง', 'S6', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['PRICE_COMPARE', 'เอกสารเปรียบเทียบราคา', 'S7', 'ALL', '', 'PROJECT_SPEC', 'DOCUMENT'],
    ['QUOTE', 'ใบเสนอราคา', 'S7', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['NEGOTIATE', 'บันทึกหลักฐานต่อรองราคา', 'S7', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['RESULT_REPORT', 'รายงานผลการพิจารณา', 'S8', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['ANNOUNCE_REQ', 'ขออนุมัติประชาสัมพันธ์ประกาศผลผู้ชนะ', 'S8', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['ANNOUNCE', 'ประกาศผู้ชนะการเสนอราคา', 'S8', 'ALL', 'SEQ_ANNOUNCE', 'EXCEL_REF', 'DOCUMENT'],
    ['ORDER_INSPECT', 'คำสั่งแต่งตั้งคณะกรรมการตรวจรับพัสดุ', 'S9', 'ALL', 'SEQ_COMMAND', 'EXCEL_REF', 'DOCUMENT'],
    ['PO', 'ใบสั่งซื้อ', 'S10', 'BUY', 'SEQ_PO', 'EXCEL_REF', 'DOCUMENT'],
    ['WO', 'ใบสั่งจ้าง', 'S10', 'HIRE', 'SEQ_WO', 'EXCEL_REF', 'DOCUMENT'],
    ['PO_ATT', 'รายละเอียดแนบใบสั่งซื้อ/ใบสั่งจ้าง', 'S10', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['CONTRACT_BUY', 'สัญญาซื้อขาย', 'S10', 'BUY', '', 'PROJECT_SPEC', 'DOCUMENT'],
    ['CONTRACT_HIRE', 'สัญญาจ้าง', 'S10', 'HIRE', '', 'PROJECT_SPEC', 'DOCUMENT'],
    ['DELIVERY', 'ใบส่งของ/ใบส่งมอบงาน', 'S11', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['INSPECTION', 'ใบตรวจรับพัสดุ', 'S11', 'ALL', 'SEQ_INSPECT', 'EXCEL_REF', 'DOCUMENT'],
    ['INSPECT_REPORT', 'รายงานผลการตรวจรับ', 'S11', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['PAYMENT_REQ', 'บันทึกขออนุมัติจ่ายเงิน', 'S12', 'ALL', 'SEQ_MEMO', 'EXCEL_REF', 'DOCUMENT'],
    ['PURCHASE_SUMMARY', 'ใบสรุปผลการจัดซื้อจัดจ้าง', 'S12', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['WHT_CERT', 'ใบรับรองการหักภาษี ณ ที่จ่าย', 'S12', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['RECEIPT_VOUCHER', 'ใบสำคัญรับเงิน', 'S12', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['LOAN_BC', 'บันทึกขออนุมัติเบิก (บค.)', 'S12', 'ALL', 'SEQ_BC', 'EXCEL_REF', 'DOCUMENT'],
    ['LOAN_BJ', 'บันทึกขออนุมัติเบิก (บจ.)', 'S12', 'ALL', 'SEQ_BJ', 'EXCEL_REF', 'DOCUMENT'],
    ['RECEIPT_PASTE', 'ใบติดใบเสร็จรับเงิน', 'S12', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['MATERIAL_ISSUE', 'ใบเบิกวัสดุ', 'S13', 'ALL', '', 'EXCEL_REF', 'DOCUMENT'],
    ['STOCK_LEDGER', 'บัญชีวัสดุ', 'S13', 'ALL', '', 'EXCEL_REF', 'REPORT'],
    ['R_REGISTER', 'ทะเบียนคุมการจัดซื้อจัดจ้าง', 'REPORT', 'ALL', '', 'PROJECT_SPEC', 'REPORT'],
    ['R_BUDGET', 'รายงานสรุปการใช้จ่ายงบประมาณ', 'REPORT', 'ALL', '', 'PROJECT_SPEC', 'REPORT']
  ];
  return list.map(function (r, i) {
    return {
      doc_type: r[0], name_th: r[1], step: r[2], case_type: r[3], seq_id: r[4],
      source: r[5], kind: r[6], sort_order: i + 1, is_active: true
    };
  });
}

/** เติมค่าเริ่มต้นและคอลัมน์ร่วมให้ระเบียนตั้งต้น คืนออบเจ็กต์ใหม่ */
function applyRowDefaults_(tableDef, row, ctx) {
  var out = {};
  var nowIso = (ctx && ctx.nowIso) || '';
  getFullColumns_(tableDef).forEach(function (c) {
    var v = row[c.name];
    if (v === undefined) {
      if (c.defaultValue !== undefined) v = c.defaultValue;
      else if (c.name === 'created_at' || c.name === 'updated_at') v = nowIso;
      else if (c.name === 'created_by' || c.name === 'updated_by') v = 'system';
      else v = '';
    }
    out[c.name] = v;
  });
  return out;
}

/**
 * ตรวจความถูกต้องของข้อมูลตั้งต้นเทียบกับ Schema
 * (คอลัมน์จำเป็น, ชนิดข้อมูล, enum, pk ซ้ำ, unique, FK)
 * @return {string[]} ข้อผิดพลาด (ว่าง = ผ่าน)
 */
function validateSeed_(seed, ctx, tables) {
  tables = tables || TABLES;
  var errors = [];
  var byName = {};
  tables.forEach(function (t) { byName[t.name] = t; });

  // ใส่ค่าเริ่มต้นก่อนตรวจ
  var full = {};
  Object.keys(seed).forEach(function (tn) {
    var t = byName[tn];
    if (!t) { errors.push('ข้อมูลตั้งต้นอ้างตารางที่ไม่มี: ' + tn); return; }
    full[tn] = seed[tn].map(function (r) { return applyRowDefaults_(t, r, ctx); });
  });

  // ตัวช่วยตรวจ FK: เก็บชุดค่า pk ของแต่ละตารางที่มีข้อมูลตั้งต้น
  var pkSets = {};
  Object.keys(full).forEach(function (tn) {
    var t = byName[tn];
    if (t.pk.length === 1) {
      pkSets[tn] = {};
      full[tn].forEach(function (r) { pkSets[tn][String(r[t.pk[0]])] = true; });
    }
  });

  Object.keys(full).forEach(function (tn) {
    var t = byName[tn];
    var cols = getFullColumns_(t);
    var seenPk = {};
    var seenUnique = {};
    full[tn].forEach(function (r, idx) {
      var where = tn + '[' + idx + ']';
      cols.forEach(function (c) {
        var v = r[c.name];
        var blank = isBlank_(v);
        if (c.required && blank) errors.push(where + '.' + c.name + ': จำเป็นต้องมีค่า');
        if (blank) return;
        if (c.type === 'bool' && typeof v !== 'boolean') errors.push(where + '.' + c.name + ': ต้องเป็น true/false');
        if ((c.type === 'int' || c.type === 'number' || c.type === 'money') && typeof v !== 'number') {
          errors.push(where + '.' + c.name + ': ต้องเป็นตัวเลข');
        }
        if (c.type === 'int' && typeof v === 'number' && Math.floor(v) !== v) errors.push(where + '.' + c.name + ': ต้องเป็นจำนวนเต็ม');
        if (c.type === 'enum' && c.values.indexOf(v) < 0) errors.push(where + '.' + c.name + ': ค่า "' + v + '" ไม่อยู่ใน enum');
        if (c.type === 'date' && !parseDateParts_(v)) errors.push(where + '.' + c.name + ': วันที่ไม่ถูกต้อง');
        if (c.listOf) {
          String(v).split(',').forEach(function (part) {
            part = part.trim();
            if (part && c.listOf.indexOf(part) < 0) errors.push(where + '.' + c.name + ': ค่า "' + part + '" ไม่ถูกต้อง');
          });
        }
        if (c.fk) {
          var p = c.fk.split('.');
          if (!pkSets[p[0]] || !pkSets[p[0]][String(v)]) {
            errors.push(where + '.' + c.name + ': FK ' + c.fk + ' ไม่พบค่า "' + v + '" ในข้อมูลตั้งต้น');
          }
        }
      });
      var pkVal = t.pk.map(function (k) { return String(r[k]); }).join('||');
      if (seenPk[pkVal]) errors.push(where + ': pk ซ้ำ ' + pkVal);
      seenPk[pkVal] = true;
      (t.unique || []).forEach(function (u) {
        var key = u.map(function (k) { return String(r[k]); }).join('||');
        if (u.every(function (k) { return isBlank_(r[k]); })) return;
        var mapKey = u.join('+') + ':' + key;
        if (seenUnique[mapKey]) errors.push(where + ': unique ซ้ำ ' + mapKey);
        seenUnique[mapKey] = true;
      });
    });
  });

  // ตรวจความหมายเฉพาะข้อมูลตั้งต้น
  if (seed.ProcurementMethods) {
    seed.ProcurementMethods.forEach(function (m) {
      if (m.is_verified === true) errors.push('ProcurementMethods ' + m.method_id + ': ข้อมูลตั้งต้นห้ามตั้ง is_verified = true');
      if (m.min_amount !== undefined || m.max_amount !== undefined) {
        errors.push('ProcurementMethods ' + m.method_id + ': ห้ามตั้งวงเงินในข้อมูลตั้งต้น (ต้องให้ผู้มีหน้าที่กรอก)');
      }
    });
  }
  if (seed.Settings) {
    seed.Settings.forEach(function (s) {
      if (s.is_legal && s.verified === true) errors.push('Settings ' + s.key + ': ค่าตามกฎหมายห้ามตั้ง verified = true');
    });
  }
  return errors;
}

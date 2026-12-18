/**
 * Docs.gs  (server/Docs.gs)
 * ระบบเอกสาร Phase 5: แม่แบบมีเวอร์ชัน, สร้างหน้าเอกสาร (A4), เลขที่เอกสารอัตโนมัติ, พิมพ์ทีละฉบับ/เป็นชุด
 * หลักการ: กรอกข้อมูลครั้งเดียวในแฟ้มงาน เอกสารทุกฉบับดึงไปใช้ ไม่ต้องกรอกซ้ำและไม่มีสูตรให้ลิงก์ผิด
 */

var DOC_MAX_BODY_ = 45000;
var DOC_SNAPSHOT_MAX_ = 45000;

/** วันที่ใน CaseDates ที่ใช้เป็น "วันที่เอกสาร" ของแต่ละชนิด (กรอกที่ขั้นตอนครั้งเดียว) */
var DOC_DATE_KEY_ = {
  REQ_START: 'REQ_START', REQ_START_ATT: 'REQ_START', APPROVE_REQ: 'APPROVE', ORDER_TOR: 'TOR_ORDER',
  CONCUR: 'CONCUR', REPORT_BUY: 'REPORT', REPORT_HIRE: 'REPORT', REPORT_ATT: 'REPORT',
  QUOTE: 'QUOTE', PRICE_COMPARE: 'QUOTE', NEGOTIATE: 'QUOTE', RESULT_REPORT: 'RESULT',
  ANNOUNCE_REQ: 'ANNOUNCE_REQ', ANNOUNCE: 'WINNER_ANNOUNCE', ORDER_INSPECT: 'INSPECT_ORDER', PO: 'ORDER', WO: 'ORDER', PO_ATT: 'ORDER'
};

/** ข้อมูลที่ต้องมีก่อนพิมพ์ (ไม่มีก็พิมพ์ได้ แต่เตือนและเว้นเส้นประไว้) */
var DOC_NEEDS_ = {
  ORDER_TOR: ['tor'], TOR: ['tor'], ORDER_INSPECT: ['inspect'],
  PRICE_COMPARE: ['winner'], NEGOTIATE: ['winner'], RESULT_REPORT: ['winner'], ANNOUNCE_REQ: ['winner'], ANNOUNCE: ['winner'],
  PO: ['winner', 'order'], WO: ['winner', 'order'], PO_ATT: ['winner', 'order']
};
var DOC_NEED_TEXT_ = {
  tor: 'ยังไม่ได้บันทึกคณะกรรมการ TOR (หน้าแฟ้มงาน ขั้นตอนแต่งตั้งกรรมการ)',
  inspect: 'ยังไม่ได้บันทึกคณะกรรมการตรวจรับ (หน้าแฟ้มงาน ขั้นตอนแต่งตั้งกรรมการ)',
  winner: 'ยังไม่ได้เลือกผู้ชนะการเสนอราคา (หน้าแฟ้มงาน ขั้นตอนเสนอราคา)',
  order: 'ยังไม่ได้สร้างใบสั่งซื้อ/ใบสั่งจ้างในแฟ้มงาน'
};

/** ชื่อเรียกตัวแปรที่พบบ่อย ไว้บอกผู้ใช้ว่าข้อมูลไหนยังว่าง */
var DOC_VAR_LABELS_ = {
  'school.name': 'ชื่อโรงเรียน (เมนู ข้อมูลโรงเรียน)', 'school.address': 'ที่อยู่โรงเรียน', 'school.affiliation': 'สังกัด (เมนู ข้อมูลโรงเรียน)',
  'case.department': 'ฝ่าย/กลุ่มงานของผู้ขอ', 'case.purpose_html': 'เหตุผลและความจำเป็น', 'case.reference_price': 'ราคากลาง', 'case.price_source': 'ได้ราคามาจาก',
  'requester.name': 'ชื่อผู้ขอ', 'activity.name': 'กิจกรรม', 'project.name': 'โครงการ', 'source.name': 'แหล่งงบประมาณ',
  'vendor.name': 'ผู้ขาย/ผู้รับจ้าง', 'vendor.address': 'ที่อยู่ผู้ขาย', 'vendor.tax_id': 'เลขผู้เสียภาษีผู้ขาย', 'winner.price': 'ราคาของผู้ชนะ', 'winner.reason': 'เหตุผลที่คัดเลือก',
  'sign.director.name': 'ชื่อผู้อำนวยการ (เมนู ผู้ลงนามในเอกสาร)', 'sign.director.position': 'ตำแหน่งผู้อำนวยการ',
  'sign.procurement.name': 'ชื่อเจ้าหน้าที่พัสดุ (เมนู ผู้ลงนามในเอกสาร)', 'sign.procurement.position': 'ตำแหน่งเจ้าหน้าที่พัสดุ',
  'sign.head_officer.name': 'ชื่อหัวหน้าเจ้าหน้าที่', 'sign.finance.name': 'ชื่อเจ้าหน้าที่การเงิน',
  'terms.delivery_days': 'กำหนดส่งมอบ (วัน)', 'terms.delivery_place': 'สถานที่ส่งมอบ', 'terms.scope_html': 'ขอบเขตงาน', 'terms.acceptance_html': 'เงื่อนไขการตรวจรับ',
  'terms.warranty_days': 'ระยะรับประกัน', 'terms.fix_days': 'ระยะแก้ไข', 'terms.late_fee_percent': 'ค่าปรับรายวัน', 'terms.quote_validity_days': 'ระยะยืนราคา',
  'order.doc_no': 'เลขที่ใบสั่ง', 'order.due_date': 'วันครบกำหนดส่งมอบ', 'doc.no': 'เลขที่เอกสาร (ยังไม่ออกเลข)',
  'tor_committee.order_no': 'เลขที่คำสั่งแต่งตั้ง TOR', 'inspect_committee.order_no': 'เลขที่คำสั่งแต่งตั้งตรวจรับ'
};

// ---------- เลขที่/วันที่ที่ใช้กับเอกสารแต่ละชนิด ----------

function docTypeRow_(docType) {
  var t = dbGet_('DocTypes', docType);
  if (!t || !toBool_(t.is_active)) throw appError_('NOT_FOUND', 'ไม่พบประเภทเอกสาร ' + docType);
  return t;
}

function docIssuedList_(caseId) {
  return dbList_('DocIssued', { where: function (d) { return d.case_id === caseId; } });
}

function docActiveIssued_(caseId, docType) {
  return docIssuedList_(caseId).filter(function (d) { return d.doc_type === docType && d.status === 'ISSUED'; })[0] || null;
}

/** วันที่เอกสารที่จะใช้: ที่ระบุ → ที่บันทึกในขั้นตอน → วันนี้ */
function docDefaultDate_(caseId, docType) {
  var key = DOC_DATE_KEY_[docType];
  if (key) {
    var d = dbGet_('CaseDates', { case_id: caseId, date_key: key });
    if (d && d.doc_date) return String(d.doc_date).substring(0, 10);
  }
  return todayIso_();
}

/** เลขที่ที่บันทึกไว้แล้วในที่อื่นของแฟ้มงาน (คำสั่งแต่งตั้ง/ใบสั่ง) เพื่อไม่ต้องกรอกซ้ำ */
function docExistingNumber_(caseId, docType) {
  if (docType === 'ORDER_TOR' || docType === 'ORDER_INSPECT') {
    var h = committeeOf_(caseId, docType === 'ORDER_TOR' ? 'TOR' : 'INSPECT');
    return h && h.order_no ? String(h.order_no) : '';
  }
  if (docType === 'PO' || docType === 'WO' || docType === 'PO_ATT') {
    var o = activeOrderOf_(caseId);
    return o && o.doc_no ? String(o.doc_no) : '';
  }
  return '';
}

// ---------- แม่แบบ ----------

function tplId_(docType) { return 'TPL-' + docType; }

function tplVersions_(docType) {
  return dbList_('DocTemplates', { where: function (t) { return t.doc_type === docType; } })
    .sort(function (a, b) { return Number(b.version) - Number(a.version); });
}

function tplActive_(docType) {
  return tplVersions_(docType).filter(function (t) { return toBool_(t.is_active); })[0] || null;
}

function tplMargins_(raw) {
  var m = DEFAULT_MARGINS_;
  try { var j = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {}); if (j && typeof j === 'object') m = Object.assign({}, DEFAULT_MARGINS_, j); } catch (e) { /* ใช้ค่าเริ่มต้น */ }
  ['top', 'right', 'bottom', 'left'].forEach(function (k) { var n = Number(m[k]); m[k] = isFinite(n) && n >= 5 && n <= 60 ? n : DEFAULT_MARGINS_[k]; });
  return m;
}

function tplClean_(p) {
  var errors = {};
  var body = String(p.html_body === undefined || p.html_body === null ? '' : p.html_body).replace(/\r\n/g, '\n');
  var head = String(p.header_html || '').replace(/\r\n/g, '\n');
  var foot = String(p.footer_html || '').replace(/\r\n/g, '\n');
  if (!body.trim()) errors.html_body = 'เนื้อหาแม่แบบว่างไม่ได้';
  if (body.length > DOC_MAX_BODY_) errors.html_body = 'เนื้อหายาวเกิน ' + DOC_MAX_BODY_ + ' ตัวอักษร';
  if (head.length > 10000) errors.header_html = 'หัวกระดาษยาวเกิน 10,000 ตัวอักษร';
  if (foot.length > 10000) errors.footer_html = 'ท้ายกระดาษยาวเกิน 10,000 ตัวอักษร';
  [['html_body', body], ['header_html', head], ['footer_html', foot]].forEach(function (x) {
    if (errors[x[0]] || !x[1]) return;
    try { tplParse_(x[1]); } catch (e) { errors[x[0]] = e.message; }
  });
  // ห้ามมีสคริปต์/ตัวจัดการเหตุการณ์ในแม่แบบ (กันแม่แบบที่นำเข้ามาแอบรันโค้ด)
  [['html_body', body], ['header_html', head], ['footer_html', foot]].forEach(function (x) {
    if (errors[x[0]]) return;
    if (/<\s*(script|iframe|object|embed|link|meta|base|form)\b/i.test(x[1]) || /\son[a-z]+\s*=/i.test(x[1]) || /javascript\s*:/i.test(x[1])) {
      errors[x[0]] = 'ไม่อนุญาตให้มีสคริปต์หรือองค์ประกอบที่รันโค้ดในแม่แบบ';
    }
  });
  var font = String(p.font_family || 'TH Sarabun New').trim();
  if (!/^[A-Za-z0-9ก-๛ _\-]{1,60}$/.test(font)) errors.font_family = 'ชื่อฟอนต์ไม่ถูกต้อง';
  var margins = tplMargins_(p.margins);
  if (Object.keys(errors).length) throw appError_('VALIDATION', 'แม่แบบไม่ถูกต้อง: ' + Object.keys(errors).map(function (k) { return errors[k]; }).join(' / '), { fields: errors });
  return { html_body: body, header_html: head, footer_html: foot, font_family: font, margins: margins };
}

/** บันทึกเป็นเวอร์ชันใหม่และเปิดใช้ (เวอร์ชันเก่าเก็บไว้ย้อนกลับได้) */
function tplSaveVersion_(docType, name, clean, note, isDefault) {
  return dbRun_(function () {
    docTypeRow_(docType);
    var vers = tplVersions_(docType);
    var next = vers.length ? Number(vers[0].version) + 1 : 1;
    vers.forEach(function (v) {
      if (toBool_(v.is_active)) dbUpdate_('DocTemplates', { tpl_id: v.tpl_id, version: v.version }, { is_active: false }, { note: 'ปิดเวอร์ชันเดิม (เปิดเวอร์ชัน ' + next + ')' });
    });
    return dbInsert_('DocTemplates', {
      tpl_id: tplId_(docType), version: next, doc_type: docType, name: name, html_body: clean.html_body,
      header_html: clean.header_html, footer_html: clean.footer_html, paper: 'A4', margins_json: JSON.stringify(clean.margins),
      font_family: clean.font_family, is_active: true, is_default: !!isDefault, change_note: note || ''
    }, { note: 'แม่แบบ ' + docType + ' เวอร์ชัน ' + next });
  });
}

function docEnsureSettings_() {
  var defs = [
    ['doc.regulation_ref', 'ระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560', 'ชื่อระเบียบที่อ้างในเอกสาร', true, 'ตั้งตามชื่อระเบียบที่โรงเรียนใช้อยู่ ตรวจกับแหล่งทางการแล้วกดยืนยัน'],
    ['doc.act_ref', 'พระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560', 'ชื่อกฎหมายที่อ้างในเอกสาร', true, 'ตรวจกับแหล่งทางการแล้วกดยืนยัน'],
    ['doc.clause_method', '', 'ข้อของระเบียบสำหรับวิธีจัดซื้อจัดจ้างที่ใช้ (พิมพ์ในบันทึกขออนุมัติ)', true, 'เว้นว่างไว้ ผู้ใช้กรอกเมื่อตรวจกับระเบียบปัจจุบัน เช่น "ข้อ xx" — ระบบไม่ได้ตั้งให้'],
    ['doc.clause_tor_committee', '', 'ข้อของระเบียบเรื่องคณะกรรมการกำหนดขอบเขตงาน', true, 'เว้นว่างไว้ ผู้ใช้กรอกเอง'],
    ['doc.clause_inspect_committee', '', 'ข้อของระเบียบเรื่องคณะกรรมการตรวจรับพัสดุ', true, 'เว้นว่างไว้ ผู้ใช้กรอกเอง']
  ];
  defs.forEach(function (d) {
    if (dbGet_('Settings', d[0], { includeDeleted: true })) return;
    dbInsert_('Settings', { key: d[0], value: d[1], value_type: 'string', group: 'เอกสาร', label_th: d[2], is_legal: d[3], verified: false, note: d[4] }, { note: 'เพิ่มค่าตั้งของระบบเอกสาร' });
  });
}

/** ใส่แม่แบบมาตรฐาน (ไม่ทับที่ผู้ใช้แก้ไว้; ถ้าใช้แม่แบบมาตรฐานเดิมอยู่และโค้ดมีเวอร์ชันใหม่กว่า จะเพิ่มเป็นเวอร์ชันใหม่ให้) */
function tplSeedDefaults_() {
  var defs = docDefaultTemplates_();
  var report = { added: 0, updated: 0, kept: 0 };
  dbRun_(function () {
    docEnsureSettings_();
    Object.keys(defs).forEach(function (docType) {
      if (!dbGet_('DocTypes', docType)) return;
      var d = defs[docType];
      var clean = tplClean_({ html_body: d.body, header_html: '', footer_html: '', font_family: 'TH Sarabun New', margins: d.margins });
      var act = tplActive_(docType);
      if (!act) { tplSaveVersion_(docType, d.name, clean, 'แม่แบบมาตรฐานของระบบ', true); report.added++; return; }
      if (toBool_(act.is_default) && String(act.html_body).replace(/\s+$/, '') !== String(clean.html_body).replace(/\s+$/, '')) {   // ไม่เทียบช่องว่างท้ายข้อความ (ชีต/ไฟล์ตัดท้ายให้)
        tplSaveVersion_(docType, d.name, clean, 'อัปเดตแม่แบบมาตรฐานของระบบ', true); report.updated++;
      } else report.kept++;
    });
  });
  return report;
}

// ---------- หน้าเอกสาร (HTML เต็มหน้า พร้อมสไตล์ A4) ----------

var DOC_CSS_ = [
  'html,body{margin:0;padding:0}',
  'body{color:#000;font-size:16pt;line-height:1.28;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
  '.doc{box-sizing:border-box;word-wrap:break-word}',
  '.doc p{margin:0 0 .35em}',
  '.doc .ind{text-indent:2.2em;text-align:justify}',
  '.doc .center{text-align:center}',
  '.doc .small{font-size:13pt}',
  '.doc hr.thin{border:0;border-top:1px solid #000;margin:.3em 0 .6em}',
  '.doc .memo-head{display:flex;align-items:center;justify-content:center;gap:12px;margin-bottom:.3em}',
  '.doc .memo-title{font-size:26pt;font-weight:bold;text-align:center}',
  '.doc img.logo{height:2.6cm;width:auto;max-width:4cm;object-fit:contain}',
  '.doc table{border-collapse:collapse}',
  '.doc table.plain{width:100%}',
  '.doc table.plain td{padding:0 4px;vertical-align:top;border:0}',
  '.doc table.items{width:100%;margin:.4em 0}',
  '.doc table.items th,.doc table.items td{border:1px solid #000;padding:1px 6px;vertical-align:top}',
  '.doc table.items th{text-align:center;font-weight:bold}',
  '.doc td.c{text-align:center}.doc td.r{text-align:right}',
  '.doc tr{page-break-inside:avoid}',
  '.doc .sig{margin:1.1em 0 .4em 38%;text-align:center;page-break-inside:avoid}',
  '.doc table.sigs .sig{margin:1em 0 .2em}',
  '.doc .box{border:1px solid #000;padding:6px 10px;margin-top:.8em;page-break-inside:avoid}',
  '.doc .fill{color:#555;letter-spacing:0}',
  '@media screen{body{background:#e8ebf0}.doc{background:#fff;width:210mm;min-height:297mm;margin:14px auto;box-shadow:0 2px 10px rgba(0,0,0,.18)}}',
  '@media print{body{background:#fff}.doc{width:auto;margin:0;box-shadow:none}.doc+.doc{page-break-before:always}}'
].join('\n');

/**
 * ประกอบหน้าเอกสาร 1 ฉบับขึ้นไป
 * @param {Array<{html:string,margins:object,font:string}>} parts
 */
function docPage_(title, parts, fontCss) {
  var pageRules = [], docs = [];
  parts.forEach(function (p, i) {
    var m = p.margins || DEFAULT_MARGINS_;
    pageRules.push('@page p' + i + '{size:A4;margin:' + m.top + 'mm ' + m.right + 'mm ' + m.bottom + 'mm ' + m.left + 'mm}');
    var pad = 'padding:' + m.top + 'mm ' + m.right + 'mm ' + m.bottom + 'mm ' + m.left + 'mm';
    var font = (p.font || 'TH Sarabun New').replace(/'/g, '');
    docs.push('<section class="doc d' + i + '" style="font-family:\'' + tplEscape_(font) + '\',\'THSarabunNew\',\'TH SarabunPSK\',Sarabun,Tahoma,sans-serif">' + p.html + '</section>');
    pageRules.push('.d' + i + '{page:p' + i + '}@media screen{.d' + i + '{' + pad + '}}');
  });
  return '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>' + tplEscape_(title) + '</title><style>' +
    (fontCss || '') + '\n' + DOC_CSS_ + '\n' + pageRules.join('\n') + '</style></head><body>' + docs.join('\n') + '</body></html>';
}

function docLayout_(tpl, data) {
  var body = tplRender_(tplParse_(tpl.html_body), data);
  var head = tpl.header_html ? tplRender_(tplParse_(tpl.header_html), data) : { html: '', empty: [], unknown: [] };
  var foot = tpl.footer_html ? tplRender_(tplParse_(tpl.footer_html), data) : { html: '', empty: [], unknown: [] };
  var empty = {}, unknown = {};
  [body, head, foot].forEach(function (r) { r.empty.forEach(function (x) { empty[x] = true; }); r.unknown.forEach(function (x) { unknown[x] = true; }); });
  return {
    html: (head.html ? '<div class="doc-head">' + head.html + '</div>' : '') + body.html + (foot.html ? '<div class="doc-foot">' + foot.html + '</div>' : ''),
    empty: Object.keys(empty), unknown: Object.keys(unknown)
  };
}

function docEmptyLabels_(paths) {
  return paths.map(function (p) { return DOC_VAR_LABELS_[p] || p; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
}

// ---------- ข้อมูลสำหรับเรนเดอร์ ----------

function docBuildData_(caseId, docType, issued) {
  var live = true, data;
  if (issued && !isBlank_(issued.snapshot_json)) {
    try { data = JSON.parse(issued.snapshot_json); live = false; } catch (e) { data = null; }
  }
  if (!data) {
    var date = issued && issued.doc_date ? String(issued.doc_date).substring(0, 10) : docDefaultDate_(caseId, docType);
    var no = issued && issued.doc_no ? issued.doc_no : docExistingNumber_(caseId, docType);
    data = docContext_(caseId, { docNo: no, docDate: date });
  }
  return { data: docWithLogo_(data), live: live };
}

function docRenderOne_(caseId, docType, issued, tplOverride) {
  var t = docTypeRow_(docType);
  var tpl = tplOverride || null;
  if (!tpl) {
    if (issued && issued.tpl_id) tpl = dbGet_('DocTemplates', { tpl_id: issued.tpl_id, version: issued.tpl_version });
    if (!tpl) tpl = tplActive_(docType);
  }
  if (!tpl) throw appError_('NOT_FOUND', 'ยังไม่มีแม่แบบของเอกสาร "' + t.name_th + '" (สร้างได้ที่เมนู แม่แบบเอกสาร)');
  var built = docBuildData_(caseId, docType, issued);
  var lay = docLayout_(tpl, built.data);
  return {
    doc_type: docType, name: t.name_th, html: lay.html, margins: tplMargins_(tpl.margins_json), font: tpl.font_family || 'TH Sarabun New',
    empty: docEmptyLabels_(lay.empty), unknown: lay.unknown, tpl_version: tpl.version, tpl_is_default: toBool_(tpl.is_default),
    from_snapshot: !built.live, doc_no: built.data.doc && built.data.doc.no || ''
  };
}

function docRequirePrint_(ctx) {
  if (!(can_(ctx, 'procure', 'print') || can_(ctx, 'cases', 'print'))) throw appError_('FORBIDDEN', 'คุณไม่มีสิทธิ์พิมพ์เอกสาร');
}

// ---------- API: เอกสารของแฟ้มงาน ----------

function docList_(ctx, p) {
  docRequirePrint_(ctx);
  var c = loadCaseFor_(ctx, p.case_id);
  var data = docContext_(c.case_id, {});
  var have = { tor: data.tor_committee.exists, inspect: data.inspect_committee.exists, winner: data.winner.exists, order: data.order.exists };
  var issuedAll = docIssuedList_(c.case_id);
  var rows = dbList_('DocTypes', { where: function (t) { return toBool_(t.is_active) && (t.case_type === 'ALL' || t.case_type === c.case_type); } })
    .sort(function (a, b) { return Number(a.sort_order) - Number(b.sort_order); })
    .map(function (t) {
      var tpl = tplActive_(t.doc_type);
      var needs = (DOC_NEEDS_[t.doc_type] || []).filter(function (k) { return !have[k]; }).map(function (k) { return DOC_NEED_TEXT_[k]; });
      var issued = issuedAll.filter(function (d) { return d.doc_type === t.doc_type; }).sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; }).map(function (d) {
        return { doc_id: d.doc_id, doc_no: d.doc_no, doc_date: d.doc_date, status: d.status, cancel_reason: d.cancel_reason || '', tpl_version: d.tpl_version };
      });
      return {
        doc_type: t.doc_type, name: t.name_th, step: t.step, step_label: STEP_LABELS[t.step] || (t.step === 'REPORT' ? 'รายงาน' : t.step),
        kind: t.kind, has_template: !!tpl, numbered: !isBlank_(t.seq_id), seq_id: t.seq_id || '', needs: needs,
        existing_no: docExistingNumber_(c.case_id, t.doc_type), default_date: docDefaultDate_(c.case_id, t.doc_type), issued: issued
      };
    });
  var general = [];
  if (!data.school.name || /กรุณากรอก/.test(data.school.name)) general.push('ยังไม่ได้กรอกชื่อโรงเรียน (เมนู ข้อมูลโรงเรียน)');
  if (!data.sign.director.name) general.push('ยังไม่ได้กรอกชื่อผู้อำนวยการ (เมนู ผู้ลงนามในเอกสาร)');
  if (!data.sign.procurement.name) general.push('ยังไม่ได้กรอกชื่อเจ้าหน้าที่พัสดุ (เมนู ผู้ลงนามในเอกสาร)');
  return { case_id: c.case_id, docs: rows, general_warnings: general };
}

function docRender_(ctx, p) {
  docRequirePrint_(ctx);
  var c = loadCaseFor_(ctx, p.case_id);
  var issued = p.doc_id ? dbGet_('DocIssued', p.doc_id) : docActiveIssued_(c.case_id, p.doc_type);
  if (issued && issued.case_id !== c.case_id) throw appError_('NOT_FOUND', 'ไม่พบเอกสารที่ออกแล้วของแฟ้มงานนี้');
  var r = docRenderOne_(c.case_id, p.doc_type, issued);
  r.html = docPage_(r.name, [r], '');
  r.issued = issued ? { doc_id: issued.doc_id, doc_no: issued.doc_no, doc_date: issued.doc_date, status: issued.status } : null;
  r.title = r.name + (r.doc_no ? ' เลขที่ ' + r.doc_no : '');
  return r;
}

function docRenderMany_(ctx, p) {
  docRequirePrint_(ctx);
  var c = loadCaseFor_(ctx, p.case_id);
  var types = Array.isArray(p.doc_types) ? p.doc_types : [];
  if (!types.length) throw appError_('VALIDATION', 'กรุณาเลือกเอกสารอย่างน้อย 1 ฉบับ');
  if (types.length > 40) throw appError_('VALIDATION', 'เลือกได้ไม่เกิน 40 ฉบับต่อครั้ง');
  var parts = [], warnings = [];
  types.forEach(function (t) {
    var r = docRenderOne_(c.case_id, t, docActiveIssued_(c.case_id, t));
    parts.push(r);
    if (r.empty.length || r.unknown.length) warnings.push({ doc_type: t, name: r.name, empty: r.empty, unknown: r.unknown });
  });
  return { html: docPage_((c.title || 'เอกสาร') + ' (ชุดเอกสาร)', parts, ''), count: parts.length, warnings: warnings };
}

/** ออกเลขที่และบันทึกเอกสารที่มีเลขที่ (เลขที่จะไม่ถูกนำกลับมาใช้ใหม่แม้ยกเลิก) */
function docIssue_(ctx, p) {
  docRequirePrint_(ctx);
  var c = loadCaseFor_(ctx, p.case_id);
  var t = docTypeRow_(p.doc_type);
  if (isBlank_(t.seq_id)) throw appError_('RULE', '"' + t.name_th + '" ไม่มีเลขที่เอกสาร ไม่ต้องออกเลข พิมพ์ได้โดยตรง');
  if (c.status === 'Cancelled') throw appError_('RULE', 'แฟ้มงานที่ยกเลิกแล้วออกเลขเอกสารไม่ได้');
  var tpl = tplActive_(p.doc_type);
  if (!tpl) throw appError_('NOT_FOUND', 'ยังไม่มีแม่แบบของเอกสารนี้');
  var exist = docActiveIssued_(c.case_id, p.doc_type);
  if (exist) throw appError_('RULE', 'ออกเลขที่แล้ว (เลขที่ ' + (exist.doc_no || '-') + ') หากต้องการออกใหม่ ให้ยกเลิกฉบับเดิมพร้อมเหตุผลก่อน');
  var date = isBlank_(p.doc_date) ? docDefaultDate_(c.case_id, p.doc_type) : String(p.doc_date).substring(0, 10);
  if (!isRealDate_(date)) throw appError_('VALIDATION', 'วันที่เอกสารไม่ถูกต้อง', { fields: { doc_date: 'รูปแบบ ปปปป-ดด-วว (ค.ศ.)' } });

  var manual = isBlank_(p.manual_no) ? '' : String(p.manual_no).trim();
  if (manual && (manual.length > 60 || manual.charAt(0) === '=')) throw appError_('VALIDATION', 'เลขที่เอกสารไม่ถูกต้อง', { fields: { manual_no: 'ยาวเกิน 60 ตัวอักษรหรือขึ้นต้นด้วย =' } });
  if (manual) {
    var dup = dbList_('DocIssued', { where: function (d) { return d.doc_type === p.doc_type && d.status === 'ISSUED' && d.doc_no === manual; } })[0];
    if (dup) throw appError_('RULE', 'เลขที่ ' + manual + ' ถูกใช้แล้วกับเอกสารชนิดนี้ (แฟ้ม ' + dup.case_id + ')');
  }

  return dbRun_(function () {
    var number = manual || '';
    if (!number) {
      try { number = issueDocNumber_(t.seq_id, date).doc_no; }
      catch (e) { throw appError_('RULE', e.message || 'ออกเลขที่ไม่สำเร็จ'); }
    }
    // เลขที่/วันที่ที่ต้องเหมือนกันทั้งระบบ: ใส่ให้คำสั่งแต่งตั้งและใบสั่งอัตโนมัติ (ถ้ายังว่าง)
    if (p.doc_type === 'ORDER_TOR' || p.doc_type === 'ORDER_INSPECT') {
      var h = committeeOf_(c.case_id, p.doc_type === 'ORDER_TOR' ? 'TOR' : 'INSPECT');
      if (h && isBlank_(h.order_no)) dbUpdate_('Committees', h.committee_id, { order_no: number, order_date: date }, { note: 'ใส่เลขที่คำสั่งจากการออกเลขเอกสาร' });
    }
    if (p.doc_type === 'PO' || p.doc_type === 'WO') {
      var o = activeOrderOf_(c.case_id);
      if (o && isBlank_(o.doc_no)) dbUpdate_('Orders', o.order_id, { doc_no: number, order_date: o.order_date || date }, { note: 'ใส่เลขที่ใบสั่งจากการออกเลขเอกสาร' });
    }
    var key = DOC_DATE_KEY_[p.doc_type];
    if (key && !dbGet_('CaseDates', { case_id: c.case_id, date_key: key })) setCaseDate_(c.case_id, key, date, 'จากการออกเลขเอกสาร');

    var data = docContext_(c.case_id, { docNo: number, docDate: date });
    var snap = JSON.stringify(data);
    var row = dbInsert_('DocIssued', {
      case_id: c.case_id, doc_type: p.doc_type, tpl_id: tpl.tpl_id, tpl_version: tpl.version, doc_no: number, doc_date: date, status: 'ISSUED',
      snapshot_json: snap.length <= DOC_SNAPSHOT_MAX_ ? snap : ''
    }, { yearBe: fiscalYearBe_(date), note: 'ออกเลขที่ ' + number });
    return { issued: row, doc_no: number, snapshot_saved: snap.length <= DOC_SNAPSHOT_MAX_ };
  });
}

function docCancel_(ctx, p) {
  docRequirePrint_(ctx);
  var d = dbGet_('DocIssued', p.doc_id);
  if (!d) throw appError_('NOT_FOUND', 'ไม่พบเอกสาร');
  loadCaseFor_(ctx, d.case_id);
  if (d.status === 'CANCELLED') throw appError_('RULE', 'เอกสารนี้ถูกยกเลิกแล้ว');
  var reason = String(p.reason || '').trim();
  if (reason.length < 3) throw appError_('VALIDATION', 'กรุณาระบุเหตุผลที่ยกเลิกเอกสาร', { fields: { reason: 'จำเป็นต้องกรอก' } });
  return dbUpdate_('DocIssued', d.doc_id, { status: 'CANCELLED', cancel_reason: reason }, { note: 'ยกเลิกเลขที่ ' + (d.doc_no || '-') + ' เหตุผล: ' + reason });
}

// ---------- API: แม่แบบ ----------

function tplMeta_(t) {
  return { version: Number(t.version), is_active: toBool_(t.is_active), is_default: toBool_(t.is_default), change_note: t.change_note || '', updated_at: t.updated_at, updated_by: t.updated_by };
}

function tplList_(ctx) {
  requireCan_(ctx, 'templates', 'view');
  var defs = docDefaultTemplates_();
  return dbList_('DocTypes', { where: function (t) { return toBool_(t.is_active); } })
    .sort(function (a, b) { return Number(a.sort_order) - Number(b.sort_order); })
    .map(function (t) {
      var act = tplActive_(t.doc_type);
      return {
        doc_type: t.doc_type, name: t.name_th, step: t.step, step_label: STEP_LABELS[t.step] || (t.step === 'REPORT' ? 'รายงาน' : t.step),
        has_template: !!act, has_default: !!defs[t.doc_type], version: act ? Number(act.version) : null, is_default: act ? toBool_(act.is_default) : null,
        versions: tplVersions_(t.doc_type).length, updated_at: act ? act.updated_at : '', numbered: !isBlank_(t.seq_id)
      };
    });
}

function tplGet_(ctx, p) {
  requireCan_(ctx, 'templates', 'view');
  var t = docTypeRow_(p.doc_type);
  var vers = tplVersions_(p.doc_type);
  var pick = p.version ? vers.filter(function (v) { return Number(v.version) === Number(p.version); })[0] : (vers.filter(function (v) { return toBool_(v.is_active); })[0] || null);
  var defs = docDefaultTemplates_();
  return {
    doc_type: t.doc_type, name: t.name_th, step_label: STEP_LABELS[t.step] || t.step,
    template: pick ? {
      version: Number(pick.version), name: pick.name, html_body: pick.html_body, header_html: pick.header_html || '', footer_html: pick.footer_html || '',
      margins: tplMargins_(pick.margins_json), font_family: pick.font_family || 'TH Sarabun New', is_active: toBool_(pick.is_active), is_default: toBool_(pick.is_default)
    } : (defs[t.doc_type] ? { version: 0, name: defs[t.doc_type].name, html_body: defs[t.doc_type].body, header_html: '', footer_html: '', margins: defs[t.doc_type].margins, font_family: 'TH Sarabun New', is_active: false, is_default: true } : null),
    versions: vers.map(tplMeta_),
    has_default: !!defs[t.doc_type]
  };
}

function tplSave_(ctx, p) {
  requireCan_(ctx, 'templates', 'edit');
  var t = docTypeRow_(p.doc_type);
  var clean = tplClean_(p);
  var name = isBlank_(p.name) ? t.name_th : String(p.name).trim();
  var note = isBlank_(p.change_note) ? 'แก้ไขแม่แบบ' : String(p.change_note).trim();
  var row = tplSaveVersion_(p.doc_type, name, clean, note, false);
  return { version: Number(row.version) };
}

function tplActivate_(ctx, p) {
  requireCan_(ctx, 'templates', 'edit');
  docTypeRow_(p.doc_type);
  var target = dbGet_('DocTemplates', { tpl_id: tplId_(p.doc_type), version: Number(p.version) });
  if (!target) throw appError_('NOT_FOUND', 'ไม่พบเวอร์ชันที่ต้องการ');
  dbRun_(function () {
    tplVersions_(p.doc_type).forEach(function (v) {
      var on = Number(v.version) === Number(p.version);
      if (toBool_(v.is_active) !== on) dbUpdate_('DocTemplates', { tpl_id: v.tpl_id, version: v.version }, { is_active: on }, { note: on ? 'ย้อนกลับมาใช้เวอร์ชัน ' + p.version : 'ปิดเวอร์ชันเดิม' });
    });
  });
  return { version: Number(p.version) };
}

function tplReset_(ctx, p) {
  requireCan_(ctx, 'templates', 'edit');
  var d = docDefaultTemplates_()[p.doc_type];
  if (!d) throw appError_('RULE', 'เอกสารนี้ไม่มีแม่แบบมาตรฐานของระบบให้คืนค่า');
  var clean = tplClean_({ html_body: d.body, header_html: '', footer_html: '', font_family: 'TH Sarabun New', margins: d.margins });
  var row = tplSaveVersion_(p.doc_type, d.name, clean, 'คืนค่าเป็นแม่แบบมาตรฐานของระบบ', true);
  return { version: Number(row.version) };
}

/** ดูตัวอย่างแม่แบบที่ยังไม่บันทึก ด้วยข้อมูลสมมติหรือแฟ้มงานจริง */
function tplPreview_(ctx, p) {
  requireCan_(ctx, 'templates', 'view');
  var t = docTypeRow_(p.doc_type);
  var clean = tplClean_(p);
  var data;
  if (p.case_id) {
    loadCaseFor_(ctx, p.case_id);
    data = docWithLogo_(docContext_(p.case_id, { docNo: docExistingNumber_(p.case_id, p.doc_type), docDate: docDefaultDate_(p.case_id, p.doc_type) }));
  } else {
    data = docSampleContext_();
    try { var logo = logoDataUrl_(); if (logo) { data.school.logo_img = '<img class="logo" alt="ตราโรงเรียน" src="' + tplEscape_(logo) + '">'; data.school.has_logo = true; } } catch (e) { /* ไม่มีโลโก้ */ }
  }
  var lay = docLayout_(clean, data);
  var part = { html: lay.html, margins: clean.margins, font: clean.font_family };
  return { html: docPage_(t.name_th + ' (ตัวอย่าง)', [part], ''), empty: docEmptyLabels_(lay.empty), unknown: lay.unknown, sample: !p.case_id };
}

function tplVars_(ctx) {
  requireCan_(ctx, 'templates', 'view');
  return docVariableCatalog_();
}

function tplExport_(ctx) {
  requireCan_(ctx, 'templates', 'view');
  var out = [];
  dbList_('DocTypes', { where: function (t) { return toBool_(t.is_active); } }).forEach(function (t) {
    var a = tplActive_(t.doc_type);
    if (!a) return;
    out.push({ doc_type: t.doc_type, name: a.name, html_body: a.html_body, header_html: a.header_html || '', footer_html: a.footer_html || '', margins: tplMargins_(a.margins_json), font_family: a.font_family || 'TH Sarabun New' });
  });
  return { format: 'school-procurement-templates', version: 1, exported_at: nowIso_(), count: out.length, templates: out };
}

function tplImport_(ctx, p) {
  requireCan_(ctx, 'templates', 'edit');
  var pack;
  try { pack = typeof p.json === 'string' ? JSON.parse(p.json) : p.json; } catch (e) { throw appError_('VALIDATION', 'ไฟล์ชุดแม่แบบไม่ใช่ JSON ที่ถูกต้อง'); }
  if (!pack || pack.format !== 'school-procurement-templates' || !Array.isArray(pack.templates)) throw appError_('VALIDATION', 'ไฟล์นี้ไม่ใช่ชุดแม่แบบของโปรแกรม');
  if (pack.templates.length > 80) throw appError_('VALIDATION', 'ชุดแม่แบบมีจำนวนมากเกินไป');
  var cleaned = pack.templates.map(function (t, i) {
    if (!t || isBlank_(t.doc_type)) throw appError_('VALIDATION', 'แม่แบบลำดับที่ ' + (i + 1) + ' ไม่ระบุประเภทเอกสาร');
    docTypeRow_(String(t.doc_type));
    try { return { doc_type: String(t.doc_type), name: isBlank_(t.name) ? '' : String(t.name), clean: tplClean_(t) }; }
    catch (e) { throw appError_('VALIDATION', 'แม่แบบ ' + t.doc_type + ': ' + e.message); }
  });
  var n = 0;
  dbRun_(function () {
    cleaned.forEach(function (t) {
      var cur = tplActive_(t.doc_type);
      if (cur && String(cur.html_body) === t.clean.html_body && String(cur.header_html || '') === t.clean.header_html && String(cur.footer_html || '') === t.clean.footer_html) return;
      tplSaveVersion_(t.doc_type, t.name || docTypeRow_(t.doc_type).name_th, t.clean, 'นำเข้าจากไฟล์ชุดแม่แบบ', false); n++;
    });
  });
  return { imported: n, skipped: cleaned.length - n };
}

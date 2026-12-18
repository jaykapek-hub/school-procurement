/**
 * DocContext.gs  (server/DocContext.gs)
 * รวบรวมข้อมูลจากแฟ้มงานให้เป็น "ตัวแปรของแม่แบบเอกสาร" (กรอกครั้งเดียว ทุกเอกสารดึงไปใช้)
 * Phase 5: เอกสาร   รายการตัวแปรทั้งหมดดูได้ในหน้าแก้ไขแม่แบบ (สร้างจาก docSampleContext_ อัตโนมัติ)
 */

var DOC_ROLE_TH_ = { CHAIR: 'ประธานกรรมการ', MEMBER: 'กรรมการ', MEMBER_SECRETARY: 'กรรมการและเลขานุการ' };
var DOC_DECISION_TH_ = { APPROVED: 'อนุมัติ', REJECTED: 'ไม่อนุมัติ', RETURNED: 'ส่งกลับแก้ไข' };

function docNl2br_(text) {
  return tplEscape_(text).replace(/\n/g, '<br>');
}

function docPersonName_(prefix, name) {
  var p = isBlank_(prefix) ? '' : String(prefix).trim();
  var n = isBlank_(name) ? '' : String(name).trim();
  if (!n) return '';
  return p ? (/\.$|^(ว่าที่|พ\.|ร\.|จ\.)/.test(p) ? p + n : p + n) : n;
}

/** ที่อยู่ผู้ขาย: ใช้ข้อความเต็มถ้ามี ไม่เช่นนั้นประกอบจากช่องแยก */
function docVendorAddress_(v) {
  if (!v) return '';
  if (!isBlank_(v.address_text)) return String(v.address_text);
  var parts = [];
  function withPrefix(val, pre, alts) {
    if (isBlank_(val)) return;
    var s = String(val).trim();
    var has = [pre].concat(alts || []).some(function (a) { return s.indexOf(a) === 0; });
    parts.push(has ? s : pre + s);
  }
  if (!isBlank_(v.house_no)) parts.push(String(v.house_no).trim());
  withPrefix(v.moo, 'หมู่ที่ ', ['ม.', 'หมู่']);
  withPrefix(v.subdistrict, 'ตำบล', ['ต.', 'แขวง']);
  withPrefix(v.district, 'อำเภอ', ['อ.', 'เขต']);
  withPrefix(v.province, 'จังหวัด', ['จ.']);
  if (!isBlank_(v.postal_code)) parts.push(String(v.postal_code).trim());
  return parts.join(' ');
}

function docSetting_(key, fallback) {
  try { var v = cfgRaw_(key); return isBlank_(v) ? fallback : String(v); } catch (e) { return fallback; }
}

/** คำนวณยอด VAT จากเงื่อนไขของแฟ้ม (เฉพาะเมื่อเปิดใช้และกรอกอัตราไว้) */
function docMoney_(total, terms) {
  var t = Number(total) || 0;
  var rate = terms && !isBlank_(terms.vat_rate) ? Number(terms.vat_rate) : 0;
  var has = !!(terms && toBool_(terms.vat_enabled) && rate > 0);
  var out = { subtotal: t, vat: 0, grand: t, vat_rate: has ? rate : '', has_vat: has };
  if (has) {
    if (terms.vat_mode === 'INCLUSIVE') {
      out.vat = Math.round(t * rate / (100 + rate) * 100) / 100;
      out.subtotal = Math.round((t - out.vat) * 100) / 100;
      out.grand = t;
    } else {
      out.vat = Math.round(t * rate / 100 * 100) / 100;
      out.grand = Math.round((t + out.vat) * 100) / 100;
    }
  }
  return {
    subtotal: thaiMoney_(out.subtotal), vat: has ? thaiMoney_(out.vat) : '', grand: thaiMoney_(out.grand),
    grand_text: bahtText_(out.grand), vat_rate: has ? thaiNumber_(rate) : '', has_vat: has,
    vat_mode_text: has ? (terms.vat_mode === 'INCLUSIVE' ? 'รวมภาษีมูลค่าเพิ่มแล้ว' : 'ไม่รวมภาษีมูลค่าเพิ่ม') : ''
  };
}

function docDateObj_(dates, extra) {
  var o = {};
  var all = {};
  Object.keys(dates || {}).forEach(function (k) { all[k] = dates[k] && dates[k].doc_date; });
  Object.keys(extra || {}).forEach(function (k) { all[k] = extra[k]; });
  ENUMS.dateKey.forEach(function (k) {
    var iso = all[k] || '';
    var key = k.toLowerCase();
    o[key] = thaiDate_(iso, 'long');
    o[key + '_short'] = thaiDate_(iso, 'short');
    o[key + '_num'] = thaiDate_(iso, 'num');
  });
  var today = todayIso_();
  o.today = thaiDate_(today, 'long'); o.today_short = thaiDate_(today, 'short'); o.today_num = thaiDate_(today, 'num');
  return o;
}

function docSignatories_() {
  var out = {};
  var keyMap = { DIRECTOR: 'director', HEAD_OFFICER: 'head_officer', PROCUREMENT_OFFICER: 'procurement', FINANCE_OFFICER: 'finance' };
  Object.keys(keyMap).forEach(function (k) { out[keyMap[k]] = { name: '', full_name: '', prefix: '', position: '' }; });
  dbList_('Signatories', { where: function (s) { return toBool_(s.is_active); } })
    .sort(function (a, b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); })
    .forEach(function (s) {
      var key = keyMap[s.sign_key];
      if (!key) return;
      out[key] = { prefix: s.prefix || '', full_name: s.full_name || '', name: docPersonName_(s.prefix, s.full_name), position: s.position_title || '' };
    });
  return out;
}

function docCommittee_(caseId, type) {
  var h = committeeOf_(caseId, type);
  if (!h) return { exists: false, order_no: '', order_date: '', members: [], chair: '' };
  var members = committeeMembers_(h.committee_id).map(function (m, i) {
    return { no: i + 1, name: m.person_name || '', position: m.position_title || '', role: DOC_ROLE_TH_[m.committee_role] || m.committee_role, is_chair: m.committee_role === 'CHAIR' };
  });
  var chair = members.filter(function (m) { return m.is_chair; })[0];
  return {
    exists: members.length > 0, order_no: h.order_no || '', order_date: thaiDate_(h.order_date, 'long'),
    members: members, chair: chair ? chair.name : '', count: members.length
  };
}

/**
 * ตัวแปรทั้งหมดของเอกสารหนึ่งฉบับ (ข้อมูลล้วน ไม่มีโลโก้ — โลโก้เติมตอนแสดงผล)
 * @param {string} caseId
 * @param {{docNo?:string, docDate?:string}} meta ข้อมูลเลขที่/วันที่เอกสารที่ออก
 */
function docContext_(caseId, meta) {
  meta = meta || {};
  var c = caseRow_(caseId);
  var items = caseItems_(caseId);
  var terms = caseTerms_(caseId);
  var terms0 = terms ? dbPublic_(terms) : {};
  var dates = caseDates_(caseId);
  var quotes = caseQuotes_(caseId);
  var winner = quotes.filter(function (q) { return toBool_(q.is_winner); })[0] || null;
  var order = activeOrderOf_(caseId);
  var school = dbGet_('Schools', DEFAULT_SCHOOL_ID) || {};
  var act = c.activity_id ? dbGet_('Activities', c.activity_id) : null;
  var prj = c.project_id ? dbGet_('Projects', c.project_id) : null;
  var src = act ? dbGet_('BudgetSources', act.source_id) : null;
  var method = c.method_id ? dbGet_('ProcurementMethods', c.method_id) : null;
  var fy = dbGet_('FiscalYears', c.fy_id);
  var vendorId = (winner && winner.vendor_id) || c.vendor_id || (order && order.vendor_id) || '';
  var vendor = vendorId ? dbGet_('Vendors', vendorId, { includeDeleted: true }) : null;
  var vendorsById = {};
  dbList_('Vendors', { includeDeleted: true }).forEach(function (v) { vendorsById[v.vendor_id] = v; });
  var isHire = c.case_type === 'HIRE';
  var total = Number(c.total_amount) || 0;
  var winnerPrice = winner ? (isBlank_(winner.negotiated_price) ? Number(winner.offered_price) : Number(winner.negotiated_price)) : total;

  var approvals = currentCycle_(caseApprovals_(caseId)).filter(function (a) { return a.decision === 'APPROVED'; }).map(function (a, i) {
    return { no: i + 1, step: a.step_name, approver: a.approver_name || userName_(a.approver_user_id), date: thaiDate_(a.decision_date || (a.decided_at || '').substring(0, 10), 'long'), decision: DOC_DECISION_TH_[a.decision] || a.decision };
  });

  var itemRows = items.map(function (it, i) {
    return {
      no: i + 1, description: it.description || '', spec: it.spec || '', quantity: thaiNumber_(it.quantity), unit: it.unit || '',
      unit_price: thaiMoney_(it.unit_price), line_total: thaiMoney_(it.line_total), note: it.note || ''
    };
  });

  var qRows = quotes.map(function (q, i) {
    var v = vendorsById[q.vendor_id];
    var p = isBlank_(q.negotiated_price) ? q.offered_price : q.negotiated_price;
    return {
      no: i + 1, vendor_name: v ? v.name : q.vendor_id, quote_date: thaiDate_(q.quote_date, 'long'),
      offered_price: thaiMoney_(q.offered_price), negotiated_price: isBlank_(q.negotiated_price) ? '' : thaiMoney_(q.negotiated_price),
      final_price: thaiMoney_(p), is_winner: toBool_(q.is_winner), selection_reason: q.selection_reason || ''
    };
  });

  var ctx = {
    school: {
      name: school.name_th || '', name_short: school.name_short || '', address: school.address || '', tax_id: school.tax_id || '',
      affiliation: school.affiliation || '', phone: school.phone || ''
    },
    fy: { be_year: fy ? String(fy.be_year) : '' },
    doc: {
      no: meta.docNo || '', date: thaiDate_(meta.docDate || todayIso_(), 'long'), date_short: thaiDate_(meta.docDate || todayIso_(), 'short'),
      date_num: thaiDate_(meta.docDate || todayIso_(), 'num')
    },
    legal: {
      regulation_ref: docSetting_('doc.regulation_ref', 'ระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560'),
      act_ref: docSetting_('doc.act_ref', 'พระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560'),
      clause_method: docSetting_('doc.clause_method', ''),
      clause_tor_committee: docSetting_('doc.clause_tor_committee', ''),
      clause_inspect_committee: docSetting_('doc.clause_inspect_committee', '')
    },
    case: {
      id: c.case_id, title: c.title || '', purpose: c.purpose || '', purpose_html: docNl2br_(c.purpose || ''),
      type: c.case_type, type_th: isHire ? 'จ้าง' : 'ซื้อ', verb: isHire ? 'จัดจ้าง' : 'จัดซื้อ', is_hire: isHire, is_buy: !isHire,
      department: c.department || '', project_no: c.project_no || '', contract_control_no: c.contract_control_no || '',
      price_source: c.price_source || '', reference_price: isBlank_(c.reference_price) ? '' : thaiMoney_(c.reference_price),
      total: thaiMoney_(total), total_text: bahtText_(total), item_count: items.length, note: c.note || ''
    },
    requester: { name: c.requester_name || userName_(c.requester_user_id) || '' },
    project: { name: prj ? prj.name_th : '' },
    activity: { name: act ? act.name_th : '' },
    source: { name: src ? src.name_th : '' },
    method: { name: method ? method.name_th : '' },
    items: itemRows,
    terms: {
      delivery_days: isBlank_(terms0.delivery_days) ? '' : String(terms0.delivery_days),
      warranty_days: isBlank_(terms0.warranty_days) ? '' : String(terms0.warranty_days),
      fix_days: isBlank_(terms0.fix_days) ? '' : String(terms0.fix_days),
      quote_validity_days: isBlank_(terms0.quote_validity_days) ? '' : String(terms0.quote_validity_days),
      late_fee_percent: isBlank_(terms0.late_fee_percent) ? '' : thaiNumber_(terms0.late_fee_percent),
      delivery_place: terms0.delivery_place || '',
      scope: terms0.scope_of_work || '', scope_html: docNl2br_(terms0.scope_of_work || ''),
      acceptance: terms0.acceptance_terms || '', acceptance_html: docNl2br_(terms0.acceptance_terms || '')
    },
    money: docMoney_(total, terms0),
    vendor: {
      name: vendor ? vendor.name : '', address: docVendorAddress_(vendor), tax_id: vendor ? (vendor.tax_id || '') : '',
      phone: vendor ? (vendor.phone || '') : '', contact_person: vendor ? (vendor.contact_person || '') : '', exists: !!vendor
    },
    winner: {
      exists: !!winner, price: winner ? thaiMoney_(winnerPrice) : '', price_text: winner ? bahtText_(winnerPrice) : '',
      reason: winner ? (winner.selection_reason || '') : '', quote_date: winner ? thaiDate_(winner.quote_date, 'long') : ''
    },
    quotes: qRows,
    tor_committee: docCommittee_(caseId, 'TOR'),
    inspect_committee: docCommittee_(caseId, 'INSPECT'),
    order: {
      exists: !!order, doc_no: order ? (order.doc_no || '') : '', date: order ? thaiDate_(order.order_date, 'long') : '',
      due_date: order ? thaiDate_(order.due_date, 'long') : '',
      amount: order ? thaiMoney_(order.order_amount) : '', amount_text: order ? bahtText_(order.order_amount) : ''
    },
    date: docDateObj_(dates, order ? { ORDER: order.order_date, DUE: order.due_date } : null),
    inspect: docInspectObj_(caseId),
    pay: docPayObj_(caseId),
    sign: docSignatories_(),
    approvals: approvals
  };
  return ctx;
}

/** เติมโลโก้ (HTML) ให้ตัวแปรชุดข้อมูล — แยกจากข้อมูลหลักเพราะมีขนาดใหญ่ ไม่เก็บใน snapshot */
function docWithLogo_(ctx) {
  var out = JSON.parse(JSON.stringify(ctx));
  var url = null;
  try { url = logoDataUrl_(); } catch (e) { url = null; }
  out.school.logo_img = url ? '<img class="logo" alt="ตราโรงเรียน" src="' + tplEscape_(url) + '">' : '';
  out.school.has_logo = !!url;
  return out;
}

/** ข้อมูลสมมติสำหรับดูตัวอย่างแม่แบบ/รายการตัวแปร (รูปทรงเดียวกับ docContext_) */
function docSampleContext_() {
  var sample = {
    school: { name: 'โรงเรียนตัวอย่างวิทยา', name_short: 'ร.ร.ตัวอย่าง', address: '99 หมู่ 1 ตำบลตัวอย่าง อำเภอเมือง จังหวัดตัวอย่าง 10000', tax_id: '0000000000000', affiliation: 'สำนักงานเขตพื้นที่การศึกษาตัวอย่าง', phone: '000-000-0000', logo_img: '', has_logo: false },
    fy: { be_year: '2570' },
    doc: { no: '99/2570', date: '14 ธันวาคม 2569', date_short: '14 ธ.ค. 2569', date_num: '14/12/2569' },
    legal: { regulation_ref: 'ระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560', act_ref: 'พระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560', clause_method: 'ข้อ xx', clause_tor_committee: 'ข้อ xx', clause_inspect_committee: 'ข้อ xx' },
    case: { id: 'CASE-2570-0001', title: 'วัสดุสำนักงาน (ตัวอย่าง)', purpose: 'ใช้ในการเรียนการสอน\nและงานธุรการ', purpose_html: 'ใช้ในการเรียนการสอน<br>และงานธุรการ', type: 'BUY', type_th: 'ซื้อ', verb: 'จัดซื้อ', is_hire: false, is_buy: true, department: 'ฝ่ายวิชาการ', project_no: 'พ.1/2570', contract_control_no: 'ค.1/2570', price_source: 'ราคาท้องตลาด', reference_price: '2,400.00', total: '2,400.00', total_text: 'สองพันสี่ร้อยบาทถ้วน', item_count: 2, note: '' },
    requester: { name: 'นางสาวสมหญิง ใจดี' },
    project: { name: 'โครงการพัฒนาการเรียนการสอน' },
    activity: { name: 'กิจกรรมจัดซื้อวัสดุการเรียน' },
    source: { name: 'เงินอุดหนุน' },
    method: { name: 'เฉพาะเจาะจง' },
    items: [
      { no: 1, description: 'กระดาษ A4', spec: '80 แกรม', quantity: '10', unit: 'รีม', unit_price: '120.00', line_total: '1,200.00', note: '' },
      { no: 2, description: 'ปากกาลูกลื่น', spec: 'สีน้ำเงิน', quantity: '40', unit: 'ด้าม', unit_price: '30.00', line_total: '1,200.00', note: '' }
    ],
    terms: { delivery_days: '7', warranty_days: '15', fix_days: '15', quote_validity_days: '30', late_fee_percent: '0.2', delivery_place: 'โรงเรียนตัวอย่างวิทยา', scope: 'ส่งมอบพัสดุตามรายการ\nพร้อมใบส่งของ', scope_html: 'ส่งมอบพัสดุตามรายการ<br>พร้อมใบส่งของ', acceptance: 'ตรวจนับจำนวนและคุณภาพ', acceptance_html: 'ตรวจนับจำนวนและคุณภาพ' },
    money: { subtotal: '2,400.00', vat: '', grand: '2,400.00', grand_text: 'สองพันสี่ร้อยบาทถ้วน', vat_rate: '', has_vat: false, vat_mode_text: '' },
    vendor: { name: 'ร้านเครื่องเขียนตัวอย่าง', address: '1 หมู่ที่ 2 ตำบลตัวอย่าง อำเภอเมือง จังหวัดตัวอย่าง 10000', tax_id: '1111111111111', phone: '000-111-1111', contact_person: 'คุณตัวอย่าง', exists: true },
    winner: { exists: true, price: '2,400.00', price_text: 'สองพันสี่ร้อยบาทถ้วน', reason: 'เสนอราคาต่ำสุดและคุณสมบัติครบถ้วน', quote_date: '10 ธันวาคม 2569' },
    quotes: [
      { no: 1, vendor_name: 'ร้านเครื่องเขียนตัวอย่าง', quote_date: '10 ธันวาคม 2569', offered_price: '2,500.00', negotiated_price: '2,400.00', final_price: '2,400.00', is_winner: true, selection_reason: 'ราคาต่ำสุด' }
    ],
    tor_committee: { exists: true, order_no: '10/2570', order_date: '2 ธันวาคม 2569', count: 3, chair: 'นายประธาน ตัวอย่าง', members: [
      { no: 1, name: 'นายประธาน ตัวอย่าง', position: 'ครู', role: 'ประธานกรรมการ', is_chair: true },
      { no: 2, name: 'นางสาวกรรมการ หนึ่ง', position: 'ครู', role: 'กรรมการ', is_chair: false },
      { no: 3, name: 'นางกรรมการ สอง', position: 'ครู', role: 'กรรมการและเลขานุการ', is_chair: false }] },
    inspect_committee: { exists: true, order_no: '11/2570', order_date: '9 ธันวาคม 2569', count: 3, chair: 'นายตรวจ รับ', members: [
      { no: 1, name: 'นายตรวจ รับ', position: 'ครู', role: 'ประธานกรรมการ', is_chair: true },
      { no: 2, name: 'นางสาวตรวจ สอง', position: 'ครู', role: 'กรรมการ', is_chair: false },
      { no: 3, name: 'นางตรวจ สาม', position: 'ครู', role: 'กรรมการ', is_chair: false }] },
    order: { exists: true, doc_no: '5/2570', date: '12 ธันวาคม 2569', due_date: '19 ธันวาคม 2569', amount: '2,400.00', amount_text: 'สองพันสี่ร้อยบาทถ้วน' },
    date: {},
    inspect: { exists: true, no: 1, doc_no: '8/2570', date: '15 ธันวาคม 2569', delivered: '14 ธันวาคม 2569', result_text: 'ถูกต้องครบถ้วน', amount: '2,400.00', amount_text: 'สองพันสี่ร้อยบาทถ้วน', note: '' },
    pay: { exists: true, gross: '2,400.00', gross_text: 'สองพันสี่ร้อยบาทถ้วน', vat: '0.00', wht: '24.00', net: '2,376.00', net_text: 'สองพันสามร้อยเจ็ดสิบหกบาทถ้วน', doc_no: '15/2570', loan_ref: '', date: '', request_date: '17 ธันวาคม 2569' },
    sign: {
      director: { prefix: 'นาย', full_name: 'ผู้อำนวยการ ตัวอย่าง', name: 'นายผู้อำนวยการ ตัวอย่าง', position: 'ผู้อำนวยการโรงเรียนตัวอย่างวิทยา' },
      head_officer: { prefix: 'นาง', full_name: 'หัวหน้า เจ้าหน้าที่', name: 'นางหัวหน้า เจ้าหน้าที่', position: 'หัวหน้าเจ้าหน้าที่' },
      procurement: { prefix: 'นางสาว', full_name: 'พัสดุ ตัวอย่าง', name: 'นางสาวพัสดุ ตัวอย่าง', position: 'เจ้าหน้าที่พัสดุ' },
      finance: { prefix: 'นาง', full_name: 'การเงิน ตัวอย่าง', name: 'นางการเงิน ตัวอย่าง', position: 'เจ้าหน้าที่การเงิน' }
    },
    approvals: [
      { no: 1, step: 'เจ้าหน้าที่พัสดุ', approver: 'นางสาวพัสดุ ตัวอย่าง', date: '5 ธันวาคม 2569', decision: 'อนุมัติ' }
    ]
  };
  var sampleDates = {};
  ENUMS.dateKey.forEach(function (k, i) { sampleDates[k] = '2026-12-' + padLeft_(Math.min(28, 1 + i), 2); });
  sample.date = docDateObj_(null, sampleDates);
  return sample;
}

/** ลิสต์ตัวแปรทั้งหมด (เส้นทาง + ตัวอย่างค่า + ชนิด) สำหรับแถบเลือกตัวแปรในหน้าแก้ไขแม่แบบ */
function docVariableCatalog_() {
  var sample = docSampleContext_();
  var out = [];
  function walk(obj, prefix) {
    Object.keys(obj).forEach(function (k) {
      var v = obj[k], path = prefix ? prefix + '.' + k : k;
      if (Array.isArray(v)) {
        var first = v[0] || {};
        out.push({ path: path, kind: 'list', example: '(รายการ ' + v.length + ' แถว)', fields: Object.keys(first) });
      } else if (v !== null && typeof v === 'object') walk(v, path);
      else out.push({ path: path, kind: typeof v === 'boolean' ? 'flag' : 'text', example: String(v) });
    });
  }
  walk(sample, '');
  return out;
}


var INSP_RESULT_TEXT_ = { FULL: 'ถูกต้องครบถ้วน', PARTIAL: 'ถูกต้องบางส่วน', FAILED: 'ไม่ถูกต้อง', PENDING: '', WAIT_FIX: 'รอแก้ไข', DONE: 'ถูกต้องครบถ้วน' };

/** ข้อมูลการตรวจรับล่าสุดของแฟ้ม สำหรับเอกสาร */
function docInspectObj_(caseId) {
  var list = recvInspections_(caseId);
  var i = list[list.length - 1];
  if (!i) return { exists: false, no: '', doc_no: '', date: '', delivered: '', result_text: '', amount: '', amount_text: '', note: '' };
  return {
    exists: true, no: Number(i.installment_no), doc_no: i.doc_no || '', date: thaiDate_(i.inspect_date, 'long'),
    delivered: thaiDate_(i.delivered_date, 'long'), result_text: INSP_RESULT_TEXT_[i.result] || '',
    amount: thaiMoney_(i.accepted_amount), amount_text: bahtText_(i.accepted_amount), note: i.note || ''
  };
}

/** รายการเบิกจ่ายล่าสุดที่ยังไม่ยกเลิก */
function docPayObj_(caseId) {
  var list = recvPayments_(caseId).filter(function (x) { return x.status !== 'CANCELLED'; });
  var p = list[list.length - 1];
  if (!p) return { exists: false, gross: '', gross_text: '', vat: '', wht: '', net: '', net_text: '', doc_no: '', loan_ref: '', date: '', request_date: '' };
  return {
    exists: true, gross: thaiMoney_(p.gross_amount), gross_text: bahtText_(p.gross_amount),
    vat: thaiMoney_(p.vat_amount), wht: thaiMoney_(p.wht_amount), net: thaiMoney_(p.net_amount), net_text: bahtText_(p.net_amount),
    doc_no: p.doc_no || '', loan_ref: p.loan_ref || '', date: thaiDate_(p.pay_date, 'long'), request_date: thaiDate_(p.request_date, 'long')
  };
}

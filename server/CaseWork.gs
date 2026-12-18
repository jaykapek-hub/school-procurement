/**
 * CaseWork.gs  (server/CaseWork.gs)
 * งานหลังอนุมัติของแฟ้มงาน: รับเรื่อง ข้ามขั้น วันที่ กรรมการ ใบเสนอราคา/ผู้ได้รับคัดเลือก ใบสั่ง
 * + หน้ารายละเอียดแฟ้มงาน (checklist / คำเตือน / ปุ่มที่ทำได้) และข้อมูลสำหรับฟอร์ม
 * Phase 4: ระบบจัดซื้อจัดจ้าง
 */

/** วันที่ที่พัสดุกรอกเองได้ (วันที่อื่นระบบบันทึกให้จากการทำงานจริง) */
var MANUAL_DATE_KEYS_ = ['CONCUR', 'REPORT', 'QUOTE', 'RESULT', 'WINNER_ANNOUNCE', 'ANNOUNCE_REQ'];

/** ขั้นที่ใช้ "ไปขั้นนี้" ได้ใน Phase 4 (S11 ขึ้นไปเป็นของ Phase 6-7) */
var PHASE4_STEPS_ = ['S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'];

function stepIndex_(s) { return ENUMS.step.indexOf(s); }

function isoOrThrow_(v, label) {
  var s = String(v === null || v === undefined ? '' : v).trim().substring(0, 10);
  if (!isRealDate_(s)) throw appError_('VALIDATION', label + ' ไม่ถูกต้อง (ต้องเป็นวันที่จริง รูปแบบ ปปปป-ดด-วว)');
  return s;
}

function moveStepForward_(c, step) {
  if (stepIndex_(step) > stepIndex_(c.current_step)) dbUpdate_('Cases', c.case_id, { current_step: step }, { note: 'ไปขั้น ' + step });
}

// ---------- รับเรื่อง / ข้ามขั้น / ข้อมูลโครงการ / วันที่ ----------

function caseStart_(ctx, p) {
  requireManager_(ctx);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'Approved') throw appError_('RULE', 'รับเรื่องเข้าดำเนินการได้เฉพาะแฟ้มที่อนุมัติครบแล้ว');
    var ch = { status: 'In Progress', current_step: 'S3' };
    if (!isBlank_(p.project_no)) {
      var e = {};
      ch.project_no = textField_(p.project_no, 'เลขที่โครงการ', 100, e, 'project_no');
      failFields_(e);
    }
    dbUpdate_('Cases', c.case_id, ch, { note: 'รับเรื่องเข้าดำเนินการ' });
    return caseDetail_(ctx, c.case_id);
  });
}

function caseSetInfo_(ctx, p) {
  requireManager_(ctx);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (['Approved', 'In Progress'].indexOf(c.status) < 0) throw appError_('RULE', 'แก้เลขที่โครงการ/เลขคุมสัญญาได้เมื่อแฟ้มผ่านการอนุมัติแล้วและยังไม่เสร็จสิ้น');
    var e = {};
    var ch = {};
    if (p.project_no !== undefined) ch.project_no = textField_(p.project_no, 'เลขที่โครงการ', 100, e, 'project_no');
    if (p.contract_control_no !== undefined) ch.contract_control_no = textField_(p.contract_control_no, 'เลขคุมสัญญา', 100, e, 'contract_control_no');
    if (p.note !== undefined) ch.note = textField_(p.note, 'หมายเหตุ', DB_MAX_LONGTEXT, e, 'note');
    failFields_(e);
    dbUpdate_('Cases', c.case_id, ch, { note: 'แก้ข้อมูลโครงการ' });
    return caseDetail_(ctx, c.case_id);
  });
}

function caseGoStep_(ctx, p) {
  requireManager_(ctx);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'In Progress') throw appError_('RULE', 'เปลี่ยนขั้นตอนได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ');
    if (PHASE4_STEPS_.indexOf(p.step) < 0) throw appError_('VALIDATION', 'ขั้นตอนที่เลือกยังไม่เปิดให้ใช้งาน (ขั้นส่งมอบ/ตรวจรับ/เบิกจ่ายอยู่ในเฟสถัดไป)');
    dbUpdate_('Cases', c.case_id, { current_step: p.step }, { note: 'ไปขั้น ' + p.step });
    return caseDetail_(ctx, c.case_id);
  });
}

function caseSetDate_(ctx, p) {
  requireManager_(ctx);
  if (MANUAL_DATE_KEYS_.indexOf(p.date_key) < 0) throw appError_('VALIDATION', 'วันที่ชนิดนี้ระบบบันทึกให้เองจากการทำงาน แก้ด้วยมือไม่ได้');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (['Approved', 'In Progress'].indexOf(c.status) < 0) throw appError_('RULE', 'บันทึกวันที่ได้เมื่อแฟ้มผ่านการอนุมัติแล้วและยังไม่เสร็จสิ้น');
    var iso = isBlank_(p.doc_date) ? '' : isoOrThrow_(p.doc_date, 'วันที่');
    var e = {};
    var note = textField_(p.note, 'หมายเหตุ', DB_MAX_TEXT, e, 'note');
    failFields_(e);
    setCaseDate_(c.case_id, p.date_key, iso, note);
    return caseDetail_(ctx, c.case_id);
  });
}

// ---------- คณะกรรมการ ----------

function committeeOf_(caseId, type) {
  return dbList_('Committees', { where: function (m) { return m.case_id === caseId && m.committee_type === type; } })[0] || null;
}

function committeeMembers_(committeeId) {
  return dbList_('CommitteeMembers', { where: function (m) { return m.committee_id === committeeId; } })
    .sort(function (a, b) { return Number(a.seq_no) - Number(b.seq_no); });
}

function committeeSave_(ctx, p) {
  requireManager_(ctx);
  if (ENUMS.committeeType.indexOf(p.committee_type) < 0) throw appError_('VALIDATION', 'ชนิดคณะกรรมการไม่ถูกต้อง');
  var raw = Array.isArray(p.members) ? p.members : [];
  if (raw.length < 1) throw appError_('VALIDATION', 'ต้องมีกรรมการอย่างน้อย 1 คน');
  if (raw.length > 15) throw appError_('VALIDATION', 'กรรมการมากเกินไป (สูงสุด 15 คน)');
  var e = {};
  var orderNo = textField_(p.order_no, 'เลขที่คำสั่ง', 100, e, 'order_no');
  var note = textField_(p.note, 'หมายเหตุ', DB_MAX_LONGTEXT, e, 'note');
  failFields_(e);
  var orderDate = isBlank_(p.order_date) ? '' : isoOrThrow_(p.order_date, 'วันที่คำสั่ง');

  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (['Approved', 'In Progress'].indexOf(c.status) < 0) throw appError_('RULE', 'แต่งตั้งกรรมการได้เมื่อแฟ้มผ่านการอนุมัติแล้วและยังไม่เสร็จสิ้น');
    var chair = 0, secretary = 0;
    var members = raw.map(function (m, i) {
      m = m || {};
      var me = {};
      var uid = isBlank_(m.user_id) ? '' : String(m.user_id).trim().toLowerCase();
      var u = null;
      if (uid) {
        u = dbGet_('Users', uid);
        if (!u) throw appError_('VALIDATION', 'กรรมการคนที่ ' + (i + 1) + ': ไม่พบผู้ใช้ ' + uid);
      }
      var name = textField_(m.person_name, 'ชื่อ-สกุล', 200, me, 'person_name');
      if (!name && u) name = u.display_name;
      if (!name && !me.person_name) me.person_name = 'ต้องระบุชื่อ-สกุล';
      var pos = textField_(m.position_title, 'ตำแหน่ง', 200, me, 'position_title');
      if (!pos && u && isBlank_(m.position_title)) pos = u.position_title || '';
      var role = isBlank_(m.committee_role) ? 'MEMBER' : String(m.committee_role);
      if (ENUMS.committeeRole.indexOf(role) < 0) me.committee_role = 'หน้าที่ในคณะไม่ถูกต้อง';
      failFields_(me, 'กรรมการคนที่ ' + (i + 1));
      if (role === 'CHAIR') chair++;
      if (role === 'MEMBER_SECRETARY') secretary++;
      return { seq_no: i + 1, user_id: uid, person_name: name, position_title: pos, committee_role: role };
    });
    if (chair > 1) throw appError_('VALIDATION', 'มีประธานได้เพียง 1 คน');
    if (secretary > 1) throw appError_('VALIDATION', 'มีกรรมการและเลขานุการได้เพียง 1 คน');

    var head = committeeOf_(c.case_id, p.committee_type);
    var hdr = { order_no: orderNo, order_date: orderDate, note: note };
    if (head) dbUpdate_('Committees', head.committee_id, hdr, { note: 'แก้คณะกรรมการ' });
    else {
      hdr.case_id = c.case_id; hdr.committee_type = p.committee_type;
      head = dbInsert_('Committees', hdr, { note: 'แต่งตั้งคณะกรรมการ ' + p.committee_type });
    }
    syncChildRows_('CommitteeMembers', committeeMembers_(head.committee_id), members.map(function (m) {
      var o = JSON.parse(JSON.stringify(m)); o.committee_id = head.committee_id; return o;
    }), 'กรรมการของ ' + head.committee_id);

    setCaseDate_(c.case_id, p.committee_type === 'TOR' ? 'TOR_ORDER' : 'INSPECT_ORDER', orderDate);
    if (p.committee_type === 'TOR' && c.status === 'In Progress') moveStepForward_(c, 'S3');

    try {   // จำชุดกรรมการล่าสุดไว้ใช้เป็นค่าเริ่มต้น (ข้อความสั้น ๆ ถ้ายาวเกินจะข้าม)
      var packed = JSON.stringify(members.map(function (m) { return [m.user_id, m.person_name, m.position_title, m.committee_role]; }));
      if (packed.length <= DB_MAX_TEXT) dbUpsertPref_(ctx.email, p.committee_type === 'TOR' ? 'tor_committee' : 'inspect_committee', packed);
    } catch (err) { console.error('remember committee failed', err); }
    return caseDetail_(ctx, c.case_id);
  });
}

function committeeDelete_(ctx, p) {
  requireManager_(ctx);
  if (ENUMS.committeeType.indexOf(p.committee_type) < 0) throw appError_('VALIDATION', 'ชนิดคณะกรรมการไม่ถูกต้อง');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (['Approved', 'In Progress'].indexOf(c.status) < 0) throw appError_('RULE', 'แก้คณะกรรมการได้เมื่อแฟ้มผ่านการอนุมัติแล้วและยังไม่เสร็จสิ้น');
    var head = committeeOf_(c.case_id, p.committee_type);
    if (!head) throw appError_('NOT_FOUND', 'ยังไม่มีคณะกรรมการชุดนี้');
    committeeMembers_(head.committee_id).forEach(function (m) { dbSoftDelete_('CommitteeMembers', m.cm_id, { note: 'ลบคณะกรรมการ' }); });
    dbSoftDelete_('Committees', head.committee_id, { note: 'ลบคณะกรรมการ' });
    setCaseDate_(c.case_id, p.committee_type === 'TOR' ? 'TOR_ORDER' : 'INSPECT_ORDER', '');
    return caseDetail_(ctx, c.case_id);
  });
}

// ---------- ใบเสนอราคา / ผู้ได้รับคัดเลือก ----------

function caseQuotes_(caseId) {
  return dbList_('Quotations', { where: function (q) { return q.case_id === caseId; } })
    .sort(function (a, b) { return a.quote_id < b.quote_id ? -1 : 1; });
}

function requireQuoteEditable_(ctx, c) {
  if (c.status !== 'In Progress') throw appError_('RULE', 'จัดการใบเสนอราคาได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ (ต้องอนุมัติและรับเรื่องก่อน)');
  if (activeOrderOf_(c.case_id)) throw appError_('RULE', 'ออกใบสั่งแล้ว แก้ใบเสนอราคาไม่ได้ (ยกเลิกใบสั่งก่อน)');
}

function quoteSave_(ctx, p) {
  requireManager_(ctx);
  var e = {};
  var offered = isBlank_(p.offered_price) ? NaN : Number(p.offered_price);
  if (!isFinite(offered) || offered <= 0) e.offered_price = 'ราคาที่เสนอต้องมากกว่า 0';
  else if (offered > 1000000000000) e.offered_price = 'ราคามากเกินไป';
  var nego = '';
  if (!isBlank_(p.negotiated_price)) {
    nego = Number(p.negotiated_price);
    if (!isFinite(nego) || nego <= 0) e.negotiated_price = 'ราคาหลังต่อรองต้องมากกว่า 0';
    else if (nego > 1000000000000) e.negotiated_price = 'ราคามากเกินไป';
  }
  failFields_(e, 'ใบเสนอราคา');
  var qdate = isBlank_(p.quote_date) ? '' : isoOrThrow_(p.quote_date, 'วันที่เสนอราคา');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    requireQuoteEditable_(ctx, c);
    var v = dbGet_('Vendors', p.vendor_id);
    if (!v) throw appError_('VALIDATION', 'ไม่พบผู้ขาย/ผู้รับจ้างที่เลือก');
    if (!toBool_(v.is_active)) throw appError_('RULE', 'ผู้ขาย/ผู้รับจ้างรายนี้ถูกปิดการใช้งาน');
    var all = caseQuotes_(c.case_id);
    var cur = isBlank_(p.quote_id) ? null : all.filter(function (q) { return q.quote_id === p.quote_id; })[0];
    if (!isBlank_(p.quote_id) && !cur) throw appError_('NOT_FOUND', 'ไม่พบใบเสนอราคาที่ต้องการแก้');
    if (all.some(function (q) { return q.vendor_id === p.vendor_id && (!cur || q.quote_id !== cur.quote_id); })) {
      throw appError_('RULE', 'ผู้ขายรายนี้มีใบเสนอราคาในแฟ้มนี้แล้ว (แก้รายการเดิมแทน)');
    }
    var data = { vendor_id: p.vendor_id, quote_date: qdate, offered_price: round2_(offered), negotiated_price: nego === '' ? '' : round2_(nego) };
    if (cur) {
      if (toBool_(cur.is_winner) && cur.vendor_id !== p.vendor_id) throw appError_('RULE', 'เปลี่ยนผู้ขายของรายที่ได้รับคัดเลือกไม่ได้ (ยกเลิกการเลือกก่อน)');
      dbUpdate_('Quotations', cur.quote_id, data, { note: 'แก้ใบเสนอราคา' });
    } else {
      data.case_id = c.case_id;
      dbInsert_('Quotations', data, { note: 'บันทึกใบเสนอราคา' });
      moveStepForward_(c, 'S7');
    }
    return caseDetail_(ctx, c.case_id);
  });
}

function quoteDelete_(ctx, p) {
  requireManager_(ctx);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    requireQuoteEditable_(ctx, c);
    var q = caseQuotes_(c.case_id).filter(function (x) { return x.quote_id === p.quote_id; })[0];
    if (!q) throw appError_('NOT_FOUND', 'ไม่พบใบเสนอราคา');
    if (toBool_(q.is_winner)) throw appError_('RULE', 'รายนี้เป็นผู้ได้รับคัดเลือก ต้องยกเลิกการเลือกก่อนจึงลบได้');
    dbSoftDelete_('Quotations', q.quote_id, { note: 'ลบใบเสนอราคา' });
    return caseDetail_(ctx, c.case_id);
  });
}

function quoteSelect_(ctx, p) {
  requireManager_(ctx);
  var reason = String(p.selection_reason || '').trim();
  if (reason.length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลในการคัดเลือก');
  if (reason.length > DB_MAX_LONGTEXT || reason.charAt(0) === '=') throw appError_('VALIDATION', 'เหตุผลไม่ถูกต้อง');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    requireQuoteEditable_(ctx, c);
    var all = caseQuotes_(c.case_id);
    var q = all.filter(function (x) { return x.quote_id === p.quote_id; })[0];
    if (!q) throw appError_('NOT_FOUND', 'ไม่พบใบเสนอราคา');
    var vendor = dbGet_('Vendors', q.vendor_id);
    if (!vendor || !toBool_(vendor.is_active)) throw appError_('RULE', 'ผู้ขายรายนี้ถูกปิดการใช้งานหรือถูกลบ เลือกไม่ได้');
    all.forEach(function (x) {
      if (x.quote_id !== q.quote_id && toBool_(x.is_winner)) dbUpdate_('Quotations', x.quote_id, { is_winner: false, selection_reason: '' }, { note: 'เปลี่ยนผู้ได้รับคัดเลือก' });
    });
    dbUpdate_('Quotations', q.quote_id, { is_winner: true, selection_reason: reason }, { note: 'เลือกผู้ได้รับคัดเลือก' });
    dbUpdate_('Cases', c.case_id, { vendor_id: q.vendor_id }, { note: 'ผู้ได้รับคัดเลือก ' + q.vendor_id });
    moveStepForward_(caseRow_(c.case_id), 'S8');
    return caseDetail_(ctx, c.case_id);
  });
}

function quoteUnselect_(ctx, p) {
  requireManager_(ctx);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    requireQuoteEditable_(ctx, c);
    var winners = caseQuotes_(c.case_id).filter(function (x) { return toBool_(x.is_winner); });
    if (!winners.length) throw appError_('RULE', 'ยังไม่ได้เลือกผู้ได้รับคัดเลือก');
    winners.forEach(function (x) { dbUpdate_('Quotations', x.quote_id, { is_winner: false, selection_reason: '' }, { note: 'ยกเลิกการเลือก' }); });
    dbUpdate_('Cases', c.case_id, { vendor_id: '' }, { note: 'ยกเลิกการเลือกผู้ได้รับคัดเลือก' });
    return caseDetail_(ctx, c.case_id);
  });
}

// ---------- ใบสั่งซื้อ / ใบสั่งจ้าง ----------

function orderCreate_(ctx, p) {
  requireCan_(ctx, 'orders', 'add');
  var e = {};
  var docNo = textField_(p.doc_no, 'เลขที่ใบสั่ง', 100, e, 'doc_no');
  failFields_(e);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'In Progress') throw appError_('RULE', 'ออกใบสั่งได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ (ผ่านการอนุมัติและรับเรื่องแล้ว)');
    if (isBlank_(c.vendor_id)) throw appError_('RULE', 'ยังไม่ได้เลือกผู้ได้รับคัดเลือก');
    if (activeOrderOf_(c.case_id)) throw appError_('RULE', 'แฟ้มนี้มีใบสั่งอยู่แล้ว');
    var vendor = dbGet_('Vendors', c.vendor_id);
    if (!vendor || !toBool_(vendor.is_active)) throw appError_('RULE', 'ผู้ได้รับคัดเลือกถูกปิดการใช้งานหรือถูกลบ');
    var winner = caseQuotes_(c.case_id).filter(function (q) { return toBool_(q.is_winner); })[0];
    var amount = isBlank_(p.order_amount)
      ? (winner ? Number(isBlank_(winner.negotiated_price) ? winner.offered_price : winner.negotiated_price) : Number(c.total_amount))
      : Number(p.order_amount);
    if (!isFinite(amount) || amount <= 0 || amount > 1000000000000) throw appError_('VALIDATION', 'วงเงินตามใบสั่งต้องมากกว่า 0');
    amount = round2_(amount);
    var orderDate = isBlank_(p.order_date) ? todayIso_() : isoOrThrow_(p.order_date, 'วันที่สั่ง');
    var due = '';
    if (!isBlank_(p.due_date)) due = isoOrThrow_(p.due_date, 'วันครบกำหนด');
    else {
      var t = caseTerms_(c.case_id);
      if (t && !isBlank_(t.delivery_days)) due = addDaysIso_(orderDate, Number(t.delivery_days));
    }
    if (due && due < orderDate) throw appError_('VALIDATION', 'วันครบกำหนดต้องไม่ก่อนวันที่สั่ง');
    var fy = dbGet_('FiscalYears', c.fy_id);

    syncReservation_(c, amount, 'กันงบตามใบสั่ง');   // ตรวจงบก่อนเขียนใบสั่ง
    var ord = dbInsert_('Orders', {
      case_id: c.case_id, vendor_id: c.vendor_id, doc_no: docNo, order_date: orderDate, due_date: due,
      order_amount: amount, status: 'OPEN'
    }, { yearBe: fy.be_year, note: 'ออกใบสั่ง' });
    setCaseDate_(c.case_id, 'ORDER', orderDate);
    setCaseDate_(c.case_id, 'DUE', due);
    moveStepForward_(c, 'S10');
    queueAudit_('CREATE', 'Orders', ord.order_id, null, { case_id: c.case_id, amount: amount }, 'ออกใบสั่งจากแฟ้ม ' + c.case_id);
    return caseDetail_(ctx, c.case_id);
  });
}

function orderUpdate_(ctx, p) {
  requireCan_(ctx, 'orders', 'edit');
  var e = {};
  var docNo = p.doc_no === undefined ? undefined : textField_(p.doc_no, 'เลขที่ใบสั่ง', 100, e, 'doc_no');
  failFields_(e);
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    var ord = activeOrderOf_(c.case_id);
    if (!ord) throw appError_('NOT_FOUND', 'แฟ้มนี้ยังไม่มีใบสั่ง');
    if (ord.status !== 'OPEN') throw appError_('RULE', 'แก้ใบสั่งได้เฉพาะสถานะ OPEN');
    if (caseHasInspections_(c.case_id)) throw appError_('RULE', 'มีการตรวจรับแล้ว แก้ใบสั่งไม่ได้');
    var ch = {};
    if (docNo !== undefined) ch.doc_no = docNo;
    if (!isBlank_(p.order_date)) ch.order_date = isoOrThrow_(p.order_date, 'วันที่สั่ง');
    if (p.due_date !== undefined) ch.due_date = isBlank_(p.due_date) ? '' : isoOrThrow_(p.due_date, 'วันครบกำหนด');
    var od = ch.order_date || ord.order_date, dd = ch.due_date !== undefined ? ch.due_date : ord.due_date;
    if (dd && od && dd < od) throw appError_('VALIDATION', 'วันครบกำหนดต้องไม่ก่อนวันที่สั่ง');
    if (!isBlank_(p.order_amount)) {
      var amt = Number(p.order_amount);
      if (!isFinite(amt) || amt <= 0 || amt > 1000000000000) throw appError_('VALIDATION', 'วงเงินตามใบสั่งต้องมากกว่า 0');
      ch.order_amount = round2_(amt);
      if (ch.order_amount !== Number(ord.order_amount)) syncReservation_(c, ch.order_amount, 'ปรับยอดกันงบตามใบสั่ง');
    }
    dbUpdate_('Orders', ord.order_id, ch, { note: 'แก้ใบสั่ง' });
    if (ch.order_date) setCaseDate_(c.case_id, 'ORDER', ch.order_date);
    if (ch.due_date !== undefined) setCaseDate_(c.case_id, 'DUE', ch.due_date);
    return caseDetail_(ctx, c.case_id);
  });
}

function orderCancel_(ctx, p) {
  requireCan_(ctx, 'orders', 'edit');
  var reason = String(p.reason || '').trim();
  if (reason.length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลที่ยกเลิกใบสั่ง');
  if (reason.length > DB_MAX_LONGTEXT || reason.charAt(0) === '=') throw appError_('VALIDATION', 'เหตุผลไม่ถูกต้อง');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    var ord = activeOrderOf_(c.case_id);
    if (!ord) throw appError_('NOT_FOUND', 'แฟ้มนี้ไม่มีใบสั่งที่ใช้งานอยู่');
    if (caseHasInspections_(c.case_id)) throw appError_('RULE', 'มีการตรวจรับแล้ว ยกเลิกใบสั่งไม่ได้');
    dbUpdate_('Orders', ord.order_id, { status: 'CANCELLED' }, { note: 'ยกเลิกใบสั่ง: ' + reason });
    if (c.status === 'In Progress') {
      syncReservation_(c, c.total_amount, 'คืนยอดกันงบส่วนต่างเมื่อยกเลิกใบสั่ง');
      dbUpdate_('Cases', c.case_id, { current_step: 'S8' }, { note: 'ยกเลิกใบสั่ง กลับไปขั้น S8' });
    }
    setCaseDate_(c.case_id, 'ORDER', '');
    setCaseDate_(c.case_id, 'DUE', '');
    return caseDetail_(ctx, c.case_id);
  });
}

// ---------- ความคืบหน้า / คำเตือน / ปุ่มที่ทำได้ ----------

function caseChecklist_(c, d) {
  var past = ['Approved', 'In Progress', 'Completed'].indexOf(c.status) >= 0;
  var specsFilled = d.items.length > 0 && d.items.every(function (i) { return !isBlank_(i.spec); });
  var scopeFilled = d.terms && !isBlank_(d.terms.scope_of_work);
  var dates = d.dates;
  var rows = [
    ['S1', c.status !== 'Draft', false, ''],
    ['S2', past, false, ''],
    ['S3', !!d.tor, true, 'ไม่บังคับ'],
    ['S4', !!(scopeFilled || specsFilled), true, 'ไม่บังคับ'],
    ['S5', !!dates.CONCUR, true, 'ไม่บังคับ'],
    ['S6', !!dates.REPORT, true, 'ไม่บังคับ'],
    ['S7', d.quotes.length > 0, false, ''],
    ['S8', !!d.winner, false, ''],
    ['S9', !!d.inspect, true, 'ไม่บังคับ'],
    ['S10', !!d.order, false, '']
  ].map(function (r) { return { step: r[0], label: STEP_LABELS[r[0]], done: r[1], optional: r[2], hint: r[3], later: false }; });
  var rv = d.order ? recvSummary_(c.case_id) : null;
  rows.push({ step: 'S11', label: STEP_LABELS.S11, done: !!(rv && rv.totals.accepted > 0), optional: false, hint: '', later: false });
  rows.push({ step: 'S12', label: STEP_LABELS.S12, done: !!(rv && rv.totals.paid > 0), optional: false, hint: '', later: false });
  rows.push({ step: 'S13', label: STEP_LABELS.S13, done: false, optional: false, hint: 'เปิดใช้ในขั้นทะเบียนพัสดุ', later: true });
  return rows;
}

/** ขั้นต่อไปที่ควรทำ (ให้ปุ่ม "ทำขั้นต่อไป" ใช้) */
function caseNext_(c, d, actions, problems) {
  if (c.status === 'Draft') {
    if (!actions.submit) return { action: 'wait', text: 'ฉบับร่าง — รอผู้ขอแก้ไขและส่งขออนุมัติ' };
    if (problems.length) return { action: 'edit', text: 'แก้ไขให้ครบก่อนส่ง: ' + problems[0] };
    return { action: 'submit', text: 'ส่งขออนุมัติ' };
  }
  if (c.status === 'Pending Approval') {
    if (actions.decide) return { action: 'decide', text: 'พิจารณาอนุมัติขั้น "' + (d.plan.current ? d.plan.current.step_name : '') + '"' };
    return { action: 'wait', text: d.plan.current ? 'รอ ' + approverLabel_(d.plan.current, c) + ' อนุมัติขั้น "' + d.plan.current.step_name + '"' : 'รออนุมัติ' };
  }
  if (c.status === 'Approved') {
    return actions.start ? { action: 'start', text: 'รับเรื่องเข้าดำเนินการจัดซื้อจัดจ้าง' } : { action: 'wait', text: 'อนุมัติแล้ว — รอเจ้าหน้าที่พัสดุรับเรื่อง' };
  }
  if (c.status === 'In Progress') {
    if (!d.quotes.length) return { action: 'quotes', text: 'บันทึกผู้เสนอราคา/ใบเสนอราคา' };
    if (!d.winner) return { action: 'winner', text: 'เลือกผู้ได้รับการคัดเลือกพร้อมเหตุผล' };
    if (!d.order) return { action: 'order', text: 'ออกใบสั่งซื้อ/ใบสั่งจ้าง' };
    var rv = recvSummary_(c.case_id);
    if (rv.totals.accepted <= 0) return { action: 'recv', text: 'ออกใบสั่งแล้ว — รอรับของ/ตรวจรับ' };
    if (rv.totals.payable_left > 0.005) return { action: 'recv', text: 'ตรวจรับแล้ว ' + fmtMoney_(rv.totals.accepted) + ' บาท — บันทึกการเบิกจ่ายยอดที่เหลือ ' + fmtMoney_(rv.totals.payable_left) + ' บาท' };
    return { action: 'recv', text: 'ติดตามการอนุมัติ/จ่ายเงินและตรวจรับส่วนที่เหลือ' };
  }
  if (c.status === 'Completed') return { action: 'done', text: 'ตรวจรับและจ่ายเงินครบแล้ว — งานเสร็จสิ้น' };
  if (c.status === 'Rejected') return { action: 'done', text: 'ไม่อนุมัติ — คัดลอกเป็นฉบับร่างใหม่เพื่อแก้ไขและยื่นใหม่ได้' };
  if (c.status === 'Cancelled') return { action: 'done', text: 'แฟ้มนี้ถูกยกเลิกแล้ว' };
  return { action: 'done', text: '' };
}

function caseWarnings_(ctx, c, d) {
  var w = [];
  var t = d.terms;
  if (t && toBool_(t.vat_enabled) && isBlank_(t.vat_rate)) w.push('เปิดคิด VAT แต่ยังไม่ได้ระบุอัตรา VAT (ตั้งค่าที่เมนูตั้งค่าระบบ หรือกรอกในเงื่อนไขของแฟ้ม)');
  if (t && toBool_(t.wht_enabled)) {
    var st = dbGet_('Settings', 'wht.rate');
    if (st && toBool_(st.is_legal) && !toBool_(st.verified)) w.push('อัตราหัก ณ ที่จ่ายเริ่มต้นยังไม่ได้ยืนยันกับระเบียบปัจจุบัน ควรตรวจสอบก่อนใช้');
  }
  var late = dbGet_('Settings', 'terms.late_fee_percent');
  if (t && !isBlank_(t.late_fee_percent) && late && toBool_(late.is_legal) && !toBool_(late.verified)) {
    w.push('อัตราค่าปรับเริ่มต้นยังไม่ได้ยืนยันกับระเบียบปัจจุบัน ควรตรวจสอบก่อนใช้');
  }
  var m = dbGet_('ProcurementMethods', c.method_id);
  if (m && !toBool_(m.is_verified)) w.push('วิธีจัดซื้อ "' + m.name_th + '" ยังไม่ได้ยืนยันวงเงิน/เงื่อนไขกับระเบียบปัจจุบัน ระบบจึงยังไม่ตรวจวงเงินให้');
  if (m) { var rp = methodRangeProblem_(m, Number(c.total_amount)); if (rp) w.push(rp); }
  if (d.winner) {
    var wp = Number(isBlank_(d.winner.negotiated_price) ? d.winner.offered_price : d.winner.negotiated_price);
    if (wp > Number(c.total_amount)) w.push('ราคาของผู้ได้รับคัดเลือกสูงกว่าวงเงินในแฟ้ม (ต้องมีงบเพิ่มตอนออกใบสั่ง)');
    var cheaper = d.quotes.some(function (q) {
      var qp = Number(isBlank_(q.negotiated_price) ? q.offered_price : q.negotiated_price);
      return q.quote_id !== d.winner.quote_id && qp < wp;
    });
    if (cheaper) w.push('ผู้ได้รับคัดเลือกไม่ใช่ผู้เสนอราคาต่ำสุด ตรวจสอบเหตุผลที่ระบุให้ชัดเจน');
  }
  if (c.activity_id && can_(ctx, 'budget', 'view') && ['Draft', 'Pending Approval'].indexOf(c.status) >= 0) {
    try {
      var rem = activityBalanceById_(c.activity_id).balance.remaining;
      if (Number(c.total_amount) > rem) w.push('งบคงเหลือของกิจกรรม (' + fmtMoney_(rem) + ' บาท) ไม่พอสำหรับวงเงินในแฟ้มนี้');
    } catch (err) { /* ไม่แสดงถ้าอ่านงบไม่ได้ */ }
  }
  if (cfgBool_('workflow.warn_date_order', true)) {
    var last = null, lastKey = '';
    ENUMS.dateKey.forEach(function (k) {
      var row = d.dates[k];
      if (!row) return;
      if (last && String(row.doc_date) < last) {
        w.push('วันที่ "' + DATE_KEY_INFO[k].label + '" (' + row.doc_date + ') ย้อนก่อนวันที่ "' + DATE_KEY_INFO[lastKey].label + '" (' + last + ')');
      } else { last = String(row.doc_date); lastKey = k; }
    });
  }
  return w;
}

function canCancelCase_(ctx, c) {
  if (['Draft', 'Pending Approval', 'Approved', 'In Progress'].indexOf(c.status) < 0) return false;
  var early = c.status === 'Draft' || c.status === 'Pending Approval';
  var owner = c.requester_user_id === ctx.email && can_(ctx, 'cases', 'edit');
  return isCaseManager_(ctx) || (early && owner);
}

/** หน้ารายละเอียดแฟ้มงานทั้งหมดที่หน้าเว็บต้องใช้ */
function caseDetail_(ctx, caseId) {
  var c = loadCaseFor_(ctx, caseId);
  var lookups = caseLookups_();
  var items = caseItems_(caseId);
  var terms = caseTerms_(caseId);
  var dates = caseDates_(caseId);
  var quotes = caseQuotes_(caseId);
  var winner = quotes.filter(function (q) { return toBool_(q.is_winner); })[0] || null;
  var order = activeOrderOf_(caseId);
  var cmts = {};
  ENUMS.committeeType.forEach(function (t) {
    var h = committeeOf_(caseId, t);
    cmts[t] = h ? { head: dbPublic_(h), members: committeeMembers_(h.committee_id).map(dbPublic_) } : null;
  });
  var plan = approvalPlan_(c);
  if (c.status !== 'Pending Approval') {
    plan.steps.forEach(function (s) { if (s.state === 'CURRENT') s.state = 'PENDING'; });
  }
  var el = c.status === 'Pending Approval' ? approvalEligibility_(ctx, c) : { ok: false, reason: '' };
  var isManager = can_(ctx, 'procure', 'edit');
  var draftEditable = canEditDraft_(ctx, c);
  var d = { items: items, terms: terms, dates: dates, quotes: quotes, winner: winner, order: order,
    tor: cmts.TOR, inspect: cmts.INSPECT, plan: plan };
  var problems = c.status === 'Draft' && draftEditable ? submitProblems_(ctx, c, items, terms) : [];
  var actions = {
    edit: draftEditable, submit: draftEditable,
    decide: !!el.ok, decide_reason: el.ok ? '' : (el.reason || ''),
    start: c.status === 'Approved' && isManager,
    work: c.status === 'In Progress' && isManager,
    committee: ['Approved', 'In Progress'].indexOf(c.status) >= 0 && isManager,
    info: ['Approved', 'In Progress'].indexOf(c.status) >= 0 && isManager,
    order: c.status === 'In Progress' && can_(ctx, 'orders', 'add') && !!winner && !order,
    order_edit: !!order && order.status === 'OPEN' && can_(ctx, 'orders', 'edit'),
    cancel: canCancelCase_(ctx, c),
    copy: can_(ctx, 'cases', 'add'),
    delete: can_(ctx, 'cases', 'delete') && ['Draft', 'Cancelled'].indexOf(c.status) >= 0,
    print: can_(ctx, 'cases', 'print')
  };

  var budget = null;
  if (c.activity_id && can_(ctx, 'budget', 'view')) {
    try {
      var info = activityBalanceById_(c.activity_id);
      budget = { balance: info.balance, reserved_for_case: reservedNetForCase_(caseId) };
    } catch (err) { budget = null; }
  }
  var approvals = caseApprovals_(caseId).map(function (a) {
    var o = dbPublic_(a); o.approver_name = a.approver_name || userName_(a.approver_user_id); return o;
  });
  var act = c.activity_id ? lookups.activities[c.activity_id] : null;
  var prj = c.project_id ? dbGet_('Projects', c.project_id) : null;
  var src = act ? dbGet_('BudgetSources', act.source_id) : null;
  return {
    case: dbPublic_(c),
    requester_name: c.requester_name || lookups.users[c.requester_user_id] || c.requester_user_id,
    activity_name: act ? act.name_th : '', project_name: prj ? prj.name_th : '', source_name: src ? src.name_th : '',
    method_name: lookups.methods[c.method_id] || '',
    vendor_name: c.vendor_id ? (lookups.vendors[c.vendor_id] || '') : '',
    items: items.map(dbPublic_),
    terms: terms ? dbPublic_(terms) : null,
    dates: Object.keys(dates).reduce(function (o, k) { o[k] = { doc_date: dates[k].doc_date, note: dates[k].note }; return o; }, {}),
    committees: cmts,
    quotes: quotes.map(function (q) { var o = dbPublic_(q); o.vendor_name = lookups.vendors[q.vendor_id] || q.vendor_id; return o; }),
    order: order ? dbPublic_(order) : null,
    approval_plan: plan.steps,
    approvals: approvals,
    checklist: caseChecklist_(c, d),
    warnings: caseWarnings_(ctx, c, d),
    submit_problems: problems,
    next: caseNext_(c, d, actions, problems),
    actions: actions,
    budget: budget
  };
}

// ---------- ข้อมูลสำหรับฟอร์ม/ตัวเลือก ----------

function caseFormData_(ctx) {
  requireCan_(ctx, 'cases', 'view');
  var seeBudget = can_(ctx, 'budget', 'view');
  var fy = currentFiscalYear_();
  var projects = {};
  dbList_('Projects').forEach(function (p) { projects[p.project_id] = p; });
  var sources = {};
  dbList_('BudgetSources').forEach(function (s) { sources[s.source_id] = s; });
  var fys = {};
  dbList_('FiscalYears').forEach(function (f) { fys[f.fy_id] = f; });
  var activities = [];
  dbList_('Activities', { where: function (a) { return toBool_(a.is_active); } }).forEach(function (a) {
    var prj = projects[a.project_id];
    if (!prj || !toBool_(prj.is_active)) return;
    var f = fys[prj.fy_id];
    if (!f || toBool_(f.is_closed)) return;
    var src = sources[a.source_id];
    var row = { activity_id: a.activity_id, name_th: a.name_th, project_id: a.project_id, project_name: prj.name_th,
      source_id: a.source_id, source_name: src ? src.name_th : '', fy_id: prj.fy_id, be_year: f.be_year,
      department: prj.department || '' };
    if (seeBudget) row.remaining = activityBalanceById_(a.activity_id).balance.remaining;
    activities.push(row);
  });
  activities.sort(function (a, b) { return b.be_year - a.be_year || (a.project_name < b.project_name ? -1 : 1) || (a.name_th < b.name_th ? -1 : 1); });
  var methods = dbList_('ProcurementMethods', { where: function (m) { return toBool_(m.is_active); } })
    .sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); })
    .map(function (m) { return { method_id: m.method_id, name_th: m.name_th, is_verified: toBool_(m.is_verified) }; });
  var vendors = dbList_('Vendors', { where: function (v) { return toBool_(v.is_active); } })
    .map(function (v) { return { vendor_id: v.vendor_id, name: v.name, tax_id: v.tax_id }; })
    .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
  var unitCount = {};
  dbList_('CaseItems').forEach(function (i) { if (i.unit) unitCount[i.unit] = (unitCount[i.unit] || 0) + 1; });
  var units = Object.keys(unitCount).sort(function (a, b) { return unitCount[b] - unitCount[a]; }).slice(0, 30);
  ['ชิ้น', 'อัน', 'เครื่อง', 'ชุด', 'กล่อง', 'ห่อ', 'เล่ม', 'ตัว', 'งาน'].forEach(function (u) { if (!unitCount[u]) units.push(u); });
  return {
    current_fy_id: fy ? fy.fy_id : '', activities: activities, methods: methods, vendors: vendors,
    users: lookupUsers_(), units: units, term_defaults: termsDefaults_(ctx), prefs: prefsGet_(ctx),
    can_choose_requester: isCaseManager_(ctx), can_see_budget: seeBudget
  };
}

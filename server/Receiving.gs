/**
 * Receiving.gs — ตรวจรับ (หลายงวด) และเบิกจ่าย
 *
 * กติกา:
 *  - ตรวจรับได้เมื่อมีใบสั่งที่ใช้งานอยู่ ตรวจรับสะสมของแต่ละรายการต้องไม่เกินจำนวนที่สั่ง
 *  - มูลค่าที่ตรวจรับ = Σ(จำนวนที่รับ × ราคาต่อหน่วย) ของรายการที่ไม่ใช่ "ไม่ผ่าน" ปรับตามสัดส่วนวงเงินใบสั่ง
 *  - เบิกจ่ายแยกจากตรวจรับ: ยอดเบิกรวม (ที่ไม่ยกเลิก) ต้องไม่เกินมูลค่าที่ตรวจรับแล้ว
 *  - ยอดสุทธิ = ยอดที่ตรวจรับ − ภาษีหัก ณ ที่จ่าย (VAT เป็นข้อมูลประกอบ ผู้ใช้กรอกเอง ระบบไม่ใส่อัตราเอง)
 *  - เมื่อสถานะเป็น "จ่ายแล้ว" ระบบตัดงบ: คืนยอดกันไว้แล้วบันทึกยอดใช้จ่ายจริง
 *  - จ่ายแล้วยกเลิกไม่ได้ (แก้ด้วยรายการคืนเงินในหน้างบประมาณ)
 */

var PAY_FLOW_ = {
  DRAFT: ['REQUESTED', 'CANCELLED'],
  REQUESTED: ['APPROVED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['PAID', 'REQUESTED', 'CANCELLED'],
  PAID: [],
  CANCELLED: []
};

/** ปี พ.ศ. ของปีงบประมาณแฟ้มงาน ใช้ออกรหัส INS/PAY */
function recvYearBe_(c) {
  var fy = dbGet_('FiscalYears', c.fy_id);
  if (!fy) throw appError_('RULE', 'ไม่พบปีงบประมาณของแฟ้มงาน');
  return fy.be_year;
}

function recvMoney_(n) { return round2_(Number(n) || 0); }

function recvInspections_(caseId) {
  return dbList_('Inspections', { where: function (r) { return r.case_id === caseId; } })
    .sort(function (a, b) { return Number(a.installment_no) - Number(b.installment_no); });
}

function recvPayments_(caseId) {
  return dbList_('Payments', { where: function (r) { return r.case_id === caseId; } })
    .sort(function (a, b) { return a.pay_id < b.pay_id ? -1 : 1; });
}

/** ตัวคูณปรับมูลค่ารายการให้ตรงวงเงินใบสั่ง (กรณีต่อรองราคา) */
function recvScale_(items, order) {
  var sum = 0;
  items.forEach(function (i) { sum += Number(i.quantity) * Number(i.unit_price); });
  if (!(sum > 0) || !order) return 1;
  return Number(order.order_amount) / sum;
}

/** จำนวนที่ตรวจรับแล้วสะสมต่อรายการ (ไม่นับรายการที่ไม่ผ่าน) */
function recvAcceptedQty_(caseId, exceptInspId) {
  var acc = {};
  recvInspections_(caseId).forEach(function (insp) {
    if (insp.insp_id === exceptInspId) return;
    dbList_('InspectionItems', { where: function (r) { return r.insp_id === insp.insp_id; } }).forEach(function (ii) {
      if (ii.item_result === 'FAIL') return;
      acc[ii.item_id] = round2_((acc[ii.item_id] || 0) + Number(ii.qty_received));
    });
  });
  return acc;
}

function recvSummary_(caseId) {
  var order = activeOrderOf_(caseId);
  var items = caseItems_(caseId);
  var acc = recvAcceptedQty_(caseId, '');
  var scale = recvScale_(items, order);
  var inspections = recvInspections_(caseId).map(function (insp) {
    var lines = dbList_('InspectionItems', { where: function (r) { return r.insp_id === insp.insp_id; } });
    var o = dbPublic_(insp);
    o.items = lines.map(dbPublic_);
    return o;
  });
  var accepted = 0;
  inspections.forEach(function (i) { accepted += Number(i.accepted_amount || 0); });
  var payments = recvPayments_(caseId).map(dbPublic_);
  var committed = 0, paid = 0;
  payments.forEach(function (p) {
    if (p.status !== 'CANCELLED') committed += Number(p.gross_amount);
    if (p.status === 'PAID') paid += Number(p.gross_amount);
  });
  return {
    order: order ? dbPublic_(order) : null,
    items: items.map(function (i) {
      var got = acc[i.item_id] || 0;
      return {
        item_id: i.item_id, line_no: i.line_no, description: i.description, unit: i.unit,
        quantity: Number(i.quantity), unit_price: Number(i.unit_price),
        qty_accepted: got, qty_remaining: round2_(Number(i.quantity) - got)
      };
    }),
    scale: scale,
    inspections: inspections,
    payments: payments,
    totals: {
      order_amount: order ? Number(order.order_amount) : 0,
      accepted: round2_(accepted), committed: round2_(committed), paid: round2_(paid),
      payable_left: round2_(accepted - committed)
    },
    pay_flow: PAY_FLOW_
  };
}

function inspList_(ctx, p) {
  requireCan_(ctx, 'inspections', 'view');
  loadCaseFor_(ctx, p.case_id);
  return recvSummary_(p.case_id);
}

function inspSave_(ctx, p) {
  requireCan_(ctx, 'inspections', 'add');
  return dbRun_(function () {
    var c = loadCaseFor_(ctx, p.case_id);
    if (c.status !== 'In Progress') throw appError_('RULE', 'ตรวจรับได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ');
    var order = activeOrderOf_(c.case_id);
    if (!order) throw appError_('RULE', 'ต้องมีใบสั่งซื้อ/สั่งจ้างก่อนจึงตรวจรับได้');
    var e = {};
    var docNo = textField_(p.doc_no, 'เลขที่เอกสารตรวจรับ', 100, e, 'doc_no');
    var note = textField_(p.note, 'หมายเหตุ', 2000, e, 'note');
    failFields_(e);
    var delivered = isBlank_(p.delivered_date) ? '' : isoOrThrow_(p.delivered_date, 'วันที่ส่งมอบ');
    var inspectDate = isBlank_(p.inspect_date) ? todayIso_() : isoOrThrow_(p.inspect_date, 'วันที่ตรวจรับ');
    var lines = Array.isArray(p.items) ? p.items : [];
    if (!lines.length) throw appError_('VALIDATION', 'ต้องระบุรายการที่ตรวจรับอย่างน้อย 1 รายการ');

    var items = caseItems_(c.case_id);
    var byId = {};
    items.forEach(function (i) { byId[i.item_id] = i; });
    var acc = recvAcceptedQty_(c.case_id, '');
    var scale = recvScale_(items, order);
    var seen = {};
    var rows = [];
    var amount = 0, anyReceived = false;
    lines.forEach(function (ln) {
      var it = byId[ln.item_id];
      if (!it) throw appError_('VALIDATION', 'ไม่พบรายการ ' + ln.item_id + ' ในแฟ้มนี้');
      if (seen[ln.item_id]) throw appError_('VALIDATION', 'รายการซ้ำในการตรวจรับเดียวกัน');
      seen[ln.item_id] = true;
      var q = Number(ln.qty_received);
      if (!isFinite(q) || q < 0) throw appError_('VALIDATION', 'จำนวนที่ได้รับของ "' + it.description + '" ต้องเป็นตัวเลขไม่ติดลบ');
      var res = ln.item_result || (q > 0 ? 'PASS' : 'FAIL');
      if (ENUMS.itemResult.indexOf(res) < 0) throw appError_('VALIDATION', 'ผลรายการไม่ถูกต้อง');
      var lineNote = textField_(ln.note, 'หมายเหตุรายการ', 500, e, 'note');
      failFields_(e);
      if (res !== 'FAIL') {
        var left = round2_(Number(it.quantity) - (acc[it.item_id] || 0));
        if (q > left + 1e-9) throw appError_('RULE', 'รับ "' + it.description + '" เกินที่เหลือ (เหลือ ' + left + ' ' + it.unit + ')');
        amount += q * Number(it.unit_price) * scale;
        if (q > 0) anyReceived = true;
      }
      rows.push({ it: it, q: q, res: res, note: lineNote });
    });
    if (!anyReceived && rows.every(function (r) { return r.res !== 'FAIL'; })) {
      throw appError_('VALIDATION', 'ยังไม่ได้ระบุจำนวนที่ได้รับ');
    }
    amount = recvMoney_(amount);

    // ผลรวม: ครบทุกรายการหรือไม่ (นับสะสมรวมงวดนี้)
    var full = true;
    items.forEach(function (i) {
      var got = acc[i.item_id] || 0;
      var r = rows.filter(function (x) { return x.it.item_id === i.item_id; })[0];
      if (r && r.res !== 'FAIL') got += r.q;
      if (got < Number(i.quantity) - 1e-9) full = false;
    });
    var result = full ? 'FULL' : (anyReceived ? 'PARTIAL' : 'FAILED');
    var nextNo = recvInspections_(c.case_id).reduce(function (m, r) { return Math.max(m, Number(r.installment_no)); }, 0) + 1;

    var insp = dbInsert_('Inspections', {
      case_id: c.case_id, order_id: order.order_id, installment_no: nextNo, doc_no: docNo,
      delivered_date: delivered, inspect_date: inspectDate, result: result,
      accepted_amount: amount, note: note
    }, { yearBe: recvYearBe_(c), note: 'บันทึกตรวจรับงวดที่ ' + nextNo });
    rows.forEach(function (r) {
      dbInsert_('InspectionItems', {
        insp_id: insp.insp_id, item_id: r.it.item_id, qty_ordered: Number(r.it.quantity),
        qty_received: r.q, item_result: r.res, note: r.note
      }, { note: 'รายการตรวจรับ' });
    });
    recvAfterChange_(c, order);
    return recvSummary_(c.case_id);
  });
}

/** อัปเดตสถานะใบสั่งและขั้นตอนหลังตรวจรับเปลี่ยน */
function recvAfterChange_(c, order) {
  var acc = recvAcceptedQty_(c.case_id, '');
  var items = caseItems_(c.case_id);
  var full = items.length > 0 && items.every(function (i) { return (acc[i.item_id] || 0) >= Number(i.quantity) - 1e-9; });
  var any = Object.keys(acc).some(function (k) { return acc[k] > 0; });
  var st = full ? 'CLOSED' : (any ? 'PARTIAL' : 'OPEN');
  if (order.status !== st) dbUpdate_('Orders', order.order_id, { status: st }, { note: 'สถานะใบสั่งตามการตรวจรับ' });
  if (any) moveStepForward_(c, 'S11');
}

function inspDelete_(ctx, p) {
  requireCan_(ctx, 'inspections', 'delete');
  var reason = String(p.reason || '').trim();
  if (reason.length < 3) throw appError_('VALIDATION', 'ต้องระบุเหตุผลที่ลบการตรวจรับ');
  if (reason.charAt(0) === '=' || reason.length > 500) throw appError_('VALIDATION', 'เหตุผลไม่ถูกต้อง');
  return dbRun_(function () {
    var insp = dbGet_('Inspections', p.insp_id);
    if (!insp) throw appError_('NOT_FOUND', 'ไม่พบการตรวจรับ');
    var c = loadCaseFor_(ctx, insp.case_id);
    if (c.status !== 'In Progress') throw appError_('RULE', 'แก้ไขการตรวจรับได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ');
    var used = recvPayments_(c.case_id).filter(function (x) { return x.insp_id === insp.insp_id && x.status !== 'CANCELLED'; });
    if (used.length) throw appError_('RULE', 'มีการเบิกจ่ายอ้างอิงการตรวจรับงวดนี้อยู่ ต้องยกเลิกการเบิกจ่ายก่อน');
    dbList_('InspectionItems', { where: function (r) { return r.insp_id === insp.insp_id; } }).forEach(function (ii) {
      dbSoftDelete_('InspectionItems', ii.ii_id, { note: 'ลบพร้อมการตรวจรับ: ' + reason });
    });
    dbSoftDelete_('Inspections', insp.insp_id, { note: 'ลบการตรวจรับ: ' + reason });
    var order = activeOrderOf_(c.case_id);
    if (order) recvAfterChange_(c, order);
    return recvSummary_(c.case_id);
  });
}

// ---------- เบิกจ่าย ----------

function payFields_(p, e) {
  var out = {
    doc_no: textField_(p.doc_no, 'เลขที่เอกสารเบิกจ่าย', 100, e, 'doc_no'),
    loan_ref: textField_(p.loan_ref, 'เลขที่ บค./บจ.', 100, e, 'loan_ref'),
    note: textField_(p.note, 'หมายเหตุ', 2000, e, 'note')
  };
  out.vat = isBlank_(p.vat_amount) ? 0 : numField_(p.vat_amount, 'ภาษีมูลค่าเพิ่ม', 0, 1000000000000, false, e, 'vat_amount');
  out.wht = isBlank_(p.wht_amount) ? 0 : numField_(p.wht_amount, 'ภาษีหัก ณ ที่จ่าย', 0, 1000000000000, false, e, 'wht_amount');
  failFields_(e);
  return out;
}

function paySave_(ctx, p) {
  requireCan_(ctx, 'payments', p.pay_id ? 'edit' : 'add');
  var e = {};
  var f = payFields_(p, e);
  return dbRun_(function () {
    var existing = null, c;
    if (p.pay_id) {
      existing = dbGet_('Payments', p.pay_id);
      if (!existing) throw appError_('NOT_FOUND', 'ไม่พบรายการเบิกจ่าย');
      if (existing.status !== 'DRAFT' && existing.status !== 'REQUESTED') throw appError_('RULE', 'แก้ไขได้เฉพาะรายการที่ยังไม่อนุมัติ');
      c = loadCaseFor_(ctx, existing.case_id);
    } else {
      c = loadCaseFor_(ctx, p.case_id);
    }
    if (c.status !== 'In Progress') throw appError_('RULE', 'เบิกจ่ายได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ');
    var sum = recvSummary_(c.case_id);
    var inspId = existing ? existing.insp_id : (p.insp_id || '');
    var insp = null;
    if (!isBlank_(inspId)) {
      insp = sum.inspections.filter(function (i) { return i.insp_id === inspId; })[0];
      if (!insp) throw appError_('VALIDATION', 'ไม่พบการตรวจรับที่อ้างอิง');
    }
    if (!sum.inspections.length) throw appError_('RULE', 'ยังไม่มีการตรวจรับ จึงเบิกจ่ายไม่ได้');
    var others = sum.payments.filter(function (x) { return x.status !== 'CANCELLED' && (!existing || x.pay_id !== existing.pay_id); });
    var committedAll = 0, committedInsp = 0;
    others.forEach(function (x) {
      committedAll += Number(x.gross_amount);
      if (insp && x.insp_id === insp.insp_id) committedInsp += Number(x.gross_amount);
    });
    var limit = insp ? round2_(Number(insp.accepted_amount) - committedInsp) : round2_(sum.totals.accepted - committedAll);
    var gross = isBlank_(p.gross_amount) ? limit : recvMoney_(p.gross_amount);
    if (!(gross > 0)) throw appError_('VALIDATION', 'ไม่มียอดที่เบิกได้ (ยอดที่ตรวจรับถูกเบิกครบแล้ว หรือยังเป็นศูนย์)');
    if (gross > limit + 0.005) throw appError_('RULE', 'ยอดเบิกเกินยอดที่ตรวจรับและยังไม่ได้เบิก (เบิกได้อีก ' + fmtMoney_(limit) + ' บาท)');
    if (f.wht > gross + 0.005) throw appError_('VALIDATION', 'ภาษีหัก ณ ที่จ่ายมากกว่ายอดเบิก');
    var requestDate = isBlank_(p.request_date) ? (existing ? existing.request_date : '') : isoOrThrow_(p.request_date, 'วันที่ขอเบิก');
    var data = {
      gross_amount: gross, vat_amount: recvMoney_(f.vat), wht_amount: recvMoney_(f.wht),
      net_amount: recvMoney_(gross - f.wht), request_date: requestDate,
      doc_no: f.doc_no, loan_ref: f.loan_ref, note: f.note
    };
    if (existing) {
      dbUpdate_('Payments', existing.pay_id, data, { note: 'แก้รายการเบิกจ่าย' });
    } else {
      data.case_id = c.case_id; data.insp_id = inspId; data.status = 'DRAFT';
      dbInsert_('Payments', data, { yearBe: recvYearBe_(c), note: 'สร้างรายการเบิกจ่าย' });
    }
    return recvSummary_(c.case_id);
  });
}

function payStatus_(ctx, p) {
  requireCan_(ctx, 'payments', 'edit');
  var to = String(p.status || '');
  if (ENUMS.paymentStatus.indexOf(to) < 0) throw appError_('VALIDATION', 'สถานะไม่ถูกต้อง');
  return dbRun_(function () {
    var pay = dbGet_('Payments', p.pay_id);
    if (!pay) throw appError_('NOT_FOUND', 'ไม่พบรายการเบิกจ่าย');
    var c = loadCaseFor_(ctx, pay.case_id);
    if (c.status !== 'In Progress') throw appError_('RULE', 'แก้สถานะเบิกจ่ายได้เมื่อแฟ้มอยู่ระหว่างดำเนินการ');
    if ((PAY_FLOW_[pay.status] || []).indexOf(to) < 0) {
      throw appError_('RULE', pay.status === 'PAID' ? 'จ่ายแล้วแก้สถานะไม่ได้ (หากผิดพลาดให้บันทึกคืนเงินในหน้างบประมาณ)' : 'เปลี่ยนสถานะนี้ไม่ได้');
    }
    var ch = { status: to };
    if (to === 'REQUESTED' && isBlank_(pay.request_date)) ch.request_date = isBlank_(p.date) ? todayIso_() : isoOrThrow_(p.date, 'วันที่');
    if (to === 'REQUESTED') moveStepForward_(c, 'S12');
    if (to === 'PAID') {
      var payDate = isBlank_(p.date) ? (pay.pay_date || '') : isoOrThrow_(p.date, 'วันที่เบิกจ่าย');
      if (isBlank_(payDate)) throw appError_('VALIDATION', 'ต้องระบุวันที่เบิกจ่าย');
      ch.pay_date = payDate;
      payPostBudget_(c, pay, payDate);
    }
    dbUpdate_('Payments', pay.pay_id, ch, { note: 'เปลี่ยนสถานะเป็น ' + to });
    if (to === 'PAID') {
      setCaseDate_(c.case_id, 'PAID', ch.pay_date);
      payMaybeComplete_(c.case_id);
    }
    return recvSummary_(c.case_id);
  });
}

/** ตัดงบเมื่อจ่ายจริง: คืนยอดกันก่อน แล้วบันทึกยอดใช้จ่าย */
function payPostBudget_(c, pay, payDate) {
  if (isBlank_(c.activity_id)) throw appError_('RULE', 'แฟ้มนี้ยังไม่ได้ระบุกิจกรรม/แหล่งงบ จึงตัดงบไม่ได้');
  var gross = Number(pay.gross_amount);
  var reserved = reservedNetForCase_(c.case_id);
  var rel = Math.min(gross, reserved);
  var o = { caseId: c.case_id, date: payDate, refDoc: pay.doc_no || pay.pay_id };
  if (rel > 0) budgetPost_(c.activity_id, 'RELEASE_RESERVE', rel, { caseId: c.case_id, date: payDate, refDoc: o.refDoc, note: 'คืนยอดกันเมื่อจ่ายจริง' });
  budgetPost_(c.activity_id, 'SPEND', gross, { caseId: c.case_id, date: payDate, refDoc: o.refDoc, note: 'จ่ายจริง ' + pay.pay_id });
}

/** จ่ายครบวงเงินใบสั่งและตรวจรับครบ → ปิดงาน พร้อมคืนยอดกันที่เหลือ */
function payMaybeComplete_(caseId) {
  var c = caseRow_(caseId);
  var order = activeOrderOf_(caseId);
  if (!order || c.status !== 'In Progress') return;
  var sum = recvSummary_(caseId);
  if (order.status !== 'CLOSED') return;
  if (sum.totals.paid < sum.totals.accepted - 0.005) return;
  var left = reservedNetForCase_(caseId);
  if (left > 0 && !isBlank_(c.activity_id)) {
    budgetPost_(c.activity_id, 'RELEASE_RESERVE', left, { caseId: caseId, date: todayIso_(), note: 'ปิดงาน: คืนยอดกันที่เหลือ' });
  }
  dbUpdate_('Cases', caseId, { status: 'Completed', current_step: 'S12' }, { note: 'ตรวจรับและจ่ายครบ ปิดงาน' });
}

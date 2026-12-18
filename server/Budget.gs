/**
 * Budget.gs  (server/Budget.gs)
 * คำนวณและบันทึกการเคลื่อนไหวของงบประมาณ
 * Phase 3: ระบบพื้นฐาน (ใช้ต่อใน Phase 4 สำหรับกันวงเงิน และ Phase 6 สำหรับจ่ายจริง)
 *
 *   คงเหลือ = จัดสรร + Σ ADJUST − Σ RESERVE + Σ RELEASE_RESERVE − Σ SPEND + Σ REFUND
 *   กันไว้ (reserved) = Σ RESERVE − Σ RELEASE_RESERVE        ใช้จริง (spent) = Σ SPEND − Σ REFUND
 * ตาราง BudgetTransactions เพิ่มอย่างเดียว: แก้ผิดด้วยการเพิ่มรายการกลับรายการ
 */

function round2_(n) { return Math.round(Number(n) * 100) / 100; }

/** สรุปยอดของกิจกรรมจากรายการเคลื่อนไหวที่ส่งมา */
function activityBalance_(activity, txns) {
  var sum = { ADJUST: 0, RESERVE: 0, RELEASE_RESERVE: 0, SPEND: 0, REFUND: 0 };
  txns.forEach(function (t) {
    if (t.activity_id === activity.activity_id && sum.hasOwnProperty(t.txn_type)) sum[t.txn_type] += Number(t.amount) || 0;
  });
  var alloc = Number(activity.allocated_amount) || 0;
  var reserved = round2_(sum.RESERVE - sum.RELEASE_RESERVE);
  var spent = round2_(sum.SPEND - sum.REFUND);
  return {
    activity_id: activity.activity_id,
    allocated: round2_(alloc),
    adjust: round2_(sum.ADJUST),
    total: round2_(alloc + sum.ADJUST),
    reserved: reserved,
    spent: spent,
    remaining: round2_(alloc + sum.ADJUST - reserved - spent)
  };
}

function emptyTotals_() { return { allocated: 0, adjust: 0, total: 0, reserved: 0, spent: 0, remaining: 0 }; }

function addTotals_(a, b) {
  ['allocated', 'adjust', 'total', 'reserved', 'spent', 'remaining'].forEach(function (k) { a[k] = round2_(a[k] + b[k]); });
}

/**
 * ภาพรวมงบของปีงบประมาณ: รายกิจกรรม รายโครงการ รายแหล่งงบ และยอดรวม
 * ใช้กิจกรรมที่ยังไม่ถูกลบเท่านั้น
 */
function budgetOverview_(fyId) {
  var projects = dbList_('Projects', { where: function (p) { return p.fy_id === fyId; } });
  var projIds = {};
  projects.forEach(function (p) { projIds[p.project_id] = true; });
  var acts = dbList_('Activities', { where: function (a) { return projIds[a.project_id]; } });
  var actIds = {};
  acts.forEach(function (a) { actIds[a.activity_id] = true; });
  var txns = dbLoad_('BudgetTransactions').rows.filter(function (t) { return actIds[t.activity_id]; });
  var sources = {};
  dbList_('BudgetSources', { includeDeleted: true }).forEach(function (s) { sources[s.source_id] = s; });

  var totals = emptyTotals_();
  var byProject = {}, bySource = {};
  projects.forEach(function (p) { byProject[p.project_id] = { project_id: p.project_id, name_th: p.name_th, department: p.department, totals: emptyTotals_(), activities: [] }; });
  var activities = acts.map(function (a) {
    var b = activityBalance_(a, txns);
    var row = { activity_id: a.activity_id, project_id: a.project_id, source_id: a.source_id, name_th: a.name_th,
      expense_category: a.expense_category, is_active: a.is_active, balance: b };
    addTotals_(totals, b);
    addTotals_(byProject[a.project_id].totals, b);
    byProject[a.project_id].activities.push(row);
    if (!bySource[a.source_id]) bySource[a.source_id] = { source_id: a.source_id, name_th: sources[a.source_id] ? sources[a.source_id].name_th : a.source_id, totals: emptyTotals_() };
    addTotals_(bySource[a.source_id].totals, b);
    return row;
  });
  return {
    fy_id: fyId, totals: totals, activities: activities,
    projects: Object.keys(byProject).map(function (k) { return byProject[k]; }),
    sources: Object.keys(bySource).map(function (k) { return bySource[k]; })
  };
}

/** ยอดของกิจกรรมเดียว (ใช้ตรวจก่อนกันวงเงิน) */
function activityBalanceById_(activityId) {
  var act = dbGet_('Activities', activityId);
  if (!act) throw appError_('NOT_FOUND', 'ไม่พบกิจกรรม ' + activityId);
  var txns = dbLoad_('BudgetTransactions').rows.filter(function (t) { return t.activity_id === activityId; });
  return { activity: act, balance: activityBalance_(act, txns) };
}

/** ปีงบประมาณของกิจกรรม (ผ่านโครงการ) */
function fiscalYearOfActivity_(activity) {
  var prj = dbGet_('Projects', activity.project_id);
  if (!prj) throw appError_('RULE', 'กิจกรรมนี้ไม่มีโครงการที่ใช้งานอยู่');
  var fy = dbGet_('FiscalYears', prj.fy_id);
  if (!fy) throw appError_('RULE', 'ไม่พบปีงบประมาณของโครงการ');
  return fy;
}

/**
 * บันทึกรายการเคลื่อนไหวงบ พร้อมตรวจยอด (ตรวจและเขียนภายใต้ Lock เดียวกัน กันสองคนกันวงเงินเกินพร้อมกัน)
 * @param type ADJUST | RESERVE | RELEASE_RESERVE | SPEND | REFUND
 * @param amount ADJUST: ไม่เป็นศูนย์ (ติดลบ = ลดวงเงิน) ชนิดอื่น: มากกว่าศูนย์
 * @param o { caseId, date, refDoc, note }
 */
function budgetPost_(activityId, type, amount, o) {
  o = o || {};
  if (ENUMS.budgetTxn.indexOf(type) < 0) throw appError_('VALIDATION', 'ชนิดรายการงบไม่ถูกต้อง');
  var amt = Number(amount);
  if (!isFinite(amt)) throw appError_('VALIDATION', 'จำนวนเงินไม่ถูกต้อง');
  amt = round2_(amt);
  if (type === 'ADJUST' ? amt === 0 : amt <= 0) {
    throw appError_('VALIDATION', type === 'ADJUST' ? 'จำนวนเงินปรับปรุงต้องไม่เป็นศูนย์' : 'จำนวนเงินต้องมากกว่าศูนย์');
  }
  return dbRun_(function () {
    var info = activityBalanceById_(activityId);
    if (!toBool_(info.activity.is_active) && type !== 'RELEASE_RESERVE' && type !== 'REFUND') {
      throw appError_('RULE', 'กิจกรรมนี้ถูกปิดการใช้งาน');
    }
    var fy = fiscalYearOfActivity_(info.activity);
    if (toBool_(fy.is_closed)) throw appError_('RULE', 'ปีงบประมาณ ' + fy.be_year + ' ปิดแล้ว บันทึกงบไม่ได้');
    var b = info.balance;
    var fmt = fmtMoney_;
    if ((type === 'RESERVE' || type === 'SPEND') && amt > b.remaining) {
      throw appError_('RULE', 'งบคงเหลือไม่พอ (คงเหลือ ' + fmt(b.remaining) + ' บาท ต้องการ ' + fmt(amt) + ' บาท)');
    }
    if (type === 'ADJUST' && b.remaining + amt < 0) {
      throw appError_('RULE', 'ลดวงเงินไม่ได้ เพราะจะต่ำกว่ายอดที่กันไว้/ใช้ไปแล้ว (คงเหลือ ' + fmt(b.remaining) + ' บาท)');
    }
    if (type === 'RELEASE_RESERVE' && amt > b.reserved) {
      throw appError_('RULE', 'คืนยอดกันเกินกว่าที่กันไว้ (กันไว้ ' + fmt(b.reserved) + ' บาท)');
    }
    if (type === 'REFUND' && amt > b.spent) {
      throw appError_('RULE', 'คืนเงินเกินกว่าที่ใช้ไป (ใช้ไป ' + fmt(b.spent) + ' บาท)');
    }
    var row = dbInsert_('BudgetTransactions', {
      activity_id: activityId, case_id: o.caseId || '', txn_type: type, amount: amt,
      txn_date: o.date || todayIso_(), ref_doc: o.refDoc || '', note: o.note || ''
    }, { note: 'บันทึกงบ ' + type });
    return { txn: row, balance: activityBalanceById_(activityId).balance };
  });
}

/** รายการเคลื่อนไหวของกิจกรรม (เรียงตามวันที่แล้วรหัส) */
function budgetLedger_(activityId) {
  var info = activityBalanceById_(activityId);
  var txns = dbLoad_('BudgetTransactions').rows
    .filter(function (t) { return t.activity_id === activityId; })
    .map(dbPublic_)
    .sort(function (a, b) { return a.txn_date < b.txn_date ? -1 : a.txn_date > b.txn_date ? 1 : (a.txn_id < b.txn_id ? -1 : 1); });
  return { activity: dbPublic_(info.activity), balance: info.balance, transactions: txns };
}

/**
 * Dashboard.gs  (server/Dashboard.gs)
 * ข้อมูลสรุปหน้าแรก (ภาพรวมงบ จำนวนงานตามสถานะ งานที่ต้องทำวันนี้ รายการล่าสุด)
 * Phase 3: ระบบพื้นฐาน — ส่วนของแฟ้มงาน/ใบสั่งจะมีข้อมูลเมื่อถึง Phase 4-6 (ตอนนี้นับได้ 0)
 */

var CASE_STATUS_GROUPS_ = {
  pendingApproval: ['Submitted', 'Pending Approval'],
  inProgress: ['Approved', 'In Progress'],
  completed: ['Completed'],
  closedOther: ['Rejected', 'Cancelled'],
  draft: ['Draft']
};

function currentFiscalYear_() {
  var cur = dbList_('FiscalYears', { where: function (f) { return toBool_(f.is_current); } });
  return cur.length ? cur[0] : null;
}

function addDaysIso_(iso, days) {
  var p = parseDateParts_(iso);
  var d = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return d.getUTCFullYear() + '-' + padLeft_(d.getUTCMonth() + 1, 2) + '-' + padLeft_(d.getUTCDate(), 2);
}

function dashboardData_(ctx, fyId) {
  requireCan_(ctx, 'dashboard', 'view');
  var fy = fyId ? dbGet_('FiscalYears', fyId) : currentFiscalYear_();
  if (!fy) throw appError_('RULE', 'ยังไม่มีปีงบประมาณปัจจุบัน — ให้ผู้ดูแลระบบตั้งค่าที่เมนู "ปีงบประมาณ"');
  var scope = scopeOf_(ctx, 'dashboard');
  var today = todayIso_();

  var cases = dbList_('Cases', { where: function (c) {
    if (c.fy_id !== fy.fy_id) return false;
    return scope === 'OWN' ? c.requester_user_id === ctx.email : true;
  } });
  var caseById = {};
  cases.forEach(function (c) { caseById[c.case_id] = c; });

  var counts = { total: cases.length, byStatus: {} };
  ENUMS.caseStatus.forEach(function (s) { counts.byStatus[s] = 0; });
  cases.forEach(function (c) { counts.byStatus[c.status] = (counts.byStatus[c.status] || 0) + 1; });
  Object.keys(CASE_STATUS_GROUPS_).forEach(function (g) {
    counts[g] = CASE_STATUS_GROUPS_[g].reduce(function (n, s) { return n + (counts.byStatus[s] || 0); }, 0);
  });

  var openOrders = dbList_('Orders', { where: function (o) {
    return caseById[o.case_id] && (o.status === 'OPEN' || o.status === 'PARTIAL');
  } });
  counts.waitingInspection = openOrders.length;
  var overdue = openOrders.filter(function (o) { return o.due_date && String(o.due_date) < today; });
  var soonLimit = addDaysIso_(today, 7);
  var dueSoon = openOrders.filter(function (o) { return o.due_date && String(o.due_date) >= today && String(o.due_date) <= soonLimit; });
  counts.overdue = overdue.length;
  counts.dueSoon = dueSoon.length;

  var budget = can_(ctx, 'budget', 'view') ? budgetOverview_(fy.fy_id) : null;

  var todos = [];
  if (can_(ctx, 'settings', 'edit')) {
    computeSetupTodo_(getDbSpreadsheet_()).forEach(function (t) {
      todos.push({ level: t.level === 'ต้องทำ' ? 'urgent' : 'info', text: t.text, target: 'setup' });
    });
  }
  var myQueue = approvalQueue_(ctx).total;
  if (myQueue > 0) todos.push({ level: 'urgent', text: 'มีแฟ้มงานรอคุณอนุมัติ ' + myQueue + ' รายการ', target: 'approvals' });
  var myDrafts = cases.filter(function (c) { return c.status === 'Draft' && c.requester_user_id === ctx.email; }).length;
  if (myDrafts > 0) todos.push({ level: 'info', text: 'คุณมีฉบับร่างที่ยังไม่ได้ส่ง ' + myDrafts + ' รายการ', target: 'cases' });
  if (can_(ctx, 'inspections', 'view') && counts.waitingInspection > 0) {
    todos.push({ level: 'info', text: 'มีงานรอตรวจรับ ' + counts.waitingInspection + ' รายการ', target: 'inspections' });
  }
  var pendReg = invPending_({ perms: { stock: { view: true } } }).lines.length;
  if (pendReg > 0 && can_(ctx, 'stock', 'view')) todos.push({ level: 'info', text: 'มีของที่ตรวจรับแล้วรอขึ้นทะเบียน ' + pendReg + ' รายการ', target: 'receive' });
  if (counts.overdue > 0) todos.push({ level: 'urgent', text: 'มีงานเกินกำหนดส่งมอบ ' + counts.overdue + ' รายการ', target: 'orders' });
  if (counts.dueSoon > 0) todos.push({ level: 'info', text: 'มีงานใกล้ครบกำหนดใน 7 วัน ' + counts.dueSoon + ' รายการ', target: 'orders' });

  var recent = cases.slice().sort(function (a, b) { return String(b.created_at) < String(a.created_at) ? -1 : 1; })
    .slice(0, 8).map(function (c) {
      return { case_id: c.case_id, title: c.title, case_type: c.case_type, status: c.status, current_step: c.current_step, total_amount: c.total_amount };
    });

  return {
    fiscalYear: { fy_id: fy.fy_id, be_year: fy.be_year, is_current: toBool_(fy.is_current), is_closed: toBool_(fy.is_closed) },
    scope: scope, counts: counts, budget: budget, todos: todos, recent: recent, today: today,
    inv: invDashboard_(fy)
  };
}

/**
 * Reports.gs — รายงานและสรุปผล (คำนวณจากข้อมูลในเครื่อง) + ส่งออก CSV
 * ทุกรายงานคืน { title, subtitle, columns:[{key,label,type}], rows, totals }
 * type: text | money | num | date
 */

var REPORT_TYPES_ = [
  { id: 'PROCUREMENT', label: 'ทะเบียนคุมการจัดซื้อจัดจ้าง', needFy: true },
  { id: 'BUDGET', label: 'สรุปการใช้จ่ายงบประมาณ', needFy: true },
  { id: 'PAYMENTS', label: 'สรุปการเบิกจ่าย', needFy: true },
  { id: 'STOCK', label: 'ยอดวัสดุคงเหลือ', needFy: false },
  { id: 'STOCK_MOVES', label: 'รายการรับ-จ่ายวัสดุ', needFy: true },
  { id: 'ASSETS', label: 'ทะเบียนคุมครุภัณฑ์', needFy: false },
  { id: 'ASSET_CHECK', label: 'ผลตรวจสอบพัสดุประจำปี', needFy: true }
];

function reportTypes_(ctx) {
  requireCan_(ctx, 'reports', 'view');
  return { types: REPORT_TYPES_ };
}

function reportGet_(ctx, p) {
  requireCan_(ctx, 'reports', 'view');
  var type = String(p.type || '');
  var def = REPORT_TYPES_.filter(function (t) { return t.id === type; })[0];
  if (!def) throw appError_('VALIDATION', 'ไม่รู้จักรายงานนี้');
  var fy = p.fy_id ? dbGet_('FiscalYears', p.fy_id) : currentFiscalYear_();
  if (def.needFy && !fy) throw appError_('RULE', 'ยังไม่มีปีงบประมาณ');
  var r = REPORT_BUILDERS_[type](fy);
  r.type = type;
  r.title = def.label;
  r.subtitle = def.needFy ? 'ปีงบประมาณ ' + fy.be_year : 'ข้อมูล ณ วันที่ ' + thaiDate_(todayIso_(), 'long');
  r.fy_id = fy ? fy.fy_id : '';
  return r;
}

function rpTotals_(rows, keys) {
  var t = {};
  keys.forEach(function (k) { t[k] = round2_(rows.reduce(function (n, r) { return n + (Number(r[k]) || 0); }, 0)); });
  return t;
}

var REPORT_BUILDERS_ = {
  PROCUREMENT: function (fy) {
    var methods = {}; dbList_('ProcurementMethods', { includeDeleted: true }).forEach(function (m) { methods[m.method_id] = m; });
    var vendors = {}; dbList_('Vendors', { includeDeleted: true }).forEach(function (v) { vendors[v.vendor_id] = v; });
    var rows = dbList_('Cases', { where: function (c) { return c.fy_id === fy.fy_id; } })
      .sort(function (a, b) { return a.case_id < b.case_id ? -1 : 1; }).map(function (c) {
        var o = activeOrderOf_(c.case_id);
        var paid = 0;
        recvPayments_(c.case_id).forEach(function (x) { if (x.status === 'PAID') paid += Number(x.gross_amount); });
        var m = methods[c.method_id] || {};
        return {
          case_id: c.case_id, title: c.title, type: c.case_type === 'HIRE' ? 'จ้าง' : 'ซื้อ', method: m.name_th || m.name || '',
          vendor: o && vendors[o.vendor_id] ? vendors[o.vendor_id].name : '', total: Number(c.total_amount || 0),
          order_amount: o ? Number(o.order_amount) : '', order_date: o ? o.order_date : '', paid: round2_(paid), status: CASE_STATUS_TH_[c.status] || c.status
        };
      });
    return {
      columns: [{ key: 'case_id', label: 'เลขที่แฟ้ม', type: 'text' }, { key: 'title', label: 'เรื่อง', type: 'text' }, { key: 'type', label: 'ประเภท', type: 'text' },
        { key: 'method', label: 'วิธีจัดหา', type: 'text' }, { key: 'vendor', label: 'ผู้ขาย/ผู้รับจ้าง', type: 'text' }, { key: 'total', label: 'วงเงินขอ', type: 'money' },
        { key: 'order_amount', label: 'ตามใบสั่ง', type: 'money' }, { key: 'order_date', label: 'วันที่สั่ง', type: 'date' }, { key: 'paid', label: 'จ่ายแล้ว', type: 'money' }, { key: 'status', label: 'สถานะ', type: 'text' }],
      rows: rows, totals: rpTotals_(rows, ['total', 'order_amount', 'paid'])
    };
  },
  BUDGET: function (fy) {
    var ov = budgetOverview_(fy.fy_id);
    var proj = {}; ov.projects.forEach(function (p) { proj[p.project_id] = p; });
    var src = {}; ov.sources.forEach(function (s) { src[s.source_id] = s; });
    var rows = ov.activities.map(function (a) {
      var b = a.balance;
      return { project: proj[a.project_id] ? proj[a.project_id].name_th : '', activity: a.name_th, source: src[a.source_id] ? src[a.source_id].name_th : '',
        total: Number(b.total), reserved: Number(b.reserved), spent: Number(b.spent), remaining: Number(b.remaining) };
    });
    return {
      columns: [{ key: 'project', label: 'โครงการ', type: 'text' }, { key: 'activity', label: 'กิจกรรม', type: 'text' }, { key: 'source', label: 'แหล่งงบ', type: 'text' },
        { key: 'total', label: 'งบทั้งหมด', type: 'money' }, { key: 'reserved', label: 'กันไว้', type: 'money' }, { key: 'spent', label: 'ใช้จ่ายจริง', type: 'money' }, { key: 'remaining', label: 'คงเหลือ', type: 'money' }],
      rows: rows, totals: rpTotals_(rows, ['total', 'reserved', 'spent', 'remaining'])
    };
  },
  PAYMENTS: function (fy) {
    var cases = {}; dbList_('Cases', { where: function (c) { return c.fy_id === fy.fy_id; } }).forEach(function (c) { cases[c.case_id] = c; });
    var rows = dbList_('Payments', { where: function (x) { return cases[x.case_id]; } }).sort(function (a, b) { return a.pay_id < b.pay_id ? -1 : 1; }).map(function (x) {
      return { pay_id: x.pay_id, case_id: x.case_id, title: cases[x.case_id].title, doc_no: x.doc_no || '', loan_ref: x.loan_ref || '', gross: Number(x.gross_amount), vat: Number(x.vat_amount || 0),
        wht: Number(x.wht_amount || 0), net: Number(x.net_amount), pay_date: x.pay_date || '', status: PAY_TH_[x.status] || x.status };
    });
    var live = rows.filter(function (r) { return r.status !== 'ยกเลิก'; });
    return {
      columns: [{ key: 'pay_id', label: 'รหัส', type: 'text' }, { key: 'case_id', label: 'แฟ้มงาน', type: 'text' }, { key: 'title', label: 'เรื่อง', type: 'text' }, { key: 'doc_no', label: 'เลขที่เอกสาร', type: 'text' },
        { key: 'gross', label: 'ยอดเบิก', type: 'money' }, { key: 'vat', label: 'VAT', type: 'money' }, { key: 'wht', label: 'หัก ณ ที่จ่าย', type: 'money' }, { key: 'net', label: 'สุทธิ', type: 'money' },
        { key: 'pay_date', label: 'วันที่จ่าย', type: 'date' }, { key: 'status', label: 'สถานะ', type: 'text' }],
      rows: rows, totals: rpTotals_(live, ['gross', 'vat', 'wht', 'net'])
    };
  },
  STOCK: function () {
    var rows = stockList_({ perms: { stock: { view: true } } }, {}).items.map(function (i) {
      return { code: i.code || '', name: i.name, category: i.category || '', unit: i.unit, balance: i.balance, min_stock: Number(i.min_stock || 0), location: i.location || '', state: i.low ? 'ใกล้หมด' : (toBool_(i.is_active) ? '' : 'ปิดใช้งาน') };
    });
    return {
      columns: [{ key: 'code', label: 'รหัส', type: 'text' }, { key: 'name', label: 'วัสดุ', type: 'text' }, { key: 'category', label: 'หมวดหมู่', type: 'text' }, { key: 'unit', label: 'หน่วย', type: 'text' },
        { key: 'balance', label: 'คงเหลือ', type: 'num' }, { key: 'min_stock', label: 'ขั้นต่ำ', type: 'num' }, { key: 'location', label: 'ที่เก็บ', type: 'text' }, { key: 'state', label: 'หมายเหตุ', type: 'text' }],
      rows: rows, totals: {}
    };
  },
  STOCK_MOVES: function (fy) {
    var names = {}; dbList_('StockItems', { includeDeleted: true }).forEach(function (s) { names[s.stock_id] = s; });
    var rows = dbList_('StockMoves', { where: function (m) { return String(m.move_date) >= String(fy.start_date) && String(m.move_date) <= String(fy.end_date); } })
      .sort(function (a, b) { return a.move_date < b.move_date ? -1 : a.move_date > b.move_date ? 1 : (a.move_id < b.move_id ? -1 : 1); }).map(function (m) {
        var it = names[m.stock_id] || {};
        return { date: m.move_date, type: m.move_type === 'RECEIVE' ? 'รับ' : (m.move_type === 'ISSUE' ? 'จ่าย' : 'ปรับยอด'), name: it.name || m.stock_id, unit: it.unit || '',
          qty: Number(m.qty), cost: m.unit_cost === '' || m.unit_cost === null ? '' : Number(m.unit_cost), doc_no: m.doc_no || '', who: m.issued_to || '', purpose: m.purpose || '' };
      });
    return {
      columns: [{ key: 'date', label: 'วันที่', type: 'date' }, { key: 'type', label: 'ประเภท', type: 'text' }, { key: 'name', label: 'วัสดุ', type: 'text' }, { key: 'qty', label: 'จำนวน', type: 'num' },
        { key: 'unit', label: 'หน่วย', type: 'text' }, { key: 'cost', label: 'ราคา/หน่วย', type: 'money' }, { key: 'doc_no', label: 'เลขที่เอกสาร', type: 'text' }, { key: 'who', label: 'ผู้เบิก', type: 'text' }, { key: 'purpose', label: 'วัตถุประสงค์', type: 'text' }],
      rows: rows, totals: {}
    };
  },
  ASSETS: function () {
    var rows = assetList_({ perms: { assets: { view: true } } }, {}).items.map(function (a) {
      return { code: a.asset_code, name: a.name, category: a.category || '', serial: a.serial_no || '', date: a.acquired_date || '', cost: Number(a.cost || 0), location: a.location || '', who: a.custodian || '', status: ASSET_TH_[a.status] || a.status };
    });
    var live = rows.filter(function (r) { return r.status !== 'จำหน่ายแล้ว'; });
    return {
      columns: [{ key: 'code', label: 'เลขครุภัณฑ์', type: 'text' }, { key: 'name', label: 'ชื่อ', type: 'text' }, { key: 'category', label: 'ประเภท', type: 'text' }, { key: 'serial', label: 'Serial', type: 'text' },
        { key: 'date', label: 'วันที่ได้รับ', type: 'date' }, { key: 'cost', label: 'ราคาทุน', type: 'money' }, { key: 'location', label: 'สถานที่', type: 'text' }, { key: 'who', label: 'ผู้รับผิดชอบ', type: 'text' }, { key: 'status', label: 'สถานะ', type: 'text' }],
      rows: rows, totals: rpTotals_(live, ['cost'])
    };
  },
  ASSET_CHECK: function (fy) {
    var l = assetList_({ perms: { assets: { view: true } } }, { fy_id: fy.fy_id }).items.filter(function (a) { return a.status !== 'DISPOSED'; });
    var rows = l.map(function (a) {
      return { code: a.asset_code, name: a.name, location: a.location || '', who: a.custodian || '', result: a.check ? CHECK_TH_[a.check.result] : 'ยังไม่ตรวจ', date: a.check ? a.check.check_date : '', note: a.check ? (a.check.note || '') : '' };
    });
    return {
      columns: [{ key: 'code', label: 'เลขครุภัณฑ์', type: 'text' }, { key: 'name', label: 'ชื่อ', type: 'text' }, { key: 'location', label: 'สถานที่', type: 'text' }, { key: 'who', label: 'ผู้รับผิดชอบ', type: 'text' },
        { key: 'result', label: 'ผลตรวจ', type: 'text' }, { key: 'date', label: 'วันที่ตรวจ', type: 'date' }, { key: 'note', label: 'หมายเหตุ', type: 'text' }],
      rows: rows, totals: {}
    };
  }
};

var CASE_STATUS_TH_ = { Draft: 'ร่าง', Submitted: 'ส่งแล้ว', 'Pending Approval': 'รออนุมัติ', Approved: 'อนุมัติแล้ว', Rejected: 'ไม่อนุมัติ', 'In Progress': 'ดำเนินการ', Completed: 'เสร็จสิ้น', Cancelled: 'ยกเลิก' };
var PAY_TH_ = { DRAFT: 'ร่าง', REQUESTED: 'ขอเบิก', APPROVED: 'อนุมัติ', PAID: 'จ่ายแล้ว', CANCELLED: 'ยกเลิก' };
var ASSET_TH_ = { IN_USE: 'ใช้งาน', DAMAGED: 'ชำรุด', PENDING_CHECK: 'รอตรวจสอบ', DISPOSED: 'จำหน่ายแล้ว' };
var CHECK_TH_ = { FOUND: 'พบ', MISSING: 'ไม่พบ', DAMAGED: 'ชำรุด' };

/** ป้องกัน CSV/สูตร: ข้อความที่ขึ้นต้นด้วย = + - @ จะถูกนำหน้าด้วย ' */
function csvCell_(v, type) {
  if (v === '' || v === null || v === undefined) return '';
  var s;
  if (type === 'money') s = (Number(v) || 0).toFixed(2);
  else if (type === 'num') s = String(Number(v));
  else {
    s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function reportCsv_(ctx, p) {
  var r = reportGet_(ctx, p);
  var lines = [r.columns.map(function (c) { return csvCell_(c.label, 'text'); }).join(',')];
  r.rows.forEach(function (row) { lines.push(r.columns.map(function (c) { return csvCell_(row[c.key], c.type); }).join(',')); });
  if (Object.keys(r.totals).length) {
    lines.push(r.columns.map(function (c, i) { return i === 0 ? 'รวม' : (r.totals[c.key] !== undefined ? csvCell_(r.totals[c.key], c.type) : ''); }).join(','));
  }
  return { filename: r.title.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9 ]/g, '') + ' ' + (r.subtitle || '').replace(/[^\u0E00-\u0E7Fa-zA-Z0-9 ]/g, '') + '.csv', csv: '\uFEFF' + lines.join('\r\n') + '\r\n' };
}

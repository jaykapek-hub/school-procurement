/**
 * Inventory.gs — ทะเบียนวัสดุ (รับ-จ่าย), ทะเบียนครุภัณฑ์, ตรวจสอบประจำปี, จำหน่าย
 *
 * กติกา:
 *  - ยอดวัสดุคงเหลือ = รับ + ปรับปรุง − จ่าย (ไม่นับรายการที่ยกเลิก) จ่ายเกินคงเหลือไม่ได้
 *  - ของที่ตรวจรับแล้วนำเข้าทะเบียนได้ครั้งเดียวต่อรายการ (ป้องกันนำเข้าซ้ำ) เลือกเป็นวัสดุ/ครุภัณฑ์/ไม่ต้องขึ้นทะเบียน
 *  - ครุภัณฑ์ 1 ชิ้น = 1 แถว ต้องมีเลขครุภัณฑ์ไม่ซ้ำ
 *  - จำหน่ายแล้วแก้/ตรวจ/จำหน่ายซ้ำไม่ได้ (ประวัติยังอยู่)
 */

function invDateYearBe_(iso) { return Number(String(iso).slice(0, 4)) + 543; }

function stockBalance_(stockId, exceptMoveId) {
  var n = 0;
  dbList_('StockMoves', { where: function (m) { return m.stock_id === stockId && m.move_id !== exceptMoveId; } }).forEach(function (m) {
    var q = Number(m.qty);
    if (m.move_type === 'ISSUE') n -= q; else n += q;
  });
  return Math.round(n * 1000) / 1000;
}

function stockList_(ctx, p) {
  requireCan_(ctx, 'stock', 'view');
  p = p || {};
  var q = String(p.q || '').trim().toLowerCase();
  var bal = {};
  dbList_('StockMoves').forEach(function (m) {
    var v = Number(m.qty);
    bal[m.stock_id] = (bal[m.stock_id] || 0) + (m.move_type === 'ISSUE' ? -v : v);
  });
  var items = dbList_('StockItems').map(function (it) {
    var o = dbPublic_(it);
    o.balance = Math.round((bal[it.stock_id] || 0) * 1000) / 1000;
    o.low = toBool_(it.is_active) && Number(it.min_stock || 0) > 0 && o.balance <= Number(it.min_stock);
    return o;
  }).filter(function (o) {
    if (p.only_low && !o.low) return false;
    if (!q) return true;
    return (String(o.name) + ' ' + String(o.code || '') + ' ' + String(o.category || '')).toLowerCase().indexOf(q) >= 0;
  }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'th'); });
  return { items: items, low_count: items.filter(function (x) { return x.low; }).length };
}

function stockMoves_(ctx, p) {
  requireCan_(ctx, 'stock', 'view');
  var it = dbGet_('StockItems', p.stock_id);
  if (!it) throw appError_('NOT_FOUND', 'ไม่พบวัสดุ');
  var moves = dbList_('StockMoves', { where: function (m) { return m.stock_id === it.stock_id; } })
    .sort(function (a, b) { return a.move_date < b.move_date ? 1 : a.move_date > b.move_date ? -1 : (a.move_id < b.move_id ? 1 : -1); })
    .map(dbPublic_);
  return { item: dbPublic_(it), balance: stockBalance_(it.stock_id, ''), moves: moves };
}

function stockMove_(ctx, p) {
  requireCan_(ctx, 'stock', 'add');
  var type = String(p.move_type || '');
  if (ENUMS.stockMove.indexOf(type) < 0) throw appError_('VALIDATION', 'ประเภทรายการไม่ถูกต้อง');
  var e = {};
  var docNo = textField_(p.doc_no, 'เลขที่เอกสาร', 100, e, 'doc_no');
  var to = textField_(p.issued_to, 'ผู้เบิก/หน่วยงาน', 200, e, 'issued_to');
  var purpose = textField_(p.purpose, 'วัตถุประสงค์', 300, e, 'purpose');
  var note = textField_(p.note, 'หมายเหตุ', 2000, e, 'note');
  failFields_(e);
  var qty = Number(p.qty);
  if (!isFinite(qty) || qty === 0 || Math.abs(qty) > 1e9) throw appError_('VALIDATION', 'จำนวนไม่ถูกต้อง');
  if (type !== 'ADJUST' && qty < 0) throw appError_('VALIDATION', 'จำนวนรับ/จ่ายต้องมากกว่า 0 (ถ้าต้องการลดยอดให้ใช้ "ปรับปรุงยอด")');
  var cost = isBlank_(p.unit_cost) ? '' : Number(p.unit_cost);
  if (cost !== '' && (!isFinite(cost) || cost < 0)) throw appError_('VALIDATION', 'ราคาต่อหน่วยไม่ถูกต้อง');
  var date = isBlank_(p.move_date) ? todayIso_() : isoOrThrow_(p.move_date, 'วันที่');
  return dbRun_(function () {
    var it = dbGet_('StockItems', p.stock_id);
    if (!it) throw appError_('NOT_FOUND', 'ไม่พบวัสดุ');
    if (!toBool_(it.is_active)) throw appError_('RULE', 'วัสดุนี้ปิดการใช้งานแล้ว');
    var bal = stockBalance_(it.stock_id, '');
    var after = type === 'ISSUE' ? bal - qty : bal + qty;
    if (after < -1e-9) throw appError_('RULE', (type === 'ISSUE' ? 'จ่ายเกินคงเหลือ' : 'ปรับแล้วยอดติดลบ') + ' (คงเหลือ ' + bal + ' ' + it.unit + ')');
    dbInsert_('StockMoves', {
      stock_id: it.stock_id, move_type: type, qty: qty, unit_cost: cost, move_date: date, doc_no: docNo,
      issued_to: to, purpose: purpose, note: note
    }, { yearBe: invDateYearBe_(date), note: 'รายการวัสดุ ' + type });
    return stockMoves_(ctx, { stock_id: it.stock_id });
  });
}

function stockVoid_(ctx, p) {
  requireCan_(ctx, 'stock', 'delete');
  var why = String(p.reason || '').trim();
  if (why.length < 3 || why.length > 500 || why.charAt(0) === '=') throw appError_('VALIDATION', 'ต้องระบุเหตุผลที่ยกเลิก');
  return dbRun_(function () {
    var m = dbGet_('StockMoves', p.move_id);
    if (!m) throw appError_('NOT_FOUND', 'ไม่พบรายการ');
    if (!isBlank_(m.insp_id)) throw appError_('RULE', 'รายการนี้มาจากการตรวจรับ ยกเลิกตรงนี้ไม่ได้ ให้ใช้ "ปรับปรุงยอด"');
    var bal = stockBalance_(m.stock_id, m.move_id);
    if (bal < -1e-9) throw appError_('RULE', 'ยกเลิกแล้วยอดคงเหลือจะติดลบ');
    dbSoftDelete_('StockMoves', m.move_id, { note: 'ยกเลิกรายการวัสดุ: ' + why });
    return stockMoves_(ctx, { stock_id: m.stock_id });
  });
}

// ---------- รับเข้าจากการตรวจรับ ----------

/** รายการที่ตรวจรับผ่านแล้วแต่ยังไม่ขึ้นทะเบียน */
function invPending_(ctx) {
  requireCan_(ctx, 'stock', 'view');
  var out = [];
  var cases = {};
  dbList_('Inspections').forEach(function (insp) {
    var c = cases[insp.case_id] || (cases[insp.case_id] = dbGet_('Cases', insp.case_id));
    if (!c || (c.status !== 'In Progress' && c.status !== 'Completed')) return;
    var items = caseItems_(insp.case_id);
    var byId = {}; items.forEach(function (i) { byId[i.item_id] = i; });
    var order = dbGet_('Orders', insp.order_id);
    var scale = recvScale_(items, order);
    dbList_('InspectionItems', { where: function (r) { return r.insp_id === insp.insp_id; } }).forEach(function (ii) {
      if (ii.item_result === 'FAIL' || Number(ii.qty_received) <= 0 || !isBlank_(ii.registered_as)) return;
      var it = byId[ii.item_id] || {};
      out.push({
        ii_id: ii.ii_id, insp_id: insp.insp_id, case_id: insp.case_id, case_title: c.title, doc_no: insp.doc_no || '',
        inspect_date: insp.inspect_date, description: it.description || '', unit: it.unit || '',
        qty: Number(ii.qty_received), unit_cost: round2_(Number(it.unit_price || 0) * scale)
      });
    });
  });
  out.sort(function (a, b) { return a.inspect_date < b.inspect_date ? 1 : -1; });
  return { lines: out };
}

function invRegister_(ctx, p) {
  requireCan_(ctx, 'stock', 'add');
  var lines = Array.isArray(p.lines) ? p.lines : [];
  if (!lines.length) throw appError_('VALIDATION', 'ไม่มีรายการที่จะขึ้นทะเบียน');
  return dbRun_(function () {
    var pending = {};
    invPending_(ctx).lines.forEach(function (l) { pending[l.ii_id] = l; });
    var seenCodes = {};
    var touched = {};
    var plan = lines.map(function (ln) {
      var pl = pending[ln.ii_id];
      if (!pl) throw appError_('RULE', 'รายการ ' + ln.ii_id + ' ขึ้นทะเบียนไปแล้ว หรือไม่ใช่รายการที่ตรวจรับผ่าน');
      var kind = String(ln.kind || '');
      if (['STOCK', 'ASSET', 'NONE'].indexOf(kind) < 0) throw appError_('VALIDATION', 'ต้องเลือกว่าเป็นวัสดุ ครุภัณฑ์ หรือไม่ต้องขึ้นทะเบียน');
      var e = {};
      var o = { ln: ln, pl: pl, kind: kind };
      if (kind === 'ASSET') {
        if (Math.floor(pl.qty) !== pl.qty) throw appError_('VALIDATION', 'ครุภัณฑ์ต้องเป็นจำนวนเต็ม (' + pl.description + ')');
        var codes = Array.isArray(ln.codes) ? ln.codes.map(function (x) { return String(x || '').trim(); }) : [];
        if (codes.length !== pl.qty || codes.some(function (x) { return !x; })) throw appError_('VALIDATION', 'ต้องกรอกเลขครุภัณฑ์ให้ครบ ' + pl.qty + ' ชิ้น (' + pl.description + ')');
        codes.forEach(function (cd) {
          if (cd.charAt(0) === '=' || cd.length > 100) throw appError_('VALIDATION', 'เลขครุภัณฑ์ไม่ถูกต้อง: ' + cd);
          if (seenCodes[cd]) throw appError_('VALIDATION', 'เลขครุภัณฑ์ซ้ำกันในรายการนี้: ' + cd);
          seenCodes[cd] = true;
          if (dbList_('Assets', { includeDeleted: true, where: function (a) { return a.asset_code === cd; } }).length) throw appError_('VALIDATION', 'เลขครุภัณฑ์ ' + cd + ' มีอยู่แล้ว');
        });
        o.codes = codes;
        o.name = textField_(ln.name || pl.description, 'ชื่อครุภัณฑ์', 300, e, 'name');
        o.category = textField_(ln.category, 'ประเภท', 100, e, 'category');
        o.location = textField_(ln.location, 'สถานที่ตั้ง', 200, e, 'location');
        o.custodian = textField_(ln.custodian, 'ผู้รับผิดชอบ', 200, e, 'custodian');
      } else if (kind === 'STOCK') {
        if (!isBlank_(ln.stock_id)) {
          var st = dbGet_('StockItems', ln.stock_id);
          if (!st || !toBool_(st.is_active)) throw appError_('VALIDATION', 'ไม่พบวัสดุที่เลือก หรือถูกปิดการใช้งาน');
          o.stock = st;
        } else {
          o.newName = textField_(ln.name || pl.description, 'ชื่อวัสดุ', 300, e, 'name');
          o.newUnit = textField_(ln.unit || pl.unit, 'หน่วยนับ', 50, e, 'unit');
          o.newCat = textField_(ln.category, 'หมวดหมู่', 100, e, 'category');
          if (!o.newName || !o.newUnit) throw appError_('VALIDATION', 'วัสดุใหม่ต้องมีชื่อและหน่วยนับ');
        }
      }
      failFields_(e);
      return o;
    });

    var created = { stock: 0, assets: 0, none: 0 };
    var newStockByName = {};
    plan.forEach(function (o) {
      var pl = o.pl;
      var insp = dbGet_('Inspections', pl.insp_id);
      var yearBe = invDateYearBe_(pl.inspect_date || todayIso_());
      if (o.kind === 'STOCK') {
        var st = o.stock;
        if (!st) {
          var key = o.newName + '|' + o.newUnit;
          st = newStockByName[key];
          if (!st) { st = dbInsert_('StockItems', { name: o.newName, unit: o.newUnit, category: o.newCat, min_stock: 0, is_active: true }, { note: 'สร้างวัสดุจากการตรวจรับ' }); newStockByName[key] = st; }
        }
        dbInsert_('StockMoves', {
          stock_id: st.stock_id, move_type: 'RECEIVE', qty: pl.qty, unit_cost: pl.unit_cost, move_date: pl.inspect_date || todayIso_(),
          doc_no: pl.doc_no, case_id: pl.case_id, insp_id: pl.insp_id, note: 'รับเข้าจากการตรวจรับ'
        }, { yearBe: yearBe, note: 'รับวัสดุเข้าจากตรวจรับ' });
        created.stock++;
      } else if (o.kind === 'ASSET') {
        o.codes.forEach(function (cd) {
          dbInsert_('Assets', {
            asset_code: cd, name: o.name, category: o.category, acquired_date: pl.inspect_date || '', cost: pl.unit_cost,
            location: o.location, custodian: o.custodian, status: 'IN_USE', case_id: pl.case_id, insp_id: pl.insp_id
          }, { note: 'ขึ้นทะเบียนครุภัณฑ์จากตรวจรับ' });
          created.assets++;
        });
      } else created.none++;
      dbUpdate_('InspectionItems', pl.ii_id, { registered_as: o.kind }, { note: 'ขึ้นทะเบียนแล้ว ' + o.kind });
      if (o.kind !== 'NONE') touched[pl.case_id] = true;
    });
    Object.keys(touched).forEach(function (cid) { moveStepForward_(caseRow_(cid), 'S13'); });
    return { created: created, pending: invPending_(ctx).lines.length };
  });
}

// ---------- ครุภัณฑ์ ----------

function assetList_(ctx, p) {
  requireCan_(ctx, 'assets', 'view');
  p = p || {};
  var q = String(p.q || '').trim().toLowerCase();
  var fyId = p.fy_id || (currentFiscalYear_() || {}).fy_id || '';
  var lastChk = {};
  dbList_('AssetChecks', { where: function (c) { return !fyId || c.fy_id === fyId; } }).forEach(function (c) {
    var cur = lastChk[c.asset_id];
    if (!cur || c.check_date > cur.check_date || (c.check_date === cur.check_date && c.check_id > cur.check_id)) lastChk[c.asset_id] = c;
  });
  var all = dbList_('Assets').map(function (a) {
    var o = dbPublic_(a);
    var c = lastChk[a.asset_id];
    o.check = c ? { result: c.result, check_date: c.check_date, note: c.note } : null;
    return o;
  });
  var counts = { total: all.length, IN_USE: 0, DAMAGED: 0, PENDING_CHECK: 0, DISPOSED: 0, checked: 0, unchecked: 0 };
  all.forEach(function (o) {
    counts[o.status] = (counts[o.status] || 0) + 1;
    if (o.status !== 'DISPOSED') { if (o.check) counts.checked++; else counts.unchecked++; }
  });
  var items = all.filter(function (o) {
    if (p.status && o.status !== p.status) return false;
    if (p.unchecked && (o.check || o.status === 'DISPOSED')) return false;
    if (!q) return true;
    return (o.asset_code + ' ' + o.name + ' ' + (o.location || '') + ' ' + (o.custodian || '') + ' ' + (o.serial_no || '')).toLowerCase().indexOf(q) >= 0;
  }).sort(function (a, b) { return String(a.asset_code).localeCompare(String(b.asset_code), 'th', { numeric: true }); });
  return { fy_id: fyId, items: items, counts: counts };
}

function assetCheck_(ctx, p) {
  requireCan_(ctx, 'assets', 'edit');
  if (ENUMS.checkResult.indexOf(p.result) < 0) throw appError_('VALIDATION', 'ผลการตรวจไม่ถูกต้อง');
  var e = {};
  var note = textField_(p.note, 'หมายเหตุ', 1000, e, 'note');
  failFields_(e);
  var date = isBlank_(p.check_date) ? todayIso_() : isoOrThrow_(p.check_date, 'วันที่ตรวจ');
  return dbRun_(function () {
    var a = dbGet_('Assets', p.asset_id);
    if (!a) throw appError_('NOT_FOUND', 'ไม่พบครุภัณฑ์');
    if (a.status === 'DISPOSED') throw appError_('RULE', 'ครุภัณฑ์นี้จำหน่ายแล้ว');
    var fy = p.fy_id ? dbGet_('FiscalYears', p.fy_id) : currentFiscalYear_();
    if (!fy) throw appError_('RULE', 'ยังไม่มีปีงบประมาณ');
    dbInsert_('AssetChecks', { asset_id: a.asset_id, fy_id: fy.fy_id, check_date: date, result: p.result, note: note }, { yearBe: fy.be_year, note: 'ตรวจสอบประจำปี' });
    var st = p.result === 'DAMAGED' ? 'DAMAGED' : (p.result === 'MISSING' ? 'PENDING_CHECK' : (a.status === 'PENDING_CHECK' ? 'IN_USE' : a.status));
    if (st !== a.status) dbUpdate_('Assets', a.asset_id, { status: st }, { note: 'สถานะตามผลตรวจ ' + p.result });
    return assetList_(ctx, { fy_id: fy.fy_id });
  });
}

function assetDispose_(ctx, p) {
  requireCan_(ctx, 'assets', 'edit');
  var e = {};
  var method = textField_(p.method, 'วิธีจำหน่าย', 200, e, 'method');
  var note = textField_(p.note, 'เหตุผล', 2000, e, 'note');
  failFields_(e);
  if (!method) throw appError_('VALIDATION', 'ต้องระบุวิธีจำหน่าย (เช่น ขาย แลกเปลี่ยน โอน ทำลาย)');
  var date = isBlank_(p.disposed_date) ? todayIso_() : isoOrThrow_(p.disposed_date, 'วันที่จำหน่าย');
  return dbRun_(function () {
    var a = dbGet_('Assets', p.asset_id);
    if (!a) throw appError_('NOT_FOUND', 'ไม่พบครุภัณฑ์');
    if (a.status === 'DISPOSED') throw appError_('RULE', 'ครุภัณฑ์นี้จำหน่ายแล้ว');
    dbUpdate_('Assets', a.asset_id, { status: 'DISPOSED', disposed_date: date, disposal_method: method, disposal_note: note }, { note: 'จำหน่ายครุภัณฑ์' });
    return assetList_(ctx, {});
  });
}

/** สรุปสำหรับ Dashboard */
function invSummary_() {
  var low = 0, items = 0;
  var bal = {};
  dbList_('StockMoves').forEach(function (m) { bal[m.stock_id] = (bal[m.stock_id] || 0) + (m.move_type === 'ISSUE' ? -Number(m.qty) : Number(m.qty)); });
  dbList_('StockItems').forEach(function (it) {
    if (!toBool_(it.is_active)) return;
    items++;
    if (Number(it.min_stock || 0) > 0 && (bal[it.stock_id] || 0) <= Number(it.min_stock)) low++;
  });
  var a = { total: 0, damaged: 0, pending: 0 };
  dbList_('Assets').forEach(function (x) {
    if (x.status === 'DISPOSED') return;
    a.total++;
    if (x.status === 'DAMAGED') a.damaged++;
    if (x.status === 'PENDING_CHECK') a.pending++;
  });
  return { stock_items: items, low_stock: low, assets: a };
}

/** ข้อมูลกราฟและตารางสำหรับ Dashboard (คำนวณจากข้อมูลในเครื่องเท่านั้น) */
function invDashboard_(fy) {
  var sum = invSummary_();
  var start = String(fy.start_date), end = String(fy.end_date);
  // 12 เดือนของปีงบประมาณ เริ่มจากเดือนวันเริ่ม
  var months = [];
  var y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7));
  for (var i = 0; i < 12; i++) {
    months.push({ key: y + '-' + (m < 10 ? '0' : '') + m, month: m, year_be: y + 543, receive: 0, issue: 0 });
    m++; if (m > 12) { m = 1; y++; }
  }
  var idx = {}; months.forEach(function (x) { idx[x.key] = x; });
  var moves = dbList_('StockMoves');
  moves.forEach(function (mv) {
    var b = idx[String(mv.move_date).slice(0, 7)];
    if (!b) return;
    if (mv.move_type === 'RECEIVE') b.receive++;
    else if (mv.move_type === 'ISSUE') b.issue++;
  });
  var today = todayIso_();
  var thisKey = today.slice(0, 7);
  var py = Number(thisKey.slice(0, 4)), pm = Number(thisKey.slice(5, 7)) - 1;
  if (pm < 1) { pm = 12; py--; }
  var prevKey = py + '-' + (pm < 10 ? '0' : '') + pm;
  var cnt = function (key, type) { return moves.filter(function (mv) { return mv.move_type === type && String(mv.move_date).slice(0, 7) === key; }).length; };
  var thisMonth = { receive: cnt(thisKey, 'RECEIVE'), issue: cnt(thisKey, 'ISSUE') };
  var prevMonth = { receive: cnt(prevKey, 'RECEIVE'), issue: cnt(prevKey, 'ISSUE') };
  var hasPrev = moves.some(function (mv) { return String(mv.move_date).slice(0, 7) === prevKey; });

  var catCount = {}, catValue = {};
  dbList_('StockItems').forEach(function (it) {
    if (!toBool_(it.is_active)) return;
    var k = it.category || 'ไม่ระบุหมวด';
    catCount[k] = (catCount[k] || 0) + 1;
  });
  dbList_('Assets').forEach(function (a) {
    if (a.status === 'DISPOSED') return;
    var k = a.category || 'ไม่ระบุหมวด';
    catCount[k] = (catCount[k] || 0) + 1;
    catValue[k] = round2_((catValue[k] || 0) + Number(a.cost || 0));
  });
  var toList = function (o) { return Object.keys(o).map(function (k) { return { label: k, value: o[k] }; }).sort(function (a, b) { return b.value - a.value; }); };

  var names = {};
  dbList_('StockItems', { includeDeleted: true }).forEach(function (s) { names[s.stock_id] = s; });
  var recent = [];
  moves.forEach(function (mv) {
    var it = names[mv.stock_id] || {};
    recent.push({
      when: mv.move_date, created: mv.created_at || '', doc_no: mv.doc_no || mv.move_id, name: it.name || mv.stock_id, category: it.category || '',
      kind: mv.move_type, qty: Number(mv.qty), unit: it.unit || '', amount: mv.unit_cost === '' || mv.unit_cost === null ? null : round2_(Number(mv.unit_cost) * Number(mv.qty)),
      status: mv.move_type === 'RECEIVE' ? 'รับเข้า' : (mv.move_type === 'ISSUE' ? 'เบิกจ่าย' : 'ปรับปรุงยอด'), case_id: mv.case_id || ''
    });
  });
  dbList_('Assets').forEach(function (a) {
    recent.push({
      when: a.acquired_date || String(a.created_at || '').slice(0, 10), created: a.created_at || '', doc_no: a.asset_code, name: a.name, category: a.category || '',
      kind: 'ASSET', qty: 1, unit: 'ชิ้น', amount: Number(a.cost || 0), status: a.status === 'DISPOSED' ? 'จำหน่ายแล้ว' : (a.status === 'DAMAGED' ? 'ชำรุด' : (a.status === 'PENDING_CHECK' ? 'รอตรวจสอบ' : 'ขึ้นทะเบียน')), case_id: a.case_id || ''
    });
  });
  recent.sort(function (a, b) { return a.when < b.when ? 1 : a.when > b.when ? -1 : (a.created < b.created ? 1 : -1); });
  return {
    summary: sum, months: months, this_month: thisMonth, prev_month: hasPrev ? prevMonth : null,
    by_count: toList(catCount), by_value: toList(catValue), recent: recent.slice(0, 8),
    pending_register: invPending_({ perms: { stock: { view: true } } }).lines.length
  };
}

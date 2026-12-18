/**
 * Sequence.gs  (server/Sequence.gs)
 * ออกเลขที่เอกสาร (DocSequences) และรหัสระเบียน (CASE-2570-0001 ฯลฯ)
 * Phase 2: ฐานข้อมูล   อ้างอิง: Phase1-System-Design.md หัวข้อ 5
 *
 * กติกา
 *  - เลขที่เอกสารรีเซ็ตทุกปี (ปีงบประมาณหรือปีปฏิทิน ตามที่ชุดเลขกำหนด) เริ่มที่ start_number
 *  - ออกเลขย้อนปีที่ผ่านมาอัตโนมัติไม่ได้ (ป้องกันเลขชนกัน) — ต้องกรอกเลขเองใน Phase 5 พร้อมตรวจซ้ำ
 *  - ใช้ Script Lock ทุกครั้งที่ออกเลข เพื่อไม่ให้สองคนได้เลขเดียวกัน
 */

/** จัดรูปแบบเลขที่ตามชุดเลข เช่น {seq}/{year} → 16/2569, {prefix} {seq}/{year} → บจ. 33/69 */
function formatDocNumber_(seq, number, yearBe) {
  var y = String(yearBe);
  if (Number(seq.year_digits) === 2) y = y.slice(-2);
  var n = padLeft_(number, Number(seq.pad_width) || 0);
  var fmt = isBlank_(seq.format) ? '{seq}/{year}' : String(seq.format);
  return fmt
    .replace(/\{prefix\}/g, isBlank_(seq.prefix) ? '' : String(seq.prefix))
    .replace(/\{seq\}/g, n)
    .replace(/\{year\}/g, y);
}

/** ปี (พ.ศ.) ที่ใช้กำหนดเลขของเอกสารลงวันที่ที่ระบุ ตามชนิดปีของชุดเลข */
function resolveSeqYear_(seq, dateIso) {
  return seq.year_type === 'CALENDAR' ? calendarYearBe_(dateIso) : fiscalYearBe_(dateIso);
}

/**
 * วางแผนเลขถัดไป (ฟังก์ชันล้วน ไม่เขียนข้อมูล)
 * @return {{ok:boolean, year:number, number?:number, reason?:string}}
 */
function planNextNumber_(seq, dateIso) {
  var year = resolveSeqYear_(seq, dateIso);
  var start = isBlank_(seq.start_number) ? 1 : Number(seq.start_number);
  var last = isBlank_(seq.last_number) ? 0 : Number(seq.last_number);
  var cur = isBlank_(seq.current_year) ? null : Number(seq.current_year);

  if (seq.reset_policy === 'YEARLY') {
    if (cur === null || year > cur) return { ok: true, year: year, number: start, newYear: true };
    if (year < cur) return { ok: false, year: year, reason: 'PAST_YEAR' };
  }
  return { ok: true, year: year, number: Math.max(last + 1, start) };
}

/**
 * ออกเลขที่เอกสารถัดไปของชุดเลข (เรียกจากโค้ดฝั่งเซิร์ฟเวอร์เท่านั้น)
 * @param {string} seqId รหัสชุดเลข
 * @param {string} dateIso วันที่ของเอกสาร yyyy-MM-dd
 * @return {{doc_no:string, number:number, year:number, seq_id:string}}
 */
function issueDocNumber_(seqId, dateIso, ssOverride) {
  var ss = ssOverride || getDbSpreadsheet_();
  var sheet = ss.getSheetByName('DocSequences');
  if (!sheet) throw new Error('ไม่พบชีต DocSequences — รัน setupDatabase() ก่อน');

  var result, oldState, newState;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var found = findRowBy_(sheet, 'seq_id', seqId);
    if (!found) throw new Error('ไม่พบชุดเลขที่เอกสาร: ' + seqId);
    var seq = found.row;
    if (!toBool_(seq.is_active)) throw new Error('ชุดเลขที่เอกสารถูกปิดใช้งาน: ' + seqId);

    var plan = planNextNumber_(seq, dateIso);
    if (!plan.ok) {
      throw new Error('ออกเลขย้อนปีไม่ได้ (' + seqId + ' ปี ' + plan.year + ' เก่ากว่าปีล่าสุดของชุดเลข) — ต้องกรอกเลขที่เอง');
    }
    var curYear = isBlank_(seq.current_year) ? plan.year : Math.max(Number(seq.current_year), plan.year);
    if (seq.reset_policy === 'YEARLY') curYear = plan.year;

    oldState = { last_number: seq.last_number, current_year: seq.current_year };
    newState = { last_number: plan.number, current_year: curYear };
    updateRowFields_(sheet, found.headers, seq._row, {
      last_number: plan.number, current_year: curYear,
      updated_at: nowIso_(), updated_by: currentUserEmail_()
    });
    result = {
      doc_no: formatDocNumber_(seq, plan.number, plan.year),
      number: plan.number, year: plan.year, seq_id: seqId
    };
  } finally {
    lock.releaseLock();
  }
  // บันทึก Audit หลังปล่อย Lock (ตัวบันทึกขอ Lock เองเพื่อออกรหัส)
  appendAudit_(ss, 'NUMBER_ISSUED', 'DocSequences', seqId, oldState, newState, 'ออกเลขที่ ' + result.doc_no);
  return result;
}

/**
 * ออกรหัสระเบียนถัดไปของตาราง เช่น CASE-2570-0001 (ตามค่า idPrefix/idPerYear/idWidth ใน Schema)
 * @param {string} tableName
 * @param {number|null} yearBe ปี พ.ศ. (ใช้เมื่อตารางกำหนด idPerYear)
 */
function nextRecordId_(tableName, yearBe, ssOverride) {
  var ss = ssOverride || getDbSpreadsheet_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return nextRecordIdNoLock_(ss, tableName, yearBe);
  } finally {
    lock.releaseLock();
  }
}

/** ใช้เมื่อถือ Lock อยู่แล้วเท่านั้น */
function nextRecordIdNoLock_(ss, tableName, yearBe) {
  var def = getTableDef_(tableName);
  if (!def) throw new Error('ไม่รู้จักตาราง: ' + tableName);
  if (!def.idPrefix) throw new Error('ตาราง ' + tableName + ' ไม่ได้กำหนดรูปแบบรหัสอัตโนมัติ');
  if (def.idPerYear && isBlank_(yearBe)) throw new Error('ตาราง ' + tableName + ' ต้องระบุปี พ.ศ. เพื่อออกรหัส');

  var key = 'idc:' + tableName + ':' + (def.idPerYear ? yearBe : 'all');
  var current = Number(metaGet_(ss, key) || 0);
  var next = current + 1;
  metaSet_(ss, key, next);
  var width = def.idWidth || 4;
  return def.idPerYear
    ? def.idPrefix + '-' + yearBe + '-' + padLeft_(next, width)
    : def.idPrefix + '-' + padLeft_(next, width);
}

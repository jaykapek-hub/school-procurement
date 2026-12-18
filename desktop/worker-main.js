/**
 * desktop/worker-main.js — ท้ายสุดของชุดโค้ดที่รันใน Web Worker (แยกจากหน้าจอ ไม่ทำให้หน้าจอค้าง)
 * รับคำสั่งจากหน้าจอ: init / call / export / import / reset / flush  แล้วตอบกลับด้วย postMessage
 * ข้อมูลเปลี่ยนเมื่อไร จะส่ง {type:'save', json} ให้หน้าจอเขียนลงไฟล์/ที่เก็บ (หน่วงสั้น ๆ รวมการเขียนถี่ ๆ)
 */
var __saveTimer = null;
var __SAVE_DELAY_MS = 500;

var __APP_VERSION = '4.5-stage2';

/** ห่อข้อมูลเป็นซองรูปแบบ v2 (dataset_id, schema, sync, จำนวนรายการ). withHash=true คำนวณ checksum ในนี้ (ใช้ตอนส่งออก/สำรอง) ส่วนการบันทึกประจำ ให้ผู้เขียนไฟล์ประทับเอง */
function __envelope(withHash, backupId) {
  var info = syncInfo_();
  return Envelope.build(__shim.exportState(), {
    app_version: __APP_VERSION, schema_version: SCHEMA_VERSION, dataset_id: info.dataset_id,
    sync: { backup_id: backupId || '', parent_backup_id: info.base_backup_id, base_backup_id: info.base_backup_id, changes_since_base: info.changes_since_base, is_pristine: info.is_pristine, device_id: info.device_id }
  }, withHash ? sha256Hex_ : null);
}

function __fail(code, msg) { var e = new Error(msg); e.code = code; throw e; }

/**
 * ลงมือกู้คืน/รวมข้อมูลจากไฟล์ (หลังผู้ใช้เห็นตัวอย่างและยืนยันแล้ว)
 *  - ต้องมีสำเนาข้อมูลปัจจุบันถูกเก็บถาวรแล้ว (snapshotDone) ไม่งั้นปฏิเสธ
 *  - ทำงานแบบ "ทั้งหมดหรือไม่เลย": ถ้าขั้นใดผิดพลาด หรือตรวจหลังเขียนไม่ผ่าน → ย้อนข้อมูลกลับเป็นเดิมทุกไบต์
 */
function __syncApply(m) {
  if (!m.snapshotDone) __fail('NEED_SNAPSHOT', 'ยังไม่ได้เก็บสำเนาข้อมูลปัจจุบัน จึงไม่ดำเนินการ');
  var st = JSON.parse(m.json);
  var chk = __checkIncoming(st);                       // ไฟล์เสีย/รุ่นใหม่กว่า/checksum ไม่ตรง → ปฏิเสธก่อนแตะข้อมูลเดิม
  var analysis = syncAnalyze_(st);
  var opts = m.opts || {};
  syncGate_(analysis, m.action, opts);
  var before = JSON.stringify(__shim.exportState());
  var opId = newUuid_();
  var result = null;
  try {
    if (m.action === 'replace') {
      __shim.importState(st);
      dbInvalidate_();
      if (chk.legacy) __adoptLegacy(st);
      __shim.batch(function () { localBoot_(); syncAfterReplace_(st.sync && st.sync.backup_id); syncRefreshCaches_(); });
      var problems = syncVerify_();
      if (problems.length) __fail('VERIFY_FAILED', 'ตรวจหลังกู้คืนไม่ผ่าน: ' + problems.slice(0, 3).join(' | '));
      result = { action: 'replace', kase: analysis.kase };
    } else {
      __shim.batch(function () { result = syncApplyMerge_(st, { decisions: opts.decisions, ackWarnings: !!opts.ackWarnings, operation_id: opId }); });
      result.action = 'merge';
    }
  } catch (err) {
    __shim.importState(JSON.parse(before));            // ย้อนกลับทั้งชุด
    syncRefreshCaches_();
    try {
      __shim.batch(function () {
        SYNC_COUNT_SUPPRESS_ = true;
        try { syncLog_('ROLLBACK', 'FAILED', { action: m.action, kase: analysis.kase, message: (err && err.message) || String(err) }, opId); } finally { SYNC_COUNT_SUPPRESS_ = false; }
      });
    } catch (e2) { /* บันทึกประวัติไม่ได้ ก็ไม่กระทบข้อมูลที่ย้อนกลับแล้ว */ }
    __emitSave();
    throw err;
  }
  if (m.action === 'replace') {
    __shim.batch(function () {
      SYNC_COUNT_SUPPRESS_ = true;
      try { syncLog_('RESTORE', 'OK', { kase: analysis.kase, from_dataset: analysis.incoming.dataset_id, from_device: analysis.incoming.device_id }, opId); } finally { SYNC_COUNT_SUPPRESS_ = false; }
    });
  }
  __emitSave();
  return { ok: true, result: result, kase: analysis.kase };
}
function __emitSave() {
  __saveTimer = null;
  try { self.postMessage({ type: 'save', json: JSON.stringify(__envelope(false)) }); }
  catch (e) { self.postMessage({ type: 'error', message: 'เตรียมข้อมูลเพื่อบันทึกไม่สำเร็จ: ' + (e && e.message) }); }
}
/**
 * ไฟล์รุ่นเก่า (ก่อนมี dataset_id): ตั้ง dataset_id แบบแน่นอนจากเนื้อหาไฟล์ เพื่อให้เปิดไฟล์เดียวกันบนสองเครื่องได้ "สายเลือดเดียวกัน"
 * (ไม่งั้นแต่ละเครื่องสุ่มคนละชุด แล้วรวมข้อมูลภายหลังไม่ได้) และถือว่ามีข้อมูลจริงแล้ว (ไม่ใช่ pristine) เพื่อไม่ให้ถูกกู้คืนทับเงียบ ๆ
 */
function __adoptLegacy(st) {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('DATASET_ID')) p.setProperty('DATASET_ID', uuidFromHex_(sha256Hex_(JSON.stringify(st.sheets))));
  if (!parseInt(p.getProperty('EDIT_COUNTER') || '0', 10)) p.setProperty('EDIT_COUNTER', '1');
}
/** ตรวจไฟล์ก่อนนำเข้า: โยนข้อผิดพลาดภาษาไทยถ้าไม่ผ่าน (ยังไม่แตะข้อมูลปัจจุบัน). คืน {legacy, needsMigration} */
function __checkIncoming(st) {
  var v = Envelope.verify(st, { sha256hex: sha256Hex_, maxSchema: SCHEMA_VERSION });
  if (!v.ok) { var err = new Error(v.message); err.code = v.code; throw err; }
  var needs = !!v.legacy || Number(st.schema_version) < SCHEMA_VERSION;
  return { legacy: !!v.legacy, needsMigration: needs };
}
function __scheduleSave() {
  self.postMessage({ type: 'dirty' });
  if (__saveTimer) return;
  __saveTimer = setTimeout(__emitSave, __SAVE_DELAY_MS);
}
function __flushNow() { if (__saveTimer) { clearTimeout(__saveTimer); __emitSave(); } }

function __freshState() {
  return { format: 'school-procurement-local', version: 1, props: {}, sheets: [{ name: 'ชีต1', maxRows: 1000, maxCols: 26, data: [] }] };
}

self.onmessage = function (e) {
  var m = e.data || {};
  var reply = function (extra) { self.postMessage(Object.assign({ type: 'reply', id: m.id }, extra)); };
  try {
    if (m.type === 'init') {
      if (m.deviceId) DEVICE_ID_ = String(m.deviceId);
      if (m.json) {
        var st0 = JSON.parse(m.json);
        var chk0 = __checkIncoming(st0);
        // ไฟล์รุ่นเก่า: เก็บสำเนาต้นฉบับก่อนอัปเกรดโครงสร้าง (ถาวร ไม่ถูกลบเอง)
        if (chk0.needsMigration) self.postMessage({ type: 'snapshot', tag: 'before-migration', json: m.json });
        __shim.importState(st0);
        if (chk0.legacy) __adoptLegacy(st0);
      }
      __shim.batch(function () { localBoot_(); });
      reply({ ok: true, schema: SCHEMA_VERSION });
      if (!m.json) __flushNow(), __emitSave();   // เครื่องใหม่: เขียนไฟล์แรกทันที
    } else if (m.type === 'call') {
      reply({ res: localCall_(m.action, m.payload) });
    } else if (m.type === 'export') {
      var bid = newUuid_();
      reply({ json: JSON.stringify(__envelope(true, bid)), backup_id: bid });
    } else if (m.type === 'syncInfo') {
      reply({ info: syncInfo_() });
    } else if (m.type === 'sync.analyze') {
      var s1 = JSON.parse(m.json);
      var c1 = __checkIncoming(s1);
      var a1 = syncAnalyze_(s1);
      a1.legacy = c1.legacy; a1.needs_migration = c1.needsMigration;
      reply({ analysis: a1 });
    } else if (m.type === 'sync.prepare') {
      reply({ json: JSON.stringify(__envelope(true)) });     // ข้อมูลปัจจุบัน (มี checksum) สำหรับเก็บสำเนาถาวรก่อนกู้คืน/รวม
    } else if (m.type === 'sync.apply') {
      reply(__syncApply(m));
    } else if (m.type === 'sync.markBackup') {
      var ms;
      __shim.batch(function () { SYNC_COUNT_SUPPRESS_ = true; try { ms = syncMarkBackup_(m.provider, !!m.ok, m.backupId, m.message); } finally { SYNC_COUNT_SUPPRESS_ = false; } });
      __emitSave();
      reply({ status: ms });
    } else if (m.type === 'import') {
      if (m.force !== true) __fail('NEED_PLAN', 'การนำเข้าต้องผ่านการตรวจเปรียบเทียบและยืนยันก่อน (sync.analyze → sync.apply)');
      var st = JSON.parse(m.json);
      var chk = __checkIncoming(st);                 // ไฟล์เสีย/รุ่นใหม่กว่า/checksum ไม่ตรง → ปฏิเสธก่อนแตะข้อมูลเดิม
      if (chk.needsMigration) self.postMessage({ type: 'snapshot', tag: 'before-migration', json: m.json });
      __shim.importState(st);                       // ตรวจรูปแบบก่อน ถ้าผิดจะโยนข้อผิดพลาดและไม่ทับของเดิม
      if (chk.legacy) __adoptLegacy(st);
      __shim.batch(function () { localBoot_(); });  // อัปเกรดโครงสร้างถ้าไฟล์มาจากเวอร์ชันเก่า
      __emitSave();
      reply({ ok: true });
    } else if (m.type === 'reset') {
      self.postMessage({ type: 'snapshot', tag: 'before-reset', json: JSON.stringify(__envelope(false)) });   // เก็บข้อมูลเดิมไว้ก่อนล้างทุกครั้ง
      __shim.importState(__freshState());
      __shim.batch(function () { localBoot_(); });
      __emitSave();
      reply({ ok: true });
    } else if (m.type === 'sampleLoad') {
      // เก็บสำเนาข้อมูลก่อนโหลดตัวอย่างไว้ เพื่อให้ "ล้างข้อมูลตัวอย่าง" กลับสู่สภาพเดิมได้ทุกอย่าง
      var before = JSON.stringify(__shim.exportState());   // (ภายในเท่านั้น ไม่ใช่ไฟล์สำรอง)
      var r1 = localCall_('sample.load', {});
      if (!r1.ok) { __shim.importState(JSON.parse(before)); reply({ error: r1.message || 'โหลดข้อมูลตัวอย่างไม่สำเร็จ' }); return; }
      PropertiesService.getScriptProperties().setProperty('SAMPLE_BEFORE', before);
      __emitSave();
      reply({ ok: true });
    } else if (m.type === 'sampleClear') {
      var snap = PropertiesService.getScriptProperties().getProperty('SAMPLE_BEFORE');
      if (!snap) { reply({ error: 'ไม่มีข้อมูลตัวอย่างให้ล้าง' }); return; }
      __shim.importState(JSON.parse(snap));
      __shim.batch(function () { localBoot_(); });
      PropertiesService.getScriptProperties().deleteProperty('SAMPLE_LOADED');
      PropertiesService.getScriptProperties().deleteProperty('SAMPLE_BEFORE');
      __emitSave();
      reply({ ok: true });
    } else if (m.type === 'flush') {
      __flushNow();
      reply({ ok: true });
    } else {
      reply({ error: 'unknown command ' + m.type });
    }
  } catch (err) {
    reply({ error: (err && err.message) || String(err), code: err && err.code });
  }
};

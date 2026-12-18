/**
 * desktop/envelope.js — "ซองข้อมูล" (envelope) ของไฟล์ข้อมูล/ไฟล์สำรอง รูปแบบ v2
 * ใช้ร่วมกัน 3 ที่: Web Worker (สร้างซอง), Electron main (ตรวจ/ประทับ checksum ด้วย Node crypto), ชุดทดสอบ
 *
 * ซอง = ข้อมูลเดิม (format, props, sheets) + dataset_id + schema_version + sync + integrity
 * checksum = SHA-256 ของข้อความ JSON.stringify(sheets) (ตรวจซ้ำได้ทุกที่ ไม่ขึ้นกับลำดับ/ช่องว่างของไฟล์ทั้งก้อน)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Envelope = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var FORMAT = 'school-procurement-local';
  var VERSION = 2;

  function recordCounts(sheets) {
    var o = {};
    (sheets || []).forEach(function (s) { o[s.name] = (s.data && s.data.length > 1) ? s.data.length - 1 : 0; });
    return o;
  }

  /** @param sha256hex ฟังก์ชัน (text)=>hex */
  function hashSheets(sheets, sha256hex) { return sha256hex(JSON.stringify(sheets)); }

  /** ห่อ state (จาก shim.exportState) เป็นซองเวอร์ชัน 2; sha256hex เว้นได้ (ให้ผู้เขียนไฟล์ประทับเอง) */
  function build(state, info, sha256hex) {
    var out = Object.assign({}, state);
    out.format = FORMAT; out.version = VERSION;
    out.app_version = info.app_version || '';
    out.schema_version = info.schema_version;
    out.dataset_id = info.dataset_id || '';
    out.sync = info.sync || {};
    out.integrity = { algo: 'sha256', hash: sha256hex ? hashSheets(state.sheets, sha256hex) : null, records: recordCounts(state.sheets) };
    return out;
  }

  /**
   * ตรวจซอง
   * @param opts { sha256hex, maxSchema, requireHash }
   * @return {ok:true, version} | {ok:false, code, message}
   */
  function verify(state, opts) {
    opts = opts || {};
    var bad = function (code, message) { return { ok: false, code: code, message: message }; };
    if (!state || state.format !== FORMAT || !Array.isArray(state.sheets)) return bad('NOT_OURS', 'ไฟล์ข้อมูลไม่ถูกต้อง (ไม่ใช่ไฟล์ของโปรแกรมนี้)');
    var v = Number(state.version || 1);
    if (v > VERSION) return bad('FORMAT_NEWER', 'ไฟล์นี้สร้างจากโปรแกรมรุ่นใหม่กว่า (รูปแบบไฟล์ v' + v + ') กรุณาอัปเดตโปรแกรมก่อนเปิดไฟล์นี้');
    if (v < 2) return { ok: true, version: 1, legacy: true };
    var sv = Number(state.schema_version);
    if (!isFinite(sv) || sv < 1) return bad('BAD_SCHEMA', 'ไฟล์ไม่ระบุเวอร์ชันโครงสร้างข้อมูล');
    if (opts.maxSchema && sv > opts.maxSchema) return bad('SCHEMA_NEWER', 'ไฟล์นี้ใช้โครงสร้างข้อมูลรุ่นใหม่กว่า (' + sv + ') ที่โปรแกรมนี้รองรับ (' + opts.maxSchema + ') กรุณาอัปเดตโปรแกรมก่อน ระบบไม่เปิดไฟล์นี้เพื่อไม่ให้ข้อมูลเสียหาย');
    var ig = state.integrity;
    if (!ig || ig.algo !== 'sha256') return bad('NO_INTEGRITY', 'ไฟล์ไม่มีข้อมูลตรวจความสมบูรณ์');
    var counts = recordCounts(state.sheets), want = ig.records || {};
    var names = Object.keys(want);
    for (var i = 0; i < names.length; i++) {
      if (counts[names[i]] !== want[names[i]]) return bad('COUNT_MISMATCH', 'จำนวนรายการในไฟล์ไม่ตรงกับที่บันทึกไว้ (' + names[i] + ': ไฟล์มี ' + (counts[names[i]] === undefined ? 'ไม่พบชีต' : counts[names[i]]) + ' รายการ ควรมี ' + want[names[i]] + ') ไฟล์อาจไม่สมบูรณ์');
    }
    if (ig.hash) {
      if (!opts.sha256hex) return bad('NO_HASHER', 'ไม่มีตัวคำนวณ checksum');
      if (hashSheets(state.sheets, opts.sha256hex) !== ig.hash) return bad('HASH_MISMATCH', 'checksum ของไฟล์ไม่ตรง ไฟล์อาจเสียหายหรือถูกแก้ไข จึงไม่เปิดไฟล์นี้');
    } else if (opts.requireHash) {
      return bad('NO_HASH', 'ไฟล์ไม่มี checksum จึงตรวจความสมบูรณ์ไม่ได้');
    }
    return { ok: true, version: 2, hashed: !!ig.hash };
  }

  return { FORMAT: FORMAT, VERSION: VERSION, build: build, verify: verify, hashSheets: hashSheets, recordCounts: recordCounts };
}));

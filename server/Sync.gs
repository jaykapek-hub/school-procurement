/**
 * Sync.gs  (server/Sync.gs)
 * เปรียบเทียบ / รวมข้อมูล / จัดการข้อขัดแย้ง / สถานะการสำรอง  (Phase 1.1 ขั้น 2)
 *
 * หลักความปลอดภัย (ตามข้อกำหนดโปรเจกต์ ข้อ 4.2–4.4, 5.2, 5.4):
 *  - ตัดสินว่า "ใครใหม่กว่า" ด้วยสายฉบับแก้ไข (RevisionIndex) ไม่ใช้เวลาแก้ไขหรือเวลาไฟล์
 *  - ห้ามเขียนทับฉบับของอีกฝั่งเงียบ ๆ: ถ้าแก้คนละทางจากฐานเดียวกัน = Conflict เก็บทั้งสองฉบับไว้ให้ผู้ใช้ตัดสิน
 *  - ห้ามเปลี่ยน record_id ของระเบียนเดิม (เปลี่ยนเฉพาะรหัสที่ผู้ใช้เห็น เมื่อรหัสอัตโนมัติชนกันจริง ๆ ของระเบียนใหม่จากไฟล์นำเข้า)
 *  - ตรวจความสัมพันธ์ (FK) ก่อนเขียน ถ้าไม่ผ่านให้หยุดทั้งหมด (ไม่รวมครึ่ง ๆ กลาง ๆ)
 *  - ฟังก์ชันที่เขียนข้อมูลโยนข้อผิดพลาดเมื่อพบปัญหา; ผู้เรียก (worker) มีหน้าที่ย้อนกลับข้อมูลทั้งชุด
 *  - ทุกการกระทำสำคัญลง SyncLog (เพิ่มอย่างเดียว)
 */

var SYNC_MERGE_EXCLUDE_ = { Meta: 1, UserPrefs: 1 };           // ตารางที่ไม่รวมตามระเบียน (ค่าส่วนตัวของเครื่อง/ตัวนับ)
var SYNC_TYPED_PHRASE_ = 'แทนที่ข้อมูลทั้งหมด';
var SYNC_PROVIDERS_ = ['local', 'drive', 'export'];

// ---------- ตัวช่วยอ่านข้อมูล ----------

/** แปลงตารางในไฟล์ (หัวคอลัมน์ + แถว) เป็น { ชื่อตาราง: {headers, rows[]} } */
function syncParseSheets_(st) {
  var out = {};
  (st.sheets || []).forEach(function (sh) {
    var data = sh.data || [];
    if (!data.length) return;
    var headers = data[0].map(function (h) { return String(h); });
    var rows = [];
    for (var i = 1; i < data.length; i++) {
      var arr = data[i];
      if (!arr || isPlaceholderRow_(arr)) continue;
      var o = {};
      for (var j = 0; j < headers.length; j++) { if (headers[j]) o[headers[j]] = (arr[j] === undefined || arr[j] === null) ? '' : arr[j]; }
      rows.push(o);
    }
    out[sh.name] = { headers: headers, rows: rows };
  });
  return out;
}

function syncLocalPack_(name) {
  var sheet = getDbSpreadsheet_().getSheetByName(name);
  return sheet ? readRows_(sheet) : { headers: [], rows: [] };
}

function syncLocalRevRows_() { return syncLocalPack_('RevisionIndex').rows.filter(function (r) { return !isBlank_(r.revision_id); }); }

function syncDefMeta_(def) { return syncHasMeta_(def) && !SYNC_MERGE_EXCLUDE_[def.name]; }

function syncCleanRow_(row) {
  var o = {};
  Object.keys(row).forEach(function (k) { if (k !== '_row') o[k] = row[k]; });
  return o;
}

/** ข้อมูลของไฟล์นำเข้า: dataset, เครื่อง, เวลา, และ "มีสายฉบับแก้ไขที่ครบถ้วนหรือไม่" */
function syncIncomingInfo_(st, parsed) {
  var ri = parsed['RevisionIndex'];
  var schema = Number(st.schema_version || 0);
  var out = {
    dataset_id: String(st.dataset_id || ''), schema_version: schema, app_version: st.app_version || '',
    device_id: (st.sync && st.sync.device_id) || '', backup_id: (st.sync && st.sync.backup_id) || '',
    saved_at: st.savedAt || '', has_lineage: false, revRows: []
  };
  if (!out.dataset_id || schema < 7 || !ri) return out;
  out.revRows = ri.rows.filter(function (r) { return !isBlank_(r.revision_id); });
  var known = {};
  out.revRows.forEach(function (r) { known[String(r.revision_id)] = 1; });
  var complete = true;
  TABLES.forEach(function (def) {
    if (!syncHasMeta_(def) || SYNC_NO_INDEX_TABLES_.indexOf(def.name) >= 0) return;
    var p = parsed[def.name];
    if (!p) return;
    p.rows.forEach(function (r) { if (isBlank_(r.revision_id) || !known[String(r.revision_id)]) complete = false; });
  });
  out.has_lineage = complete;
  return out;
}

function syncCounts_(parsed) {
  var res = [];
  TABLES.forEach(function (def) {
    if (!syncDefMeta_(def)) return;
    var loc = syncLocalPack_(def.name).rows.filter(function (r) { return !toBool_(r.is_deleted); }).length;
    var inc = parsed[def.name] ? parsed[def.name].rows.filter(function (r) { return !toBool_(r.is_deleted); }).length : 0;
    if (loc || inc) res.push({ table: def.name, label: def.label, local: loc, incoming: inc });
  });
  return res;
}

// ---------- รหัสอัตโนมัติ ----------

function syncParseId_(def, key) {
  var m = def.idPerYear ? new RegExp('^' + def.idPrefix + '-(\\d{4})-(\\d+)$').exec(String(key)) : new RegExp('^' + def.idPrefix + '-(\\d+)$').exec(String(key));
  if (!m) return null;
  return def.idPerYear ? { year: m[1], n: parseInt(m[2], 10) } : { year: 'all', n: parseInt(m[1], 10) };
}

function syncFormatId_(def, year, n) {
  var width = def.idWidth || 4;
  return def.idPerYear ? def.idPrefix + '-' + year + '-' + padLeft_(n, width) : def.idPrefix + '-' + padLeft_(n, width);
}

/** ตั้งตัวนับรหัสอัตโนมัติของตารางให้ไม่ต่ำกว่าเลขสูงสุดที่มีอยู่จริง (ทำหลังรวมข้อมูล) */
function syncFixCounters_(def, extraKeys) {
  if (!def.idPrefix || def.pk.length !== 1) return;
  var ss = getDbSpreadsheet_();
  var maxByYear = {};
  var take = function (key) { var p = syncParseId_(def, key); if (p && (maxByYear[p.year] === undefined || p.n > maxByYear[p.year])) maxByYear[p.year] = p.n; };
  syncLocalPack_(def.name).rows.forEach(function (r) { take(r[def.pk[0]]); });
  (extraKeys || []).forEach(take);
  Object.keys(maxByYear).forEach(function (yr) {
    var key = 'idc:' + def.name + ':' + yr;
    if (Number(metaGet_(ss, key) || 0) < maxByYear[yr]) metaSet_(ss, key, maxByYear[yr]);
  });
}

// ---------- วิเคราะห์ไฟล์นำเข้า (ไม่แก้ข้อมูล) ----------

/**
 * ตัดสินกรณีตามตารางในเอกสารออกแบบ ข้อ 7: SAME / PRISTINE / FAST_FORWARD / OLDER / DIVERGED / DIFFERENT_DATASET / NO_LINEAGE
 * (ไฟล์เสีย/รุ่นใหม่กว่า ถูกปฏิเสธไปก่อนหน้านี้แล้วที่ __checkIncoming)
 */
function syncAnalyze_(st) {
  var parsed = syncParseSheets_(st);
  var info = syncInfo_();
  var inc = syncIncomingInfo_(st, parsed);
  var localRev = syncLocalRevRows_();
  var lset = {}, iset = {};
  localRev.forEach(function (r) { lset[String(r.revision_id)] = 1; });
  inc.revRows.forEach(function (r) { iset[String(r.revision_id)] = 1; });
  var onlyLocal = 0, onlyInc = 0;
  Object.keys(lset).forEach(function (k) { if (!iset[k]) onlyLocal++; });
  Object.keys(iset).forEach(function (k) { if (!lset[k]) onlyInc++; });
  var sameDs = inc.has_lineage && inc.dataset_id === info.dataset_id;
  var kase;
  if (sameDs && !onlyLocal && !onlyInc) kase = 'SAME';
  else if (info.is_pristine) kase = 'PRISTINE';
  else if (!inc.has_lineage) kase = 'NO_LINEAGE';
  else if (!sameDs) kase = 'DIFFERENT_DATASET';
  else if (!onlyInc) kase = 'OLDER';
  else if (!onlyLocal) kase = 'FAST_FORWARD';
  else kase = 'DIVERGED';

  var actions = { SAME: [], PRISTINE: ['replace'], FAST_FORWARD: ['replace', 'merge'], OLDER: ['replace'], DIVERGED: ['merge', 'replace'], DIFFERENT_DATASET: ['replace'], NO_LINEAGE: ['replace'] }[kase];
  var typed = (kase !== 'PRISTINE' && kase !== 'FAST_FORWARD' && kase !== 'SAME');
  var res = {
    kase: kase, actions: actions, typed_required: typed, typed_phrase: SYNC_TYPED_PHRASE_,
    local: info, incoming: { dataset_id: inc.dataset_id, device_id: inc.device_id, saved_at: inc.saved_at, app_version: inc.app_version, backup_id: inc.backup_id, schema_version: inc.schema_version, has_lineage: inc.has_lineage },
    only_local_revisions: onlyLocal, only_incoming_revisions: onlyInc,
    open_conflicts: syncOpenConflictCount_(),
    counts: syncCounts_(parsed), merge: null
  };
  if (kase === 'DIVERGED' || kase === 'FAST_FORWARD') {
    var plan = syncPlanMerge_(parsed, localRev, inc.revRows);
    res.merge = syncPlanSummary_(plan);
  }
  return res;
}

function syncOpenConflictCount_() {
  return syncLocalPack_('SyncConflicts').rows.filter(function (r) { return r.status === 'OPEN'; }).length;
}

// ---------- แผนการรวมข้อมูล ----------

function syncFkCols_(def) { return getFullColumns_(def).filter(function (c) { return c.fk; }); }

function syncRewriteFks_(def, row, rekeyMap) {
  var changed = false;
  var out = syncCleanRow_(row);
  syncFkCols_(def).forEach(function (c) {
    var t = String(c.fk).split('.')[0];
    var v = out[c.name];
    if (!isBlank_(v) && rekeyMap[t] && rekeyMap[t][String(v)]) { out[c.name] = rekeyMap[t][String(v)]; changed = true; }
  });
  return { row: out, changed: changed };
}

function syncChangedFields_(def, a, b) {
  var res = [];
  getFullColumns_(def).forEach(function (c) {
    if (SYNC_HASH_SKIP_[c.name]) return;
    if (recNorm_(c, a[c.name]) !== recNorm_(c, b[c.name])) res.push({ field: c.name, label: c.label || c.name, local: a[c.name] === undefined ? '' : a[c.name], incoming: b[c.name] === undefined ? '' : b[c.name] });
  });
  return res;
}

/**
 * จัดกลุ่มระเบียนจากไฟล์นำเข้าเป็น: เพิ่มใหม่ / อัปเดต (ฝั่งนำเข้าต่อยอดจากของเรา) / ครอบคลุม (เนื้อหาเหมือนกันแต่คนละสาย) /
 * ข้อขัดแย้ง / ไม่เปลี่ยน — โดยดูสายฉบับแก้ไข. ไม่แก้ข้อมูลใด ๆ
 */
function syncPlanMerge_(parsed, localRev, incRev) {
  var graph = {};
  [localRev, incRev].forEach(function (rows) {
    rows.forEach(function (r) {
      var id = String(r.revision_id), g = graph[id] || (graph[id] = {});
      if (r.base_revision_id) g[String(r.base_revision_id)] = 1;
      if (r.merged_from_revision_id) g[String(r.merged_from_revision_id)] = 1;
    });
  });
  var isAnc = function (a, b) {          // a เป็นบรรพบุรุษของ b (a ≠ b)
    a = String(a); b = String(b);
    var seen = {}, stack = [b];
    while (stack.length) {
      var x = stack.pop(), ps = graph[x];
      if (!ps) continue;
      for (var p in ps) { if (p === a) return true; if (!seen[p]) { seen[p] = 1; stack.push(p); } }
    }
    return false;
  };
  var localRevKnown = {};
  localRev.forEach(function (r) { localRevKnown[String(r.revision_id)] = 1; });

  var plan = { adds: [], updates: [], covers: [], conflicts: [], seqs: [], rekeys: [], blockers: [], warnings: [], unchanged: 0, byTable: {} };
  var rekeyMap = {}, finalKeys = {};

  TABLES.forEach(function (def) {
    if (!syncDefMeta_(def)) return;
    var inc = parsed[def.name];
    var loc = syncLocalPack_(def.name);
    var byRec = {}, byPk = {}, keys = {};
    loc.rows.forEach(function (r) { byRec[String(r.record_id)] = r; byPk[pkOf_(def, r)] = r; keys[pkOf_(def, r)] = 1; });
    finalKeys[def.name] = keys;
    if (!inc) return;
    var st = plan.byTable[def.name] = { add: 0, update: 0, conflict: 0, cover: 0, rekey: 0 };
    var autoId = !!def.idPrefix && def.pk.length === 1;
    var maxN = {};
    if (autoId) {
      var tk = function (key) { var p = syncParseId_(def, key); if (p && (maxN[p.year] === undefined || p.n > maxN[p.year])) maxN[p.year] = p.n; };
      loc.rows.forEach(function (r) { tk(r[def.pk[0]]); });
      inc.rows.forEach(function (r) { tk(r[def.pk[0]]); });
    }
    inc.rows.forEach(function (r0) {
      if (isBlank_(r0.record_id) || isBlank_(r0.revision_id)) { plan.blockers.push(def.label + ': ไฟล์มีแถวที่ไม่มี record_id/revision_id'); return; }
      var iv = String(r0.revision_id);
      var rw = syncRewriteFks_(def, r0, rekeyMap), r = rw.row;
      var L = byRec[String(r0.record_id)];
      if (L) {
        var lv = String(L.revision_id);
        if (lv === iv || isAnc(iv, lv)) { plan.unchanged++; return; }
        if (isAnc(lv, iv)) { plan.updates.push({ def: def, local: L, row: r, rewritten: rw.changed, iv: iv }); st.update++; return; }
        if (recContentHash_(def, L) === recContentHash_(def, r)) { plan.covers.push({ def: def, local: L, iv: iv, reason: 'merge-same' }); st.cover++; return; }
        plan.conflicts.push(syncMakeConflict_(def, L, r, iv, toBool_(L.is_deleted) !== toBool_(r.is_deleted) ? 'delete-edit' : 'edit-edit'));
        st.conflict++;
        return;
      }
      if (localRevKnown[iv]) { plan.unchanged++; return; }          // ฉบับนี้ถูกรวมไว้แล้วภายใต้ระเบียนอื่น
      var pk = pkOf_(def, r);
      var C = byPk[pk];
      if (C) {
        if (autoId) {
          // รหัสอัตโนมัติชนกันจริง (สองเครื่องออกเลขเดียวกันให้ระเบียนใหม่คนละรายการ): เปลี่ยนรหัสที่ผู้ใช้เห็นของระเบียนจากไฟล์นำเข้า
          // ไม่แตะ record_id ของใครเลย และปรับการอ้างอิงในระเบียนลูกจากไฟล์นำเข้าตาม
          var p0 = syncParseId_(def, pk), yr = p0 ? p0.year : 'all';
          maxN[yr] = (maxN[yr] === undefined ? 0 : maxN[yr]) + 1;
          var nk = syncFormatId_(def, yr, maxN[yr]);
          rekeyMap[def.name] = rekeyMap[def.name] || {};
          rekeyMap[def.name][pk] = nk;
          r[def.pk[0]] = nk;
          plan.rekeys.push({ table: def.name, label: def.label, from: pk, to: nk });
          st.rekey++;
          plan.adds.push({ def: def, row: r, rewritten: true, iv: iv });
          keys[nk] = 1; st.add++;
          return;
        }
        // รหัสคีย์เดียวกันแต่คนละระเบียน (ตารางที่รหัสไม่ได้ออกอัตโนมัติ)
        if (recContentHash_(def, C) === recContentHash_(def, r)) { plan.covers.push({ def: def, local: C, iv: iv, reason: 'merge-same' }); st.cover++; return; }
        plan.conflicts.push(syncMakeConflict_(def, C, r, iv, 'same-key'));
        st.conflict++;
        return;
      }
      plan.adds.push({ def: def, row: r, rewritten: rw.changed, iv: iv });
      keys[pk] = 1; st.add++;
    });
  });

  // DocSequences: ไม่ถือเป็นข้อขัดแย้งให้ผู้ใช้ตัดสิน — ใช้ค่ามากกว่า (ปี, เลขล่าสุด) เพื่อไม่ออกเลขซ้ำ
  plan.conflicts = plan.conflicts.filter(function (c) {
    if (c.table !== 'DocSequences' || c.kind === 'same-key') return true;
    plan.seqs.push(c);
    return false;
  });

  // ตรวจความสัมพันธ์ (FK) ของแถวที่จะเขียน
  var fkCheck = function (def, row, label) {
    syncFkCols_(def).forEach(function (c) {
      var v = row[c.name];
      if (isBlank_(v)) return;
      var t = String(c.fk).split('.')[0];
      if (!finalKeys[t]) return;
      if (!finalKeys[t][String(v)]) plan.blockers.push(def.label + ' ' + label + ': อ้างอิง ' + c.label + ' "' + v + '" ที่ไม่มีอยู่ (หยุดรวมข้อมูล ไม่แก้อะไร)');
    });
  };
  plan.adds.forEach(function (a) { fkCheck(a.def, a.row, pkOf_(a.def, a.row)); });
  plan.updates.forEach(function (u) { fkCheck(u.def, u.row, pkOf_(u.def, u.row)); });

  // คำเตือนข้อมูลซ้ำทางธุรกิจ (ไม่ลบ/ไม่รวมให้เอง — ผู้ใช้ต้องรับทราบก่อน)
  TABLES.forEach(function (def) {
    if (!def.unique || !syncDefMeta_(def)) return;
    var incomingRows = [];
    plan.adds.forEach(function (a) { if (a.def === def) incomingRows.push(a.row); });
    plan.updates.forEach(function (u) { if (u.def === def) incomingRows.push(u.row); });
    if (!incomingRows.length) return;
    var upd = {};
    plan.updates.forEach(function (u) { if (u.def === def) upd[String(u.local.record_id)] = 1; });
    var localRows = syncLocalPack_(def.name).rows.filter(function (r) { return !toBool_(r.is_deleted) && !upd[String(r.record_id)]; });
    var all = localRows.concat(incomingRows.filter(function (r) { return !toBool_(r.is_deleted); }));
    def.unique.forEach(function (u) {
      var groups = {};
      all.forEach(function (r) {
        if (u.every(function (k) { return isBlank_(r[k]); })) return;
        var key = u.map(function (k) { return uniqueNorm_(r[k]); }).join('\u0001');
        (groups[key] = groups[key] || []).push(pkOf_(def, r));
      });
      Object.keys(groups).forEach(function (k) {
        var list = groups[k];
        if (list.length < 2) return;
        var hasIncoming = incomingRows.some(function (r) { return list.indexOf(pkOf_(def, r)) >= 0; });
        if (hasIncoming) plan.warnings.push({ table: def.name, label: def.label, fields: u, keys: list });
      });
    });
  });
  return plan;
}

function syncMakeConflict_(def, L, r, iv, kind) {
  return {
    def: def, table: def.name, label: def.label, kind: kind, key: def.name + '|' + L.record_id,
    row_key: pkOf_(def, L), local: L, incoming: r, iv: iv,
    fields: syncChangedFields_(def, L, r)
  };
}

function syncPlanSummary_(plan) {
  var cut = function (a, n) { return a.slice(0, n); };
  return {
    add: plan.adds.length, update: plan.updates.length, cover: plan.covers.length, unchanged: plan.unchanged,
    conflicts: plan.conflicts.length, seq_merge: plan.seqs.length, rekey: plan.rekeys.length,
    blockers: cut(plan.blockers, 20), blocker_count: plan.blockers.length,
    warnings: cut(plan.warnings, 20), warning_count: plan.warnings.length,
    rekeys: cut(plan.rekeys, 20),
    by_table: plan.byTable,
    conflict_list: cut(plan.conflicts, 100).map(function (c) {
      return {
        key: c.key, table: c.table, label: c.label, kind: c.kind, row_key: c.row_key, fields: c.fields,
        local_device: c.local.device_id || '', incoming_device: c.incoming.device_id || '',
        local_time: c.local.updated_at || '', incoming_time: c.incoming.updated_at || ''
      };
    })
  };
}

// ---------- ลงมือรวมข้อมูล ----------

function syncRowFields_(headers, row) {
  var f = {};
  headers.forEach(function (h) { if (h && Object.prototype.hasOwnProperty.call(row, h) && h !== '_row') f[h] = row[h]; });
  return f;
}

function syncLog_(kind, result, summary, opId) {
  var ss = getDbSpreadsheet_();
  var sheet = ss.getSheetByName('SyncLog');
  if (!sheet) return;
  var headers = readHeaders_(sheet);
  appendRowObject_(sheet, headers, {
    log_id: nextRecordIdNoLock_(ss, 'SyncLog'), operation_id: opId || '', kind: kind, at: nowIso_(),
    device_id: currentDeviceId_(), result: result, summary: JSON.stringify(summary || {})
  });
}

/** หลังเขียนข้อมูลด้วยตัวช่วยระดับล่าง: ล้างแคชทุกชั้นและเพิ่มเลขเวอร์ชันข้อมูล (ไม่งั้นหน้าจอ/การอ่านครั้งถัดไปอาจเห็นข้อมูลเก่าค้างในแคช) */
function syncRefreshCaches_() {
  dbInvalidate_();
  try { CacheService.getScriptCache().remove('DATA_VERSION'); } catch (e) { /* ไม่เป็นไร */ }
  DATA_VERSION_MEMO_ = null;
  bumpDataVersion_();
}

function syncBumpEdits_(n) {
  if (n > 0) PropertiesService.getScriptProperties().setProperty('EDIT_COUNTER', String(propInt_('EDIT_COUNTER') + n));
}

/** ตรวจก่อนลงมือ: การกระทำนี้อนุญาตในกรณีนี้ไหม และผู้ใช้ยืนยันครบหรือยัง (โยนข้อผิดพลาดพร้อมรหัสถ้าไม่ผ่าน) */
function syncGate_(analysis, action, opts) {
  var fail = function (code, msg) { var e = new Error(msg); e.code = code; throw e; };
  if (analysis.kase === 'SAME') fail('NOOP', 'ข้อมูลในไฟล์นี้เหมือนกับข้อมูลในเครื่องแล้ว ไม่มีอะไรต้องนำเข้า');
  if (analysis.actions.indexOf(action) < 0) fail('NOT_ALLOWED', 'การกระทำนี้ไม่อนุญาตสำหรับกรณีนี้');
  if (action === 'replace' && analysis.typed_required && String(opts.typed || '') !== SYNC_TYPED_PHRASE_) {
    fail('NEED_CONFIRM', 'ต้องพิมพ์ยืนยันให้ครบก่อนแทนที่ข้อมูลทั้งหมด');
  }
}

/**
 * รวมข้อมูลจากไฟล์นำเข้า (กรณี DIVERGED/FAST_FORWARD). โยนข้อผิดพลาดถ้ามีอะไรไม่ผ่าน — worker ย้อนข้อมูลกลับให้
 * opts: { decisions: {"Table|record_id": 'KEEP_LOCAL'|'TAKE_INCOMING'}, ackWarnings: bool, operation_id }
 */
function syncApplyMerge_(st, opts) {
  opts = opts || {};
  var opId = opts.operation_id || newUuid_();
  var parsed = syncParseSheets_(st);
  var inc = syncIncomingInfo_(st, parsed);
  var localRev = syncLocalRevRows_();
  var plan = syncPlanMerge_(parsed, localRev, inc.revRows);
  if (plan.blockers.length) { var eb = new Error('รวมข้อมูลไม่ได้: ' + plan.blockers.slice(0, 3).join(' | ')); eb.code = 'BLOCKED'; throw eb; }
  if (plan.warnings.length && !opts.ackWarnings) { var ew = new Error('มีรายการที่อาจซ้ำกัน ต้องรับทราบก่อนรวมข้อมูล'); ew.code = 'NEED_ACK'; throw ew; }

  var ss = getDbSpreadsheet_();
  var decisions = opts.decisions || {};
  var revEntries = [];
  var changes = 0;
  var now = nowIso_();
  var dev = currentDeviceId_();
  var sheets = {};
  var sheetOf = function (name) { return sheets[name] || (sheets[name] = { sheet: ss.getSheetByName(name), headers: null }); };
  var headersOf = function (name) { var s = sheetOf(name); if (!s.headers) s.headers = readHeaders_(s.sheet); return s.headers; };
  var entry = function (def, row, base, mergedFrom, reason) {
    revEntries.push({
      revision_id: row.revision_id, record_id: row.record_id, table_name: def.name, base_revision_id: base || '', device_id: dev,
      changed_at: now, content_hash: recContentHash_(def, row), reason: reason, merged_from_revision_id: mergedFrom || '', operation_id: opId
    });
  };
  var newRevOn = function (def, row, base, mergedFrom, reason) {
    row.base_revision_id = base; row.revision_id = newUuid_(); row.device_id = dev; row.rec_schema_version = SCHEMA_VERSION;
    entry(def, row, base, mergedFrom, reason);
  };

  // 1) เพิ่มระเบียนใหม่จากไฟล์นำเข้า
  plan.adds.forEach(function (a) {
    var row = a.row;
    if (a.rewritten) newRevOn(a.def, row, a.iv, '', 'merge-rekey');
    appendRowObject_(sheetOf(a.def.name).sheet, headersOf(a.def.name), row);
    changes++;
  });

  // 2) อัปเดต: ไฟล์นำเข้าต่อยอดจากฉบับของเรา → ใช้ฉบับนำเข้า
  plan.updates.forEach(function (u) {
    var row = Object.assign({}, u.row);
    if (u.rewritten) newRevOn(u.def, row, u.iv, '', 'merge-rekey');
    updateRowFields_(sheetOf(u.def.name).sheet, headersOf(u.def.name), u.local._row, syncRowFields_(headersOf(u.def.name), row));
    changes++;
  });

  // 3) เนื้อหาเหมือนกันแต่คนละสาย → ออกฉบับครอบคลุม (กันการรวมซ้ำแล้วเกิดฉบับใหม่ไม่รู้จบ)
  plan.covers.forEach(function (c) {
    var row = syncCleanRow_(c.local);
    newRevOn(c.def, row, c.local.revision_id, c.iv, c.reason);
    updateRowFields_(sheetOf(c.def.name).sheet, headersOf(c.def.name), c.local._row, { base_revision_id: row.base_revision_id, revision_id: row.revision_id, device_id: row.device_id, rec_schema_version: row.rec_schema_version });
    changes++;
  });

  // 4) ชุดเลขที่เอกสาร: ใช้ค่ามากกว่า
  plan.seqs.forEach(function (c) {
    var row = syncCleanRow_(c.local), inR = c.incoming;
    var ly = Number(row.current_year || 0), iy = Number(inR.current_year || 0);
    var ln = Number(row.last_number || 0), inn = Number(inR.last_number || 0);
    if (iy > ly || (iy === ly && inn > ln)) { row.current_year = inR.current_year; row.last_number = inR.last_number; }
    newRevOn(c.def, row, c.local.revision_id, c.iv, 'merge-seq');
    updateRowFields_(sheetOf(c.def.name).sheet, headersOf(c.def.name), c.local._row, { current_year: row.current_year, last_number: row.last_number, base_revision_id: row.base_revision_id, revision_id: row.revision_id, device_id: row.device_id, rec_schema_version: row.rec_schema_version });
    changes++;
  });

  // 5) ข้อขัดแย้ง: เก็บฉบับเครื่องนี้ไว้ ไม่ทับ แล้วบันทึกทั้งสองฝั่ง (ถ้าผู้ใช้ตัดสินมาแล้วในหน้าตัวอย่าง ทำตามนั้นเลย)
  var conflictsOpened = 0, conflictsResolved = 0;
  var cfSheet = ss.getSheetByName('SyncConflicts'), cfHeaders = readHeaders_(cfSheet);
  plan.conflicts.forEach(function (c) {
    var decision = decisions[c.key];
    var base = {
      conflict_id: nextRecordIdNoLock_(ss, 'SyncConflicts'), status: 'OPEN', table_name: c.table, row_key: c.row_key,
      target_record_id: c.local.record_id, local_revision_id: c.local.revision_id, incoming_revision_id: c.iv,
      incoming_device_id: c.incoming.device_id || '', incoming_dataset_id: inc.dataset_id,
      local_snapshot: JSON.stringify(syncCleanRow_(c.local)), incoming_snapshot: JSON.stringify(c.incoming),
      changed_fields: JSON.stringify(c.fields), operation_id: opId, detected_at: now
    };
    if (decision === 'KEEP_LOCAL' || decision === 'TAKE_INCOMING') {
      var res = syncResolveRow_(c.def, c.local, c.incoming, c.iv, decision, null, sheetOf(c.def.name).sheet, headersOf(c.def.name), revEntries, opId, now);
      base.status = 'RESOLVED'; base.resolution = decision; base.resolved_at = now; base.resolution_note = 'ตัดสินตอนรวมข้อมูล'; base.result_revision_id = res.revision_id;
      conflictsResolved++; changes++;
    } else conflictsOpened++;
    appendRowObject_(cfSheet, cfHeaders, base);
  });

  // 6) ผนวกประวัติฉบับแก้ไขของไฟล์นำเข้า (รวมฉบับของระเบียนที่ยังเป็นข้อขัดแย้ง เพื่อให้เห็นว่ารับรู้แล้ว)
  var have = {};
  localRev.forEach(function (r) { have[String(r.revision_id)] = 1; });
  revEntries.forEach(function (e) { have[String(e.revision_id)] = 1; });
  var union = [];
  inc.revRows.forEach(function (r) {
    if (have[String(r.revision_id)]) return;
    have[String(r.revision_id)] = 1;
    union.push({
      revision_id: r.revision_id, record_id: r.record_id, table_name: r.table_name, base_revision_id: r.base_revision_id || '', device_id: r.device_id || '',
      changed_at: r.changed_at || '', content_hash: r.content_hash || '', reason: r.reason || 'imported',
      merged_from_revision_id: r.merged_from_revision_id || '', operation_id: opId
    });
  });
  revIndexAppend_(union.concat(revEntries));

  // 7) ประวัติการใช้งาน (AuditLog): รวมแบบ union ไม่ลบของใคร
  var auditAdded = syncMergeAudit_(parsed);

  // 8) ตัวนับรหัสอัตโนมัติ
  TABLES.forEach(function (def) {
    if (!def.idPrefix || def.pk.length !== 1) return;
    var extra = parsed[def.name] ? parsed[def.name].rows.map(function (r) { return r[def.pk[0]]; }) : [];
    syncFixCounters_(def, extra);
  });

  syncBumpEdits_(changes + auditAdded);
  syncRefreshCaches_();
  var problems = syncVerify_();
  if (problems.length) { var ev = new Error('ตรวจหลังรวมข้อมูลไม่ผ่าน: ' + problems.slice(0, 3).join(' | ')); ev.code = 'VERIFY_FAILED'; throw ev; }

  var summary = {
    added: plan.adds.length, updated: plan.updates.length, covered: plan.covers.length, seq_merged: plan.seqs.length,
    rekeyed: plan.rekeys.length, conflicts_opened: conflictsOpened, conflicts_resolved: conflictsResolved, unchanged: plan.unchanged,
    audit_added: auditAdded, incoming_dataset_id: inc.dataset_id, incoming_device_id: inc.device_id, warnings_acknowledged: plan.warnings.length
  };
  syncLog_('MERGE', 'OK', summary, opId);
  return { ok: true, operation_id: opId, summary: summary, rekeys: plan.rekeys };
}

/** รวม AuditLog แบบ union ตามเนื้อหา (ถ้ารหัสบันทึกชนกันแต่เนื้อหาต่าง ให้ออกรหัสใหม่ให้รายการที่เข้ามา) */
function syncMergeAudit_(parsed) {
  var inc = parsed['AuditLog'];
  if (!inc || !inc.rows.length) return 0;
  var def = getTableDef_('AuditLog'), ss = getDbSpreadsheet_(), sheet = ss.getSheetByName('AuditLog'), headers = readHeaders_(sheet);
  var cols = headers.filter(function (h) { return h && h !== 'log_id'; });
  var keyOf = function (r) { return cols.map(function (h) { return String(r[h] === undefined || r[h] === null ? '' : r[h]); }).join('\u0001'); };
  var seen = {}, ids = {};
  syncLocalPack_('AuditLog').rows.forEach(function (r) { seen[keyOf(r)] = 1; ids[String(r.log_id)] = 1; });
  var fresh = [];
  inc.rows.forEach(function (r) { var k = keyOf(r); if (!seen[k]) { seen[k] = 1; fresh.push(r); } });
  if (!fresh.length) return 0;
  syncFixCounters_(def, inc.rows.map(function (r) { return r.log_id; }));
  fresh.forEach(function (r) {
    var o = syncCleanRow_(r);
    if (ids[String(o.log_id)] || isBlank_(o.log_id)) o.log_id = nextRecordIdNoLock_(ss, 'AuditLog');
    ids[String(o.log_id)] = 1;
    appendRowObject_(sheet, headers, o);
  });
  return fresh.length;
}

// ---------- ตัดสินข้อขัดแย้ง ----------

/** เขียนผลตัดสินลงระเบียนในเครื่อง (ออกฉบับใหม่ที่ชี้ทั้งฉบับเครื่องนี้และฉบับนำเข้า) */
function syncResolveRow_(def, localRow, incomingRow, iv, resolution, choices, sheet, headers, revEntries, opId, now) {
  var row = syncCleanRow_(localRow);
  var cols = getFullColumns_(def).filter(function (c) { return !SYNC_HASH_SKIP_[c.name] && def.pk.indexOf(c.name) < 0; });
  var takeField = function (name) { row[name] = incomingRow[name] === undefined ? '' : incomingRow[name]; };
  if (resolution === 'TAKE_INCOMING') cols.forEach(function (c) { takeField(c.name); });
  else if (resolution === 'MANUAL') cols.forEach(function (c) { if (choices && choices[c.name] === 'incoming') takeField(c.name); });
  // ลบ/กู้คืน: ให้ deleted_at สอดคล้องกับ is_deleted เสมอ
  if (toBool_(row.is_deleted)) row.deleted_at = toBool_(localRow.is_deleted) && localRow.deleted_at ? localRow.deleted_at : now; else row.deleted_at = '';
  var reason = resolution === 'KEEP_LOCAL' ? 'resolve-keep' : (resolution === 'TAKE_INCOMING' ? 'resolve-incoming' : 'resolve-manual');
  row.base_revision_id = localRow.revision_id;
  row.revision_id = newUuid_();
  row.device_id = currentDeviceId_();
  row.rec_schema_version = SCHEMA_VERSION;
  row.updated_at = now;
  var fields = {};
  headers.forEach(function (h) { if (h && h !== '_row' && Object.prototype.hasOwnProperty.call(row, h)) fields[h] = row[h]; });
  updateRowFields_(sheet, headers, localRow._row, fields);
  revEntries.push({
    revision_id: row.revision_id, record_id: row.record_id, table_name: def.name, base_revision_id: localRow.revision_id, device_id: currentDeviceId_(),
    changed_at: now, content_hash: recContentHash_(def, row), reason: reason, merged_from_revision_id: iv, operation_id: opId || ''
  });
  return row;
}

function syncConflictsList_(status) {
  return syncLocalPack_('SyncConflicts').rows
    .filter(function (r) { return !status || r.status === status; })
    .map(function (r) {
      var def = getTableDef_(r.table_name);
      var parse = function (s) { try { return JSON.parse(s || '{}'); } catch (e) { return {}; } };
      return {
        conflict_id: r.conflict_id, status: r.status, table: r.table_name, label: def ? def.label : r.table_name, row_key: r.row_key,
        target_record_id: r.target_record_id, detected_at: r.detected_at, incoming_device_id: r.incoming_device_id,
        local_snapshot: parse(r.local_snapshot), incoming_snapshot: parse(r.incoming_snapshot), fields: parse(r.changed_fields),
        resolution: r.resolution || '', resolved_at: r.resolved_at || '', resolution_note: r.resolution_note || ''
      };
    })
    .sort(function (a, b) { return String(b.detected_at).localeCompare(String(a.detected_at)); });
}

/**
 * ผู้ใช้ตัดสินข้อขัดแย้งหนึ่งรายการ
 *  resolution: KEEP_LOCAL (ใช้ของเครื่องนี้) | TAKE_INCOMING (ใช้ของไฟล์นำเข้า) | MANUAL (เลือกทีละช่อง: choices = {field:'local'|'incoming'})
 * ไม่ลบฉบับที่ไม่ได้เลือก — ทั้งสองฉบับยังอยู่ในบันทึกข้อขัดแย้งและประวัติฉบับแก้ไข
 */
function syncResolveConflict_(conflictId, resolution, choices, note) {
  if (['KEEP_LOCAL', 'TAKE_INCOMING', 'MANUAL'].indexOf(resolution) < 0) throw appError_('VALIDATION', 'วิธีตัดสินไม่ถูกต้อง');
  var ss = getDbSpreadsheet_();
  var cfSheet = ss.getSheetByName('SyncConflicts'), cfHeaders = readHeaders_(cfSheet);
  var cf = readRows_(cfSheet).rows.filter(function (r) { return String(r.conflict_id) === String(conflictId); })[0];
  if (!cf) throw appError_('NOT_FOUND', 'ไม่พบข้อขัดแย้งนี้');
  if (cf.status !== 'OPEN') throw appError_('CONFLICT', 'ข้อขัดแย้งนี้ตัดสินไปแล้ว');
  var def = getTableDef_(cf.table_name);
  var sheet = ss.getSheetByName(def.name), headers = readHeaders_(sheet);
  var local = readRows_(sheet).rows.filter(function (r) { return String(r.record_id) === String(cf.target_record_id); })[0];
  if (!local) throw appError_('NOT_FOUND', 'ไม่พบระเบียนในเครื่อง (อาจถูกเปลี่ยนแปลงหลังพบข้อขัดแย้ง)');
  var incoming = JSON.parse(cf.incoming_snapshot || '{}');
  var now = nowIso_();
  // ถ้าจะใช้ค่าจากไฟล์นำเข้า ต้องอ้างอิงถึงข้อมูลที่ยังมีอยู่จริง
  if (resolution !== 'KEEP_LOCAL') {
    syncFkCols_(def).forEach(function (c) {
      var useIncoming = resolution === 'TAKE_INCOMING' || (choices && choices[c.name] === 'incoming');
      var v = incoming[c.name];
      if (!useIncoming || isBlank_(v)) return;
      var t = String(c.fk).split('.')[0];
      var tdef = getTableDef_(t);
      if (tdef && tdef.pk.length === 1 && !syncLocalPack_(t).rows.some(function (r) { return String(r[tdef.pk[0]]) === String(v); })) {
        throw appError_('VALIDATION', 'ใช้ค่าจากไฟล์นำเข้าไม่ได้: ' + c.label + ' "' + v + '" ไม่มีอยู่ในเครื่องนี้');
      }
    });
  }
  var entries = [];
  var row = syncResolveRow_(def, local, incoming, cf.incoming_revision_id, resolution, choices, sheet, headers, entries, cf.operation_id, now);
  revIndexAppend_(entries);
  updateRowFields_(cfSheet, cfHeaders, cf._row, { status: 'RESOLVED', resolution: resolution, resolved_at: now, resolution_note: note || '', result_revision_id: row.revision_id });
  syncBumpEdits_(1);
  syncRefreshCaches_();
  syncLog_('RESOLVE', 'OK', { conflict_id: cf.conflict_id, table: def.name, row_key: cf.row_key, resolution: resolution }, cf.operation_id);
  return { ok: true, conflict_id: cf.conflict_id, result_revision_id: row.revision_id };
}

// ---------- สถานะการสำรอง ----------

function syncStatus_() {
  var info = syncInfo_();
  var p = PropertiesService.getScriptProperties();
  var lastEdit = info.base_edit;
  var providers = SYNC_PROVIDERS_.map(function (k) {
    var e = {
      provider: k, at: p.getProperty('BK_' + k + '_AT') || '', edit: parseInt(p.getProperty('BK_' + k + '_EDIT') || '0', 10) || 0,
      backup_id: p.getProperty('BK_' + k + '_ID') || '', error: p.getProperty('BK_' + k + '_ERR') || ''
    };
    if (e.at && e.edit > lastEdit) lastEdit = e.edit;
    return e;
  });
  var everBacked = providers.some(function (x) { return !!x.at; }) || !!info.base_backup_id;
  var unbacked = Math.max(0, info.edit_counter - lastEdit);
  var openConf = syncOpenConflictCount_();
  var failed = providers.filter(function (x) { return !!x.error; }).length;
  var level, reason;
  if (openConf > 0) { level = 'red'; reason = 'CONFLICT'; }
  else if (failed > 0) { level = 'red'; reason = 'BACKUP_FAILED'; }
  else if (info.edit_counter === 0) { level = 'green'; reason = 'EMPTY'; }
  else if (unbacked > 0) { level = 'yellow'; reason = everBacked ? 'UNBACKED' : 'NEVER'; }
  else if (!everBacked) { level = 'yellow'; reason = 'NEVER'; }
  else { level = 'green'; reason = 'MATCH'; }
  return {
    level: level, reason: reason, unbacked: unbacked, open_conflicts: openConf, providers: providers,
    dataset_id: info.dataset_id, device_id: info.device_id, edit_counter: info.edit_counter, is_pristine: info.is_pristine
  };
}

/**
 * บันทึกผลสำรอง "หลังปลายทางยืนยันแล้วเท่านั้น". provider: local | drive | export
 * ok=false → เก็บข้อความผิดพลาดไว้แสดงสีแดง (ไม่กระทบสถานะสำเร็จครั้งก่อน)
 */
function syncMarkBackup_(provider, ok, backupId, message) {
  if (SYNC_PROVIDERS_.indexOf(provider) < 0) throw appError_('VALIDATION', 'ผู้ให้บริการสำรองไม่ถูกต้อง');
  var p = PropertiesService.getScriptProperties();
  if (ok) {
    p.setProperty('BK_' + provider + '_AT', nowIso_());
    p.setProperty('BK_' + provider + '_EDIT', String(propInt_('EDIT_COUNTER')));
    p.setProperty('BK_' + provider + '_ID', String(backupId || ''));
    p.deleteProperty('BK_' + provider + '_ERR');
    syncMarkBase_(backupId);
  } else {
    p.setProperty('BK_' + provider + '_ERR', String(message || 'สำรองไม่สำเร็จ'));
  }
  SYNC_COUNT_SUPPRESS_ = true;
  try { syncLog_(provider === 'export' ? 'EXPORT' : 'BACKUP', ok ? 'OK' : 'FAILED', { provider: provider, backup_id: backupId || '', message: message || '' }, backupId || ''); }
  finally { SYNC_COUNT_SUPPRESS_ = false; }
  return syncStatus_();
}

/** หลังแทนที่ข้อมูลทั้งชุดจากไฟล์: ล้างสถานะสำรองรายผู้ให้บริการ (ไม่ใช่ของชุดข้อมูลใหม่) และถือว่า ณ จุดนี้ตรงกับไฟล์ที่นำเข้า */
function syncAfterReplace_(incomingBackupId) {
  var p = PropertiesService.getScriptProperties();
  SYNC_PROVIDERS_.forEach(function (k) { ['AT', 'EDIT', 'ID', 'ERR'].forEach(function (s) { p.deleteProperty('BK_' + k + '_' + s); }); });
  syncMarkBase_(incomingBackupId || '');
}

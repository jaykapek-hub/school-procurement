/**
 * desktop/local-bridge.js — สะพานระหว่างหน้าจอ (client/index.html) กับ Worker ที่รันโค้ดเซิร์ฟเวอร์ในเครื่อง
 *  - ทำให้ google.script.run.apiCall(...) ที่หน้าจอใช้อยู่ทำงานได้เหมือนเดิม โดยไม่ต้องแก้หน้าจอ
 *  - ข้ามหน้า Login (โหมดคนเดียว)
 *  - ส่งข้อมูลไปเก็บที่ "host": โปรแกรม Windows (window.desk) หรือเบราว์เซอร์ (IndexedDB)
 */
(function () {
  'use strict';
  window.__LOCAL__ = true;
  window.__localDirty = false;
  try { sessionStorage.setItem('tk', 'local'); } catch (e) { /* ข้าม */ }

  /* ---------------- host: ที่เก็บข้อมูลถาวร ---------------- */
  var IDB_NAME = 'school-procurement', IDB_STORE = 'kv', IDB_KEY = 'state';
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(IDB_NAME, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(IDB_STORE); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbOp(mode, fn) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(IDB_STORE, mode), st = tx.objectStore(IDB_STORE), rq = fn(st);
        tx.oncomplete = function () { res(rq && rq.result); };
        tx.onerror = tx.onabort = function () { rej(tx.error || new Error('IndexedDB error')); };
      });
    });
  }
  function stamp() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function uniq() { return Math.random().toString(36).slice(2, 6); }
  function stampToIso(st) {   // 20261215-185701 -> ISO (เวลาท้องถิ่น)
    var m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?/.exec(st || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).toISOString() : '';
  }
  function downloadText(name, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function browserDeviceId() {
    try {
      var k = 'sp_device_id', v = localStorage.getItem(k);
      if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()); localStorage.setItem(k, v); }
      return v;
    } catch (e) { return 'browser-' + Math.random().toString(36).slice(2); }
  }
  var browserHost = {
    kind: 'browser',
    deviceId: function () { return Promise.resolve(browserDeviceId()); },
    snapshot: function (tag, json) {
      var key = 'snapshot-' + tag + '-' + stamp() + '-' + uniq();   // ชื่อไม่ซ้ำเสมอ ไม่ทับสำเนาเดิม
      return idbOp('readwrite', function (s) { return s.add(json, key); }).then(function () { return key; });
    },
    load: function () { return idbOp('readonly', function (s) { return s.get(IDB_KEY); }).then(function (v) { return v || null; }); },
    save: function (json) { return idbOp('readwrite', function (s) { return s.put(json, IDB_KEY); }); },
    backupNow: function (json) { downloadText('สำรองข้อมูลพัสดุ-' + stamp() + '.json', json); return Promise.resolve({ downloaded: true }); },
    info: function () { return Promise.resolve({ kind: 'browser' }); },
    chooseDrive: function () { return Promise.resolve(null); },
    list: function () {   // สำเนาที่ระบบเก็บไว้ก่อนกู้คืน/รวม/ล้าง ในเบราว์เซอร์นี้
      return idb().then(function (db) {
        return new Promise(function (res, rej) {
          var rq = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAllKeys();
          rq.onsuccess = function () {
            res((rq.result || []).filter(function (k) { return String(k).indexOf('snapshot-') === 0; }).sort().reverse()
              .map(function (k) { var m = /(\d{8}-\d{4,6})/.exec(k); return { name: String(k), where: 'ในเบราว์เซอร์', at: stampToIso(m && m[1]) }; }));
          };
          rq.onerror = function () { rej(rq.error); };
        });
      });
    },
    restore: function (name) {
      return idbOp('readonly', function (s) { return s.get(name); }).then(function (v) { if (!v) throw new Error('ไม่พบสำเนานี้'); return v; });
    },
    openFolder: function () { return Promise.resolve(); }
  };
  var host = window.desk ? Object.assign({ kind: 'desktop' }, window.desk) : browserHost;

  /* ---------------- Worker ---------------- */
  var worker = null, seq = 0, pending = {}, readyResolve, readyReject;
  var ready = new Promise(function (res, rej) { readyResolve = res; readyReject = rej; });
  var saving = false, saveAgain = null, saveFailMsg = '';
  var snapshotP = Promise.resolve();   // งานเก็บสำเนาก่อนอัปเกรด ต้องเสร็จก่อนบันทึกข้อมูลใหม่ทับ

  function emitState() {
    var ev; try { ev = new CustomEvent('local-save-state', { detail: { dirty: window.__localDirty, error: saveFailMsg } }); window.dispatchEvent(ev); } catch (e) { /* ข้าม */ }
  }
  function persist(json) {
    if (saving) { saveAgain = json; return; }
    saving = true;
    snapshotP.then(function () { return host.save(json); }).then(function () { saveFailMsg = ''; }, function (e) {
      saveFailMsg = (e && e.message) || 'บันทึกไม่สำเร็จ'; saveAgain = saveAgain || json;
      setTimeout(function () { if (saveAgain) { var j = saveAgain; saveAgain = null; persist(j); } }, 3000);
    }).then(function () {
      saving = false;
      if (saveAgain && !saveFailMsg) { var j = saveAgain; saveAgain = null; persist(j); }
      else if (!saveAgain) { window.__localDirty = false; }
      emitState();
    });
  }

  function send(msg) {
    return ready.then(function () {
      return new Promise(function (resolve, reject) {
        var id = ++seq; pending[id] = { resolve: resolve, reject: reject };
        worker.postMessage(Object.assign({ id: id }, msg));
      });
    });
  }
  function rawSend(msg) {   // ใช้ตอน init (ก่อน ready)
    return new Promise(function (resolve, reject) {
      var id = ++seq; pending[id] = { resolve: resolve, reject: reject };
      worker.postMessage(Object.assign({ id: id }, msg));
    });
  }

  function startWorker() {
    var srcEl = document.getElementById('worker-src');
    if (!srcEl) { readyReject(new Error('ไม่พบโค้ดของโปรแกรม')); return; }
    var url = URL.createObjectURL(new Blob([srcEl.textContent], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onerror = function (e) { readyReject(new Error('เริ่มโปรแกรมไม่สำเร็จ: ' + (e && e.message))); };
    worker.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'reply') {
        var p = pending[m.id]; delete pending[m.id];
        if (p) { if (m.error) p.reject(Object.assign(new Error(m.error), { code: m.code })); else p.resolve(m); }
      } else if (m.type === 'dirty') { window.__localDirty = true; emitState(); }
      else if (m.type === 'save') { persist(m.json); }
      else if (m.type === 'snapshot') {
        snapshotP = snapshotP.then(function () { return host.snapshot(m.tag, m.json); }).then(function () { /* เก็บสำเนาแล้ว */ }, function (err) {
          throw new Error('เก็บสำเนาไฟล์เดิมก่อนอัปเกรดไม่สำเร็จ จึงยังไม่บันทึกทับ: ' + ((err && err.message) || err));
        });
        snapshotP.catch(function () { /* แจ้งผ่าน persist */ });
      }
      else if (m.type === 'error') { saveFailMsg = m.message; emitState(); }
    };
    Promise.all([host.load(), (host.deviceId ? host.deviceId() : Promise.resolve(''))]).then(function (r) {
      return rawSend({ type: 'init', json: r[0], deviceId: r[1] });
    }).then(function () { readyResolve(); }, function (err) { readyReject(err); });
  }

  /* ---------------- google.script.run (ตัวแทน) ---------------- */
  function makeRun(ok, fail) {
    return {
      withSuccessHandler: function (f) { return makeRun(f, fail); },
      withFailureHandler: function (f) { return makeRun(ok, f); },
      apiCall: function (token, action, payload) {
        send({ type: 'call', action: action, payload: payload || {} }).then(function (m) { if (ok) ok(m.res); }, function (e) { if (fail) fail(e); });
      }
    };
  }
  window.google = { script: { run: makeRun(null, null) } };

  /* ---------------- ฟังก์ชันให้หน้า "สำรองข้อมูล" ---------------- */
  var isDesktop = host.kind === 'desktop';
  function notifyStatus() { try { window.dispatchEvent(new CustomEvent('sync-status-changed')); } catch (e) { /* ข้าม */ } }
  /** บันทึกผลสำรองต่อผู้ให้บริการ — เรียกหลังปลายทางยืนยันแล้วเท่านั้น */
  function mark(provider, ok, backupId, message) {
    return send({ type: 'sync.markBackup', provider: provider, ok: !!ok, backupId: backupId || '', message: message || '' });
  }
  function callApi(action, payload) {
    return send({ type: 'call', action: action, payload: payload || {} }).then(function (m) {
      var r = m.res;
      if (!r || !r.ok) throw Object.assign(new Error((r && r.message) || 'ทำรายการไม่สำเร็จ'), { code: r && r.code });
      return r.data;
    });
  }
  function flushAndWait() {   // รอจนข้อมูลค้างถูกเขียนลงที่เก็บแล้วจริง (สูงสุด 6 วินาที)
    return send({ type: 'flush' }).then(function () {
      return new Promise(function (resolve, reject) {
        var t0 = Date.now();
        (function wait() {
          if (saveFailMsg) reject(new Error('บันทึกข้อมูลลงเครื่องไม่สำเร็จ: ' + saveFailMsg));
          else if (!window.__localDirty) resolve();
          else if (Date.now() - t0 > 6000) reject(new Error('บันทึกข้อมูลลงเครื่องไม่ทันเวลา ลองอีกครั้ง'));
          else setTimeout(wait, 100);
        }());
      });
    });
  }

  window.localHost = {
    kind: host.kind,
    ready: ready,
    info: function () { return host.info(); },
    list: function () { return host.list(); },
    chooseDrive: function () { return host.chooseDrive(); },
    openFolder: function () { return host.openFolder(); },

    /** สำรองขึ้นที่เก็บ: แจ้งว่าสำเร็จเฉพาะที่ปลายทางยืนยันแล้ว แยกรายผู้ให้บริการ */
    backupNow: function () {
      return flushAndWait().then(function () { return send({ type: 'export' }); }).then(function (m) {
        return host.backupNow(m.json, m.backup_id).then(function (r) {
          var ps = [];
          if (isDesktop) {
            ps.push(mark('local', r.local !== false, m.backup_id, r.local === false ? 'เขียนไฟล์ในเครื่องไม่สำเร็จ' : ''));
            if (r.drive === true) ps.push(mark('drive', true, m.backup_id));
            else if (r.drive === 'branch') ps.push(mark('drive', false, m.backup_id, (r.driveNote || 'ไม่ได้ทับไฟล์บน Drive') + ' — เปิดไฟล์ในโฟลเดอร์ Drive ด้วย "เปิดไฟล์สำรอง" เพื่อตรวจ/รวมก่อน แล้วสำรองใหม่'));
            else if (r.drive === false) ps.push(mark('drive', false, m.backup_id, r.driveError || 'เขียนลงโฟลเดอร์ Google Drive ไม่สำเร็จ'));
          } else {
            ps.push(mark('export', !!r.downloaded, m.backup_id, r.downloaded ? '' : 'สั่งดาวน์โหลดไม่สำเร็จ'));
          }
          return Promise.all(ps).then(function () { notifyStatus(); return r; });
        }, function (err) {
          return mark(isDesktop ? 'local' : 'export', false, m.backup_id, (err && err.message) || 'สำรองไม่สำเร็จ').then(function () { notifyStatus(); throw err; }, function () { throw err; });
        });
      });
    },
    exportFile: function () {
      return flushAndWait().then(function () { return send({ type: 'export' }); }).then(function (m) {
        downloadText('ข้อมูลพัสดุ-' + stamp() + '.json', m.json);
        return mark('export', true, m.backup_id).then(function () { notifyStatus(); });
      });
    },

    /** ตรวจเปรียบเทียบไฟล์กับข้อมูลในเครื่อง (ยังไม่แตะข้อมูล) */
    planImport: function (text) { return send({ type: 'sync.analyze', json: text }).then(function (m) { return m.analysis; }); },
    /** กู้คืน (replace) หรือรวม (merge): เก็บสำเนาข้อมูลปัจจุบันถาวรให้สำเร็จก่อน ไม่งั้นไม่ทำอะไร */
    applyImport: function (text, action, opts) {
      var tag = action === 'merge' ? 'before-merge' : 'before-restore';
      return flushAndWait().then(function () { return send({ type: 'sync.prepare' }); }).then(function (m) {
        return host.snapshot(tag, m.json).then(null, function (err) {
          throw new Error('เก็บสำเนาข้อมูลปัจจุบันไม่สำเร็จ จึงยังไม่ดำเนินการ (ข้อมูลเดิมไม่เปลี่ยน): ' + ((err && err.message) || err));
        });
      }).then(function () {
        return send({ type: 'sync.apply', json: text, action: action, opts: opts || {}, snapshotDone: true });
      }).then(function (r) {
        // จำว่าเครื่องนี้ตรวจ/รวมข้อมูลฉบับนี้แล้ว (ใช้ตัดสินว่าสำรองทับไฟล์บน Drive ได้ไหม)
        try { var bid = JSON.parse(text).sync.backup_id; if (bid && host.seen) host.seen(bid); } catch (e) { /* ข้าม */ }
        return flushAndWait().then(function () { notifyStatus(); return r; });
      }, function (e) { notifyStatus(); throw e; });
    },
    /** เปิดไฟล์เป็น "ชุดข้อมูลที่สอง" แยกจากชุดเดิม (เฉพาะโปรแกรม Windows) แล้วโหลดหน้าใหม่ */
    openAsSecond: function (text) {
      if (!isDesktop || !host.switchSlot) return Promise.reject(new Error('ใช้ได้เฉพาะโปรแกรม Windows'));
      return flushAndWait().then(function () { return host.switchSlot('second', text); }).then(function () { location.reload(); });
    },
    switchSlot: function (to) {
      if (!isDesktop || !host.switchSlot) return Promise.reject(new Error('ใช้ได้เฉพาะโปรแกรม Windows'));
      return flushAndWait().then(function () { return host.switchSlot(to); }).then(function () { location.reload(); });
    },
    /** ส่งต่อไปเครื่องอื่น: สำรองขึ้น Drive ให้สำเร็จก่อน แล้วจึงจำว่าส่งต่อแล้ว */
    handoff: function () {
      if (!isDesktop) return Promise.reject(new Error('ใช้ได้เฉพาะโปรแกรม Windows'));
      return window.localHost.backupNow().then(function (r) {
        if (r.drive !== true) throw new Error(r.drive === 'branch' ? 'ส่งต่อไม่ได้: ' + r.driveNote : (r.driveError || 'ยังไม่ได้ตั้งโฟลเดอร์ Google Drive หรือเขียนไม่สำเร็จ'));
        return host.handoff(true).then(function () { window.__handoff = true; notifyStatus(); return r; });
      });
    },
    clearHandoff: function () { window.__handoff = false; notifyStatus(); return host.handoff ? host.handoff(false) : Promise.resolve(); },
    /** อ่านไฟล์สำรองจากรายการ (ได้ข้อความเฉยๆ ยังไม่ทับอะไร) */
    readBackup: function (name, where) { return host.restore(name, where); },   // name = rel จาก list()

    status: function () { return callApi('sync.status'); },
    conflicts: function (status) { return callApi('sync.conflicts', { status: status || '' }); },
    resolve: function (conflictId, resolution, choices, note) {
      return callApi('sync.resolve', { conflict_id: conflictId, resolution: resolution, choices: choices || null, note: note || '' })
        .then(function (r) { return flushAndWait().then(function () { notifyStatus(); return r; }); });
    },

    sampleLoad: function () { return send({ type: 'sampleLoad' }); },
    sampleClear: function () { return send({ type: 'sampleClear' }); },
    resetAll: function () { return send({ type: 'reset' }).then(function (r) { notifyStatus(); return r; }); },
    flush: function () { return send({ type: 'flush' }); },
    /** บันทึกและออก: รอเขียนข้อมูลเสร็จจริงก่อน แล้วค่อยปิด (ในเบราว์เซอร์ปิดแท็บเองไม่ได้) */
    saveAndExit: function () {
      return flushAndWait().then(function () { if (isDesktop && host.quit) return host.quit().then(function () { return { closed: true }; }); return { closed: false }; });
    }
  };

  /* ออกจากหน้า/ซ่อนหน้า: สั่งให้เขียนข้อมูลค้างทันที */
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && worker) worker.postMessage({ type: 'flush', id: ++seq }); });
  window.addEventListener('pagehide', function () { if (worker) worker.postMessage({ type: 'flush', id: ++seq }); });

  /* หน้าจอเริ่มทำงานช้าไม่ได้ ถ้า Worker พัง ให้แจ้งเป็นภาษาไทยแทนหน้าขาว */
  ready.catch(function (e) {
    document.addEventListener('DOMContentLoaded', function () {
      var r = document.getElementById('root');
      if (r) r.innerHTML = '<div class="page"><div class="card"><h2>เปิดโปรแกรมไม่สำเร็จ</h2><p>' + String((e && e.message) || e).replace(/[<&]/g, ' ') + '</p><p>ลองปิดแล้วเปิดใหม่ หากยังไม่หาย ให้ใช้ไฟล์สำรองล่าสุดกู้ข้อมูล</p></div></div>';
    });
  });

  /* โปรแกรม Windows: ก่อนปิดหน้าต่างให้เขียนข้อมูลที่ค้างให้เสร็จก่อน แล้วค่อยบอกให้ปิดได้ */
  if (window.desk && window.desk.onFlush) {
    window.desk.onFlush(function () {
      var done = function () { window.desk.flushDone(); };
      (worker ? send({ type: 'flush' }) : Promise.resolve()).then(function () {
        var t0 = Date.now();
        (function wait() { if (!window.__localDirty || Date.now() - t0 > 4000) done(); else setTimeout(wait, 100); }());
      }, done);
    });
  }

  if (isDesktop && host.info) host.info().then(function (i) { window.__slot = i.slot; window.__handoff = !!i.handoffAt; notifyStatus(); }, function () { /* ข้าม */ });
  startWorker();
}());

/**
 * desktop/gas-shim.js — ตัวแทนบริการ Google (Sheets/Properties/Cache/Lock/Utilities/Session) ที่รันในเครื่อง
 * ใช้ให้โค้ดฝั่งเซิร์ฟเวอร์เดิม (server/*.gs) ทำงานในโปรแกรมออฟไลน์ได้โดยไม่ต้องแก้ตรรกะ
 * ข้อมูลทั้งหมดอยู่ในหน่วยความจำเป็น "ชีต" และบันทึกลงไฟล์ผ่านตัวรับสัญญาณ onChange (ดู desktop/app-boot.js)
 *
 * ทำงานได้ทั้งใน Node (สำหรับทดสอบ) และเบราว์เซอร์/Electron
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GasShim = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- SHA-256 แบบซิงโครนัส (Utilities.computeDigest ของ Google เป็นซิงโครนัส) ----------
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) { c = 0x10000 + ((c - 0xd800) << 10) + (str.charCodeAt(++i) - 0xdc00); }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha256Bytes(bytes) {
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length, bitLen = l * 8;
    var m = bytes.slice(); m.push(0x80);
    while (m.length % 64 !== 56) m.push(0);
    for (var s = 7; s >= 0; s--) m.push(s >= 4 ? 0 : (bitLen >>> (s * 8)) & 255);
    var w = new Array(64);
    for (var off = 0; off < m.length; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = (m[off + i * 4] << 24) | (m[off + i * 4 + 1] << 16) | (m[off + i * 4 + 2] << 8) | m[off + i * 4 + 3];
      for (i = 16; i < 64; i++) {
        var a15 = w[i - 15], a2 = w[i - 2];
        var s0 = ((a15 >>> 7) | (a15 << 25)) ^ ((a15 >>> 18) | (a15 << 14)) ^ (a15 >>> 3);
        var s1 = ((a2 >>> 17) | (a2 << 15)) ^ ((a2 >>> 19) | (a2 << 13)) ^ (a2 >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var A = h[0], B = h[1], C = h[2], D = h[3], E = h[4], F = h[5], G = h[6], H = h[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7));
        var ch = (E & F) ^ (~E & G);
        var t1 = (H + S1 + ch + K[i] + w[i]) | 0;
        var S0 = ((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10));
        var maj = (A & B) ^ (A & C) ^ (B & C);
        var t2 = (S0 + maj) | 0;
        H = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0;
      }
      h[0] = (h[0] + A) | 0; h[1] = (h[1] + B) | 0; h[2] = (h[2] + C) | 0; h[3] = (h[3] + D) | 0;
      h[4] = (h[4] + E) | 0; h[5] = (h[5] + F) | 0; h[6] = (h[6] + G) | 0; h[7] = (h[7] + H) | 0;
    }
    var out = [];
    h.forEach(function (x) { out.push((x >> 24) & 255, (x >> 16) & 255, (x >> 8) & 255, x & 255); });
    return out.map(function (b) { return b > 127 ? b - 256 : b; });   // Google คืนเป็นไบต์มีเครื่องหมาย
  }

  function uuid() {
    var c = (typeof crypto !== 'undefined' && crypto) || (typeof require === 'function' ? require('crypto') : null);
    if (c && c.randomUUID) return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) {
      var r = Math.random() * 16 | 0; return (ch === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  // ---------- ชีต ----------
  function Range(sheet, r, c, nr, nc) { this.sheet = sheet; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  Range.prototype._check = function () {
    var s = this.sheet;
    if (this.r < 1 || this.c < 1 || this.nr < 1 || this.nc < 1) throw new Error('Range ไม่ถูกต้อง');
    if (this.r + this.nr - 1 > s.maxRows || this.c + this.nc - 1 > s.maxCols) {
      throw new Error('Range out of bounds: ' + s.name + ' r' + this.r + '+' + this.nr + ' c' + this.c + '+' + this.nc + ' (max ' + s.maxRows + 'x' + s.maxCols + ')');
    }
  };
  Range.prototype.getValues = function () {
    this._check();
    var out = [];
    for (var i = 0; i < this.nr; i++) {
      var row = [], src = this.sheet.data[this.r - 1 + i] || [];
      for (var j = 0; j < this.nc; j++) { var v = src[this.c - 1 + j]; row.push(v === undefined || v === null ? '' : v); }
      out.push(row);
    }
    return out;
  };
  Range.prototype.setValues = function (m) {
    this._check();
    if (m.length !== this.nr) throw new Error('setValues: จำนวนแถวไม่ตรง');
    for (var i = 0; i < m.length; i++) {
      if (m[i].length !== this.nc) throw new Error('setValues: จำนวนคอลัมน์ไม่ตรง');
      var rr = this.r - 1 + i;
      this.sheet.data[rr] = this.sheet.data[rr] || [];
      for (var j = 0; j < m[i].length; j++) this.sheet.data[rr][this.c - 1 + j] = m[i][j];
    }
    this.sheet.ss._dirty();
    return this;
  };
  Range.prototype.clearContent = function () {
    this._check();
    for (var i = 0; i < this.nr; i++) {
      var row = this.sheet.data[this.r - 1 + i];
      if (row) for (var j = 0; j < this.nc; j++) row[this.c - 1 + j] = '';
    }
    this.sheet.ss._dirty();
    return this;
  };
  ['setNotes', 'setNumberFormats', 'setNumberFormat', 'setDataValidation', 'setFontWeight', 'setBackground', 'setFontColor'].forEach(function (n) {
    Range.prototype[n] = function () { return this; };   // รูปแบบการแสดงผลของชีตไม่จำเป็นในโปรแกรมนี้
  });
  Range.prototype.getNumberFormats = function () {
    var out = []; for (var i = 0; i < this.nr; i++) { var row = []; for (var j = 0; j < this.nc; j++) row.push('General'); out.push(row); } return out;
  };

  function Sheet(ss, name) { this.ss = ss; this.name = name; this.data = []; this.maxRows = 1000; this.maxCols = 26; }
  Sheet.prototype.getName = function () { return this.name; };
  Sheet.prototype.getMaxRows = function () { return this.maxRows; };
  Sheet.prototype.getMaxColumns = function () { return this.maxCols; };
  Sheet.prototype.getLastRow = function () {
    for (var i = this.data.length - 1; i >= 0; i--) {
      var row = this.data[i] || [];
      for (var j = 0; j < row.length; j++) if (row[j] !== '' && row[j] !== undefined && row[j] !== null) return i + 1;
    }
    return 0;
  };
  Sheet.prototype.getLastColumn = function () {
    var max = 0;
    this.data.forEach(function (row) { (row || []).forEach(function (v, j) { if (v !== '' && v !== undefined && v !== null) max = Math.max(max, j + 1); }); });
    return max;
  };
  Sheet.prototype.insertRowsAfter = function (pos, n) { this.maxRows += n; };
  Sheet.prototype.insertColumnsAfter = function (pos, n) { this.maxCols += n; };
  Sheet.prototype.getRange = function (r, c, nr, nc) { return new Range(this, r, c, nr === undefined ? 1 : nr, nc === undefined ? 1 : nc); };
  ['setFrozenRows', 'setTabColor', 'setColumnWidth'].forEach(function (n) { Sheet.prototype[n] = function () { }; });
  Sheet.prototype.getProtections = function () { return []; };
  Sheet.prototype.protect = function () { var p = { setWarningOnly: function () { return p; }, setDescription: function () { return p; } }; return p; };

  function Spreadsheet(onDirty) {
    this.id = 'local-db'; this.sheets = [new Sheet(this, 'ชีต1')]; this._onDirty = onDirty || function () { };
  }
  Spreadsheet.prototype._dirty = function () { this._onDirty(); };
  Spreadsheet.prototype.getId = function () { return this.id; };
  Spreadsheet.prototype.getName = function () { return 'ฐานข้อมูลพัสดุ (ในเครื่อง)'; };
  Spreadsheet.prototype.getSheets = function () { return this.sheets.slice(); };
  Spreadsheet.prototype.getSheetByName = function (n) { for (var i = 0; i < this.sheets.length; i++) if (this.sheets[i].name === n) return this.sheets[i]; return null; };
  Spreadsheet.prototype.insertSheet = function (n) { var s = new Sheet(this, n); this.sheets.push(s); this._dirty(); return s; };
  Spreadsheet.prototype.deleteSheet = function (s) { this.sheets = this.sheets.filter(function (x) { return x !== s; }); this._dirty(); };

  // ---------- ตัวสร้างสภาพแวดล้อม ----------
  /**
   * @param {{onChange?:function, localEmail?:string}} opts
   * @return {{globals:Object, exportState:function, importState:function, isEmpty:function}}
   */
  function create(opts) {
    opts = opts || {};
    var changeCb = opts.onChange || function () { };
    var suspended = 0;
    var notify = function () { if (!suspended) changeCb(); };
    var ss = new Spreadsheet(notify);
    var props = {};
    var cache = {};
    var localEmail = opts.localEmail || 'local@localhost';

    var globals = {
      SpreadsheetApp: {
        getActiveSpreadsheet: function () { return ss; },
        openById: function () { return ss; },
        create: function () { return ss; },
        getUi: function () { throw new Error('no ui'); },
        newDataValidation: function () {
          var b = { requireValueInList: function () { return b; }, requireCheckbox: function () { return b; }, setAllowInvalid: function () { return b; }, setHelpText: function () { return b; }, build: function () { return {}; } };
          return b;
        },
        ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
      },
      PropertiesService: {
        getScriptProperties: function () {
          return {
            getProperty: function (k) { return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
            setProperty: function (k, v) { props[k] = String(v); notify(); },
            deleteProperty: function (k) { delete props[k]; notify(); }
          };
        }
      },
      LockService: { getScriptLock: function () { return { waitLock: function () { }, releaseLock: function () { } }; } },   // ผู้ใช้คนเดียว ไม่มีการแย่งกันเขียน
      CacheService: {
        getScriptCache: function () {
          return {
            get: function (k) { var e = cache[k]; if (!e) return null; if (e.exp <= Date.now()) { delete cache[k]; return null; } return e.v; },
            put: function (k, v, sec) { cache[k] = { v: String(v), exp: Date.now() + (sec || 600) * 1000 }; },
            putAll: function (o, sec) { Object.keys(o).forEach(function (k) { cache[k] = { v: String(o[k]), exp: Date.now() + (sec || 600) * 1000 }; }); },
            remove: function (k) { delete cache[k]; }
          };
        }
      },
      Session: {
        getActiveUser: function () { return { getEmail: function () { return localEmail; } }; },
        getEffectiveUser: function () { return { getEmail: function () { return localEmail; } }; }
      },
      Utilities: {
        getUuid: uuid,
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        Charset: { UTF_8: 'UTF_8' },
        computeDigest: function (alg, text) { return sha256Bytes(utf8Bytes(String(text))); },
        formatDate: function (date, tz, pattern) {
          var d = new Date(date.getTime() + 7 * 3600 * 1000);   // เวลาไทย (UTC+7) ตลอด
          var p = function (n, w) { return String(n).padStart(w || 2, '0'); };
          var map = { yyyy: p(d.getUTCFullYear(), 4), MM: p(d.getUTCMonth() + 1), dd: p(d.getUTCDate()), HH: p(d.getUTCHours()), mm: p(d.getUTCMinutes()), ss: p(d.getUTCSeconds()), XXX: '+07:00' };
          return pattern.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|XXX/g, function (m, lit) { return lit !== undefined ? lit : map[m]; });
        }
      },
      Logger: { log: function () { } }
    };

    return {
      globals: globals,
      spreadsheet: ss,
      /** รันงานหลายขั้นโดยไม่บันทึกทีละครั้ง แล้วบันทึกครั้งเดียวตอนจบ */
      batch: function (fn) { suspended++; try { return fn(); } finally { suspended--; if (!suspended) changeCb(); } },
      exportState: function () {
        return {
          format: 'school-procurement-local', version: 1, savedAt: new Date().toISOString(), props: JSON.parse(JSON.stringify(props)),
          sheets: ss.sheets.map(function (s) {
            var last = s.getLastRow();
            var data = [];
            for (var i = 0; i < last; i++) { var row = (s.data[i] || []).slice(); for (var j = 0; j < row.length; j++) if (row[j] === undefined) row[j] = ''; data.push(row); }
            return { name: s.name, maxRows: s.maxRows, maxCols: s.maxCols, data: data };
          })
        };
      },
      importState: function (state) {
        if (!state || state.format !== 'school-procurement-local' || !Array.isArray(state.sheets)) throw new Error('ไฟล์ข้อมูลไม่ถูกต้อง (ไม่ใช่ไฟล์ของโปรแกรมนี้)');
        suspended++;
        try {
          ss.sheets = state.sheets.map(function (x) { var s = new Sheet(ss, x.name); s.maxRows = x.maxRows; s.maxCols = x.maxCols; s.data = x.data; return s; });
          props = JSON.parse(JSON.stringify(state.props || {}));
          cache = {};
        } finally { suspended--; }
      },
      isEmpty: function () { return ss.sheets.length <= 1 && ss.sheets[0].getLastRow() === 0; },
      clearCache: function () { cache = {}; }
    };
  }

  return { create: create, sha256Bytes: sha256Bytes, utf8Bytes: utf8Bytes };
}));

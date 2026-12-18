/**
 * tests/mock.js — จำลอง Google Sheets / Lock / Properties / Cache / Mail ในหน่วยความจำ
 * ใช้ร่วมกันระหว่าง run-tests.js (Phase 2) และ phase3-tests.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const SERVER = path.join(__dirname, '..', 'server');
const BASE_FILES = ['Util.gs', 'Schema.gs', 'SeedData.gs', 'DbLite.gs', 'Sequence.gs', 'Setup.gs'];
const ALL_FILES = ['Util.gs', 'Schema.gs', 'SeedData.gs', 'DbLite.gs', 'Sequence.gs', 'Db.gs', 'SyncMeta.gs', 'Sync.gs', 'Setup.gs',
  'Authz.gs', 'Auth.gs', 'Budget.gs', 'Files.gs', 'Cases.gs', 'CaseWork.gs', 'Thai.gs', 'Template.gs', 'DocContext.gs', 'DefaultTemplates.gs', 'Docs.gs', 'Receiving.gs', 'Inventory.gs', 'Reports.gs', 'Resources.gs', 'Dashboard.gs', 'Api.gs', 'Code.gs'];

// ---------------------------------------------------------------- mock Google APIs
class MockRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  _check() {
    const s = this.sheet;
    if (this.r < 1 || this.c < 1 || this.nr < 1 || this.nc < 1) throw new Error('Range ไม่ถูกต้อง');
    if (this.r + this.nr - 1 > s.maxRows || this.c + this.nc - 1 > s.maxCols) {
      throw new Error(`Range out of bounds: ${s.name} r${this.r}+${this.nr} c${this.c}+${this.nc} (max ${s.maxRows}x${s.maxCols})`);
    }
  }
  getValues() {
    this._check();
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j];
        row.push(v === undefined ? '' : v);
      }
      out.push(row);
    }
    return out;
  }
  setValues(m) {
    this._check();
    assert.strictEqual(m.length, this.nr, 'setValues: จำนวนแถวไม่ตรง');
    m.forEach((row, i) => {
      assert.strictEqual(row.length, this.nc, 'setValues: จำนวนคอลัมน์ไม่ตรง');
      const rr = this.r - 1 + i;
      this.sheet.data[rr] = this.sheet.data[rr] || [];
      row.forEach((v, j) => { this.sheet.data[rr][this.c - 1 + j] = v; });
    });
    return this;
  }
  setNotes(m) { this._check(); this.sheet.notes.push({ r: this.r, c: this.c, m }); return this; }
  getNumberFormats() {
    this._check();
    const out = [];
    for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sheet.formats[this.c + j] || 'General'); out.push(row); }
    return out;
  }
  setNumberFormats(m) {
    this._check();
    assert.strictEqual(m.length, this.nr); this.sheet.formatCalls = (this.sheet.formatCalls || 0) + 1;
    for (let j = 0; j < this.nc; j++) this.sheet.formats[this.c + j] = m[0][j];
    return this;
  }
  setNumberFormat(f) { this._check(); for (let j = 0; j < this.nc; j++) this.sheet.formats[this.c + j] = f; return this; }
  setDataValidation(rule) {
    this._check();
    for (let j = 0; j < this.nc; j++) this.sheet.validations[this.c + j] = rule;
    // พฤติกรรมจริงของ Google Sheets: ช่องว่างที่ตั้งเป็นกล่องกาเครื่องหมายจะกลายเป็น FALSE (ทำให้ getLastRow() นับถึงท้ายชีต)
    if (rule && rule.kind === 'checkbox') {
      for (let i = 0; i < this.nr; i++) {
        const rr = this.r - 1 + i;
        this.sheet.data[rr] = this.sheet.data[rr] || [];
        for (let j = 0; j < this.nc; j++) {
          const v = this.sheet.data[rr][this.c - 1 + j];
          if (v === undefined || v === '' || v === null) this.sheet.data[rr][this.c - 1 + j] = false;
        }
      }
    }
    return this;
  }
  clearContent() {
    this._check();
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.data[this.r - 1 + i];
      if (row) for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = '';
    }
    return this;
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
}

class MockSheet {
  constructor(name) {
    this.name = name; this.data = []; this.maxRows = 1000; this.maxCols = 26;
    this.notes = []; this.formats = {}; this.validations = {}; this.protections = []; this.frozen = 0; this.widths = {};
  }
  getName() { return this.name; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some(v => v !== '' && v !== undefined)) return i + 1;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    this.data.forEach(row => (row || []).forEach((v, j) => { if (v !== '' && v !== undefined) max = Math.max(max, j + 1); }));
    return max;
  }
  insertRowsAfter(pos, n) { this.maxRows += n; }
  insertColumnsAfter(pos, n) { assert(pos <= this.maxCols); this.maxCols += n; }
  getRange(r, c, nr = 1, nc = 1) { return new MockRange(this, r, c, nr, nc); }
  setFrozenRows(n) { this.frozen = n; }
  setTabColor() {}
  setColumnWidth(c, w) { this.widths[c] = w; }
  getProtections() { return this.protections; }
  protect() {
    const p = { warning: false, desc: '', setWarningOnly(v) { this.warning = v; return this; }, setDescription(d) { this.desc = d; return this; } };
    this.protections.push(p); return p;
  }
}

class MockSpreadsheet {
  constructor() { this.sheets = [new MockSheet('ชีต1')]; this.id = 'mock-ss-id'; }
  getId() { return this.id; }
  getName() { return 'ฐานข้อมูลพัสดุ'; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  insertSheet(n) { const s = new MockSheet(n); this.sheets.push(s); return s; }
  deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
}

function buildContext(opts = {}) {
  const ss = new MockSpreadsheet();
  const props = {};
  let lockHeld = false;
  const ctx = {
    console, Logger: { log() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => (opts.noActive ? null : ss),
      openById: () => ss,
      create: () => ss,
      getUi: () => { throw new Error('no ui'); },
      newDataValidation: () => {
        const b = { kind: null, list: null, allowInvalid: true };
        b.requireValueInList = (l) => { b.kind = 'list'; b.list = l; return b; };
        b.requireCheckbox = () => { b.kind = 'checkbox'; return b; };
        b.setAllowInvalid = (v) => { b.allowInvalid = v; return b; };
        b.setHelpText = () => b;
        b.build = () => ({ kind: b.kind, list: b.list, allowInvalid: b.allowInvalid });
        return b;
      },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
    LockService: {
      getScriptLock: () => ({
        waitLock() { if (lockHeld) throw new Error('Lock ถูกขอซ้อน (re-entrant)'); lockHeld = true; },
        releaseLock() { lockHeld = false; }
      })
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => opts.email === undefined ? 'Owner@School.example' : opts.email }),
      getEffectiveUser: () => ({ getEmail: () => 'owner@school.example' })
    },
    Utilities: {
      formatDate(date, tz, pattern) {
        assert.strictEqual(tz, 'Asia/Bangkok');
        const d = new Date(date.getTime() + 7 * 3600 * 1000);
        const p = (n, w = 2) => String(n).padStart(w, '0');
        const map = { yyyy: p(d.getUTCFullYear(), 4), MM: p(d.getUTCMonth() + 1), dd: p(d.getUTCDate()),
          HH: p(d.getUTCHours()), mm: p(d.getUTCMinutes()), ss: p(d.getUTCSeconds()), XXX: '+07:00' };
        return pattern.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|XXX/g, (m, lit) => (lit !== undefined ? lit : map[m]));
      }
    }
  };
  // นาฬิกาที่เลื่อนเวลาได้ (ทดสอบหมดอายุ)
  ctx.__offsetMs = 0;
  const RealDate = Date;
  ctx.Date = class extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now() + ctx.__offsetMs); else super(...a); }
    static now() { return RealDate.now() + ctx.__offsetMs; }
  };
  const cacheStore = new Map();
  ctx.__cache = cacheStore;
  ctx.CacheService = { getScriptCache: () => ({
    get(k) { const e = cacheStore.get(k); if (!e) return null; if (e.exp <= RealDate.now() + ctx.__offsetMs) { cacheStore.delete(k); return null; } return e.v; },
    put(k, v, sec) { assert(sec <= 21600, 'Cache TTL เกิน 6 ชั่วโมง'); assert(String(v).length <= 100 * 1024, 'ค่าในแคชเกิน 100 KB'); assert(String(k).length <= 250, 'คีย์แคชยาวเกิน'); cacheStore.set(k, { v: String(v), exp: RealDate.now() + ctx.__offsetMs + (sec || 600) * 1000 }); },
    putAll(obj, sec) { Object.keys(obj).forEach(k => ctx.CacheService.getScriptCache().put(k, obj[k], sec)); },
    remove(k) { cacheStore.delete(k); }
  }) };
  ctx.__mails = [];
  ctx.MailApp = {
    getRemainingDailyQuota: () => (opts.mailQuota === undefined ? 100 : opts.mailQuota),
    sendEmail(m) { ctx.__mails.push(m); }
  };
  ctx.Utilities.getUuid = () => crypto.randomUUID();
  ctx.Utilities.DigestAlgorithm = { SHA_256: 'SHA_256' };
  ctx.Utilities.Charset = { UTF_8: 'UTF_8' };
  ctx.Utilities.computeDigest = (alg, text) => Array.from(crypto.createHash('sha256').update(String(text), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b));

  // ---- Google Drive จำลอง ----
  ctx.__drive = { files: new Map(), folders: new Map(), seq: 0 };
  const D = ctx.__drive;
  const mkFile = (name, blob, parent) => {
    const id = 'file-' + (++D.seq);
    const f = {
      id, name, trashed: false, created: new RealDate(RealDate.now() + ctx.__offsetMs + D.seq), parent, blob,
      getId: () => id, getName: () => f.name, setName: (n) => { f.name = n; return f; }, isTrashed: () => f.trashed,
      setTrashed: (v) => { f.trashed = v; return f; }, getUrl: () => 'https://drive.example/' + id,
      getDateCreated: () => f.created, getBlob: () => f.blob,
      makeCopy: (n, folder) => mkFile(n, f.blob, folder || f.parent)
    };
    D.files.set(id, f);
    return f;
  };
  const mkFolder = (name, parent) => {
    const id = 'folder-' + (++D.seq);
    const fo = {
      id, name, trashed: false, parent,
      getId: () => id, isTrashed: () => fo.trashed, getUrl: () => 'https://drive.example/' + id,
      createFolder: (n) => mkFolder(n, fo),
      getFoldersByName: (n) => { const a = [...D.folders.values()].filter(x => x.parent === fo && x.name === n && !x.trashed); let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; },
      createFile: (blob) => mkFile(blob.getName(), blob, fo),
      getFiles: () => { const a = [...D.files.values()].filter(x => x.parent === fo); let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; }
    };
    D.folders.set(id, fo);
    return fo;
  };
  ctx.DriveApp = {
    createFolder: (n) => mkFolder(n, null),
    getFolderById: (id) => { const f = D.folders.get(id); if (!f) throw new Error('ไม่พบโฟลเดอร์'); return f; },
    getFileById: (id) => {
      if (id === ss.getId()) return D.ssFile || (D.ssFile = Object.assign(mkFile('ฐานข้อมูลพัสดุ', { getBytes: () => [], getContentType: () => 'application/vnd.google-apps.spreadsheet', getName: () => 'db' }, null), {}));
      const f = D.files.get(id); if (!f) throw new Error('ไม่พบไฟล์'); return f;
    }
  };
  ctx.Utilities.base64Decode = (s) => Array.from(Buffer.from(s, 'base64')).map(b => (b > 127 ? b - 256 : b));
  ctx.Utilities.base64Encode = (bytes) => Buffer.from(bytes.map(b => b & 255)).toString('base64');
  ctx.Utilities.newBlob = (bytes, mime, name) => ({ getBytes: () => bytes, getContentType: () => mime, getName: () => name });
  vm.createContext(ctx);
  const code = (opts.files || BASE_FILES).map(f => fs.readFileSync(path.join(SERVER, f), 'utf8')).join('\n;\n');
  vm.runInContext(code, ctx, { filename: 'server-bundle.gs' });
  ctx.__ss = ss;
  ctx.__props = props;
  ctx.__run = (src) => vm.runInContext(src, ctx);
  return ctx;
}


module.exports = { buildContext, BASE_FILES, ALL_FILES, SERVER };

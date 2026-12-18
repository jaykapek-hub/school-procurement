/**
 * Auth.gs  (server/Auth.gs)
 * เข้าสู่ระบบด้วยชื่อผู้ใช้ + รหัสผ่าน (ผู้ดูแลระบบเป็นผู้กำหนดบัญชี)
 * Phase 3 (แก้ไขเป็นชื่อผู้ใช้/รหัสผ่าน แทน OTP ทางอีเมล)
 *
 * ความปลอดภัย
 *  - เก็บเฉพาะค่าแฮชของรหัสผ่าน (SHA-256 วนซ้ำ + ค่าสุ่มรายบัญชี + ค่าลับของระบบใน Script Properties)
 *    รูปแบบ  v1$<รอบ>$<salt>$<hash>  ปรับจำนวนรอบภายหลังได้โดยไม่กระทบรหัสเดิม
 *  - ไม่มีใครดูรหัสผ่านได้ (รวมถึงผู้ดูแลระบบ) ทำได้แค่ "รีเซ็ต" และผู้ใช้ต้องตั้งรหัสใหม่เองทันที
 *  - ใส่ผิด 5 ครั้ง ล็อกบัญชีนั้นชั่วคราว 15 นาที (นับก่อนตรวจรหัส กันการยิงพร้อมกัน)
 *  - ข้อความผิดพลาดเหมือนกันทุกกรณี ไม่บอกว่าชื่อผู้ใช้มีในระบบหรือไม่
 *  - รหัสผ่านไม่ลง Audit Log และไม่ถูกส่งกลับไปหน้าเว็บ
 *  - เปลี่ยน/รีเซ็ตรหัสผ่านแล้ว เซสชันเก่าของบัญชีนั้นใช้ไม่ได้ทันที
 *  - Session Token สุ่ม 256 บิต เก็บเฉพาะค่าแฮชใน Cache ฝั่งเซิร์ฟเวอร์ อายุ 6 ชั่วโมง (รวมไม่เกิน 12 ชั่วโมง)
 *  - เปลี่ยนบทบาท/ปิดบัญชีแล้วมีผลทันทีในการเรียกถัดไป (ตรวจสิทธิ์สดทุกครั้ง)
 */

var LOGIN_MAX_FAILS = 5;
var LOGIN_LOCK_SEC = 900;
var PASSWORD_HASH_ITERATIONS = 2000;
var PASSWORD_MIN_LEN = 8;
var PASSWORD_MIN_LEN_ADMIN = 12;
var PASSWORD_MAX_LEN = 128;
var SESSION_TTL_SEC = 21600;
var SESSION_MAX_AGE_SEC = 43200;
var SESSION_REFRESH_AFTER_SEC = 3600;
var USERNAME_RE_ = /^[a-z0-9][a-z0-9._-]{2,29}$/;
var COMMON_PASSWORDS_ = ['12345678', '123456789', '1234567890', 'password', 'password1', 'passw0rd', 'qwertyui', 'qwerty123',
  '11111111', '00000000', 'abcd1234', 'iloveyou', 'admin123', 'school123', 'welcome1', 'letmein1'];
var TEMP_PW_ALPHABET_ = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
var GENERIC_LOGIN_FAIL_ = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';

function authCache_() { return CacheService.getScriptCache(); }

/** ค่าลับของระบบสำหรับแฮช (สร้างครั้งแรกแล้วเก็บใน Script Properties) */
function authSalt_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('AUTH_SALT');
  if (!s) { s = randomToken_(); props.setProperty('AUTH_SALT', s); }
  return s;
}

function normalizeEmail_(email) { return String(email === null || email === undefined ? '' : email).trim().toLowerCase(); }

function validEmailFormat_(e) { return e.length <= 254 && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e); }

function normalizeUsername_(u) { return String(u === null || u === undefined ? '' : u).trim().toLowerCase(); }

/** เทียบสตริงแบบไม่หยุดเมื่อเจอตัวอักษรแรกที่ต่าง */
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// ---------- รหัสผ่าน ----------

function stretchHash_(password, salt, iter) {
  var pepper = authSalt_();
  var h = sha256Hex_(pepper + '|' + salt + '|' + password);
  for (var i = 1; i < iter; i++) h = sha256Hex_(h + '|' + salt);
  return h;
}

/** สร้างข้อความแฮชสำหรับเก็บในชีต */
function passwordHashCreate_(password) {
  var salt = randomToken_().substring(0, 24);
  return 'v1$' + PASSWORD_HASH_ITERATIONS + '$' + salt + '$' + stretchHash_(password, salt, PASSWORD_HASH_ITERATIONS);
}

function passwordVerify_(password, stored) {
  var parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  var iter = Number(parts[1]);
  if (!(iter >= 1 && iter <= 100000)) return false;
  return safeEqual_(stretchHash_(password, parts[2], iter), parts[3]);
}

/** ตรวจรูปแบบชื่อผู้ใช้ (คืนข้อความปัญหา หรือ '' ถ้าใช้ได้) */
function usernameProblem_(username) {
  if (!USERNAME_RE_.test(username)) return 'ชื่อผู้ใช้ต้องยาว 3–30 ตัว ใช้ได้เฉพาะ a-z 0-9 . _ - และขึ้นต้นด้วยตัวอักษรหรือตัวเลข';
  return '';
}

/** ตรวจนโยบายรหัสผ่าน (คืนข้อความปัญหา หรือ '' ถ้าใช้ได้) */
function passwordProblem_(password, username, email, isAdmin) {
  if (typeof password !== 'string') return 'กรุณากรอกรหัสผ่าน';
  var min = isAdmin ? PASSWORD_MIN_LEN_ADMIN : PASSWORD_MIN_LEN;
  if (password.length < min) return 'รหัสผ่านต้องยาวอย่างน้อย ' + min + ' ตัวอักษร' + (isAdmin ? ' (บัญชีผู้ดูแลระบบ)' : '');
  if (password.length > PASSWORD_MAX_LEN) return 'รหัสผ่านยาวเกิน ' + PASSWORD_MAX_LEN + ' ตัวอักษร';
  if (!password.trim()) return 'รหัสผ่านต้องไม่ใช่ช่องว่างล้วน';
  var low = password.toLowerCase();
  if (COMMON_PASSWORDS_.indexOf(low) >= 0) return 'รหัสผ่านนี้เดาง่ายเกินไป กรุณาเลือกรหัสอื่น';
  if (/^(.)\1+$/.test(password)) return 'รหัสผ่านต้องไม่ใช่ตัวอักษรเดียวซ้ำกัน';
  var local = String(email || '').split('@')[0].toLowerCase();
  if ((username && low === username) || (local && low === local) || (email && low === String(email).toLowerCase())) {
    return 'รหัสผ่านต้องไม่เหมือนชื่อผู้ใช้หรืออีเมล';
  }
  return '';
}

/** รหัสชั่วคราวแบบสุ่ม (ไม่มีตัวอักษรที่สับสนง่าย) ประกอบด้วยพิมพ์ใหญ่ พิมพ์เล็ก และตัวเลข */
function generateTempPassword_(len) {
  len = len || 12;
  for (var tries = 0; tries < 50; tries++) {
    var p = randomChars_(TEMP_PW_ALPHABET_, len);
    if (/[A-Z]/.test(p) && /[a-z]/.test(p) && /[2-9]/.test(p)) return p;
  }
  return randomChars_(TEMP_PW_ALPHABET_, len) + 'a2K';
}

/**
 * ตั้งรหัสผ่านให้ผู้ใช้ (ใช้ร่วมกันทุกกรณี: ตั้งครั้งแรก รีเซ็ต เปลี่ยนเอง เมนูสเปรดชีต)
 * opts: { mustChange: bool, note: ข้อความ Audit }
 * ทำงานใน dbRun_ จึงล็อกและเขียน Audit ให้ (ค่ารหัสถูกปิดบังใน Audit)
 */
function userSetPassword_(email, password, opts) {
  opts = opts || {};
  return dbRun_(function () {
    var u = dbGet_('Users', email);
    if (!u) throw appError_('NOT_FOUND', 'ไม่พบผู้ใช้');
    var problem = passwordProblem_(password, u.username, u.user_id, u.role_id === 'R_ADMIN');
    if (problem) throw appError_('VALIDATION', problem);
    var now = nowIso_();
    dbUpdate_('Users', email, {
      password_hash: passwordHashCreate_(password),
      password_changed_at: now,
      must_change_password: !!opts.mustChange
    }, { note: opts.note || 'ตั้งรหัสผ่าน' });
    authCache_().remove(loginFailKey_(u.username));
    return { changedAt: now };
  });
}

// ---------- เข้าสู่ระบบ ----------

function loginFailKey_(username) { return 'lgf:' + sha256Hex_(normalizeUsername_(username)); }

/** นับความพยายามก่อนตรวจรหัส (ใต้ล็อก) — คืนจำนวนครั้งที่นับแล้ว หรือ throw ถ้าถูกล็อก */
function loginCountAttempt_(username) {
  var cache = authCache_();
  var key = loginFailKey_(username);
  var lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw appError_('BUSY', 'ระบบไม่ว่าง กรุณาลองใหม่'); }
  try {
    var n = Number(cache.get(key) || 0);
    if (n >= LOGIN_MAX_FAILS) throw appError_('RATE_LIMIT', 'ใส่รหัสผิดหลายครั้ง บัญชีนี้ถูกล็อกชั่วคราว กรุณารอประมาณ 15 นาที หรือให้ผู้ดูแลระบบรีเซ็ตรหัสให้');
    cache.put(key, String(n + 1), LOGIN_LOCK_SEC);
    return n + 1;
  } finally {
    lock.releaseLock();
  }
}

function authFindByUsername_(username) {
  if (!username) return null;
  var found = dbList_('Users', { where: function (u) { return normalizeUsername_(u.username) === username; } });
  return found.length ? found[0] : null;
}

function authLogin_(usernameInput, passwordInput) {
  var username = normalizeUsername_(usernameInput);
  var password = typeof passwordInput === 'string' ? passwordInput : '';
  if (!username || !password) throw appError_('VALIDATION', 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
  if (username.length > 60 || password.length > PASSWORD_MAX_LEN) throw appError_('AUTH', GENERIC_LOGIN_FAIL_);

  loginCountAttempt_(username);

  var user = authFindByUsername_(username);
  var okPw;
  if (user && toBool_(user.is_active) && !isBlank_(user.password_hash)) {
    okPw = passwordVerify_(password, user.password_hash);
  } else {
    stretchHash_(password, 'dummy-salt-for-timing', PASSWORD_HASH_ITERATIONS); // ใช้เวลาใกล้เคียงกัน
    okPw = false;
  }

  var ssAudit = getDbSpreadsheet_();
  if (!okPw) {
    if (user) { setActor_(user.user_id); appendAudit_(ssAudit, 'LOGIN', 'Users', user.user_id, null, null, 'เข้าสู่ระบบไม่สำเร็จ'); setActor_(null); }
    throw appError_('AUTH', GENERIC_LOGIN_FAIL_);
  }

  authCache_().remove(loginFailKey_(username));
  var email = user.user_id;
  var ctx = buildAuthCtx_(email);
  var token = sessionCreate_(email, pwVersion_(user));
  var pack = dbLoad_('Users');
  var sheet = dbSheet_('Users');
  updateRowFields_(sheet, pack.headers, ctx.user._row, { last_login_at: nowIso_() });
  dbInvalidate_('Users');
  setActor_(email);
  appendAudit_(ssAudit, 'LOGIN', 'Users', email, null, null, 'เข้าสู่ระบบสำเร็จ');
  return { token: token, ctx: ctx };
}

/** ผู้ใช้เปลี่ยนรหัสผ่านของตนเอง (ต้องรู้รหัสเดิม) → ออก Session ใหม่ */
function authChangePassword_(ctx, token, oldPassword, newPassword) {
  var u = ctx.user;
  if (typeof oldPassword !== 'string' || typeof newPassword !== 'string' || !oldPassword) throw appError_('VALIDATION', 'กรุณากรอกรหัสผ่านเดิมและรหัสผ่านใหม่');
  loginCountAttempt_(u.username || u.user_id);
  if (!passwordVerify_(oldPassword, u.password_hash)) throw appError_('AUTH_PASSWORD', 'รหัสผ่านเดิมไม่ถูกต้อง');
  if (oldPassword === newPassword) throw appError_('VALIDATION', 'รหัสผ่านใหม่ต้องไม่เหมือนรหัสเดิม');
  userSetPassword_(u.user_id, newPassword, { mustChange: false, note: 'เปลี่ยนรหัสผ่านด้วยตนเอง' });
  authLogout_(token);
  dbInvalidate_('Users');
  var fresh = buildAuthCtx_(u.user_id);
  return { token: sessionCreate_(u.user_id, pwVersion_(fresh.user)), ctx: fresh };
}

/** ผู้ดูแลระบบรีเซ็ตรหัสผ่านให้ผู้อื่น — คืนรหัสชั่วคราวเฉพาะกรณีระบบสุ่มให้ (แสดงครั้งเดียว) */
function authAdminResetPassword_(ctx, userId, password) {
  requireCan_(ctx, 'users', 'edit');
  var id = normalizeEmail_(userId);
  var target = dbGet_('Users', id);
  if (!target) throw appError_('NOT_FOUND', 'ไม่พบผู้ใช้');
  if (target.user_id === ctx.email) throw appError_('RULE', 'เปลี่ยนรหัสผ่านของตนเองที่เมนูชื่อผู้ใช้ด้านขวาบน > เปลี่ยนรหัสผ่าน');
  if (target.role_id === 'R_ADMIN' && ctx.roleId !== 'R_ADMIN') throw appError_('FORBIDDEN', 'เฉพาะผู้ดูแลระบบเท่านั้นที่รีเซ็ตรหัสผู้ดูแลระบบได้');
  if (isBlank_(target.username)) throw appError_('RULE', 'ผู้ใช้นี้ยังไม่มีชื่อผู้ใช้ กรุณาตั้งชื่อผู้ใช้ก่อน');
  var generated = isBlank_(password);
  var pw = generated ? generateTempPassword_(target.role_id === 'R_ADMIN' ? 14 : 12) : String(password);
  userSetPassword_(target.user_id, pw, { mustChange: true, note: 'ผู้ดูแลระบบรีเซ็ตรหัสผ่าน (ผู้ใช้ต้องตั้งรหัสใหม่เมื่อเข้าครั้งถัดไป)' });
  return { user_id: target.user_id, username: target.username, tempPassword: generated ? pw : null };
}

function sessionKey_(token) { return 'sess:' + sha256Hex_(token); }

/** เวอร์ชันรหัสผ่านของบัญชี: เปลี่ยนทุกครั้งที่ตั้งรหัสใหม่ (อิงแฮชที่มีค่าสุ่มเฉพาะครั้ง ไม่ใช่เวลา) */
function pwVersion_(user) {
  return isBlank_(user.password_hash) ? '' : sha256Hex_(String(user.password_hash)).substring(0, 16);
}

function sessionCreate_(email, pwVersion) {
  var token = randomToken_();
  authCache_().put(sessionKey_(token), JSON.stringify({ e: email, v: String(pwVersion || ''), c: Date.now(), r: Date.now() }), SESSION_TTL_SEC);
  return token;
}

/** ตรวจ Session → คืนบริบทผู้ใช้ (สิทธิ์สดจากชีต) หรือ throw AUTH */
function authSession_(token) {
  var expired = function () { return appError_('AUTH', 'หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่', { reason: 'EXPIRED' }); };
  if (!token || typeof token !== 'string' || token.length < 32 || token.length > 200) throw expired();
  var cache = authCache_();
  var raw = cache.get(sessionKey_(token));
  if (!raw) throw expired();
  var s = JSON.parse(raw);
  var now = Date.now();
  if (now - s.c > SESSION_MAX_AGE_SEC * 1000) { cache.remove(sessionKey_(token)); throw expired(); }
  if (now - s.r > SESSION_REFRESH_AFTER_SEC * 1000) {
    s.r = now;
    cache.put(sessionKey_(token), JSON.stringify(s), SESSION_TTL_SEC);
  }
  var ctx;
  try {
    ctx = buildAuthCtx_(s.e);
  } catch (e) {
    cache.remove(sessionKey_(token));
    throw e;
  }
  // เปลี่ยน/รีเซ็ตรหัสผ่านแล้ว เซสชันที่ออกก่อนหน้าใช้ไม่ได้
  if (String(s.v || '') !== pwVersion_(ctx.user)) {
    cache.remove(sessionKey_(token));
    throw expired();
  }
  return ctx;
}

function authLogout_(token) {
  if (token && typeof token === 'string') authCache_().remove(sessionKey_(token));
  return { loggedOut: true };
}

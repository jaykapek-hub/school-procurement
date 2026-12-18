/**
 * Authz.gs  (server/Authz.gs)
 * สิทธิ์การใช้งานตามบทบาท — อ่านจากตาราง Permissions ทุกครั้งที่เรียก (แก้สิทธิ์แล้วมีผลทันที)
 * Phase 3: ระบบพื้นฐาน
 *
 * หลักการ: สิทธิ์ตรวจที่ "ฝั่งเซิร์ฟเวอร์" เท่านั้น การซ่อนปุ่มในหน้าเว็บเป็นเพียงความสะดวก ไม่ใช่การป้องกัน
 */

/** ตาราง → โมดูลสิทธิ์ที่ใช้ตรวจ */
var TABLE_MODULE_ = {
  Schools: 'settings', Signatories: 'settings', Settings: 'settings', ProcurementMethods: 'settings', ApprovalFlows: 'settings',
  DocSequences: 'settings', DocTypes: 'settings',
  Roles: 'users', Users: 'users', Permissions: 'users',
  FiscalYears: 'budget', BudgetSources: 'budget', Projects: 'budget', Activities: 'budget', BudgetTransactions: 'budget',
  Vendors: 'vendors', VendorBank: 'vendor_bank',
  DocTemplates: 'templates', AuditLog: 'audit',
  StockItems: 'stock', StockMoves: 'stock', Assets: 'assets', AssetChecks: 'assets'
};

var PERM_ACTIONS_ = ['view', 'add', 'edit', 'delete', 'approve', 'print'];

/**
 * สร้างบริบทผู้ใช้จากอีเมล (ต้องเป็นผู้ใช้ที่ใช้งานอยู่และยังไม่ถูกลบ)
 * @return {{email, user, roleId, roleName, perms, duties}}
 */
function buildAuthCtx_(email) {
  var em = String(email || '').trim().toLowerCase();
  var user = dbGet_('Users', em);
  if (!user || !toBool_(user.is_active)) throw appError_('AUTH', 'บัญชีนี้ไม่ได้รับอนุญาตให้ใช้งาน', { reason: 'INACTIVE' });
  var role = dbGet_('Roles', user.role_id);
  if (!role) throw appError_('AUTH', 'บัญชีนี้ยังไม่ได้กำหนดบทบาท กรุณาติดต่อผู้ดูแลระบบ', { reason: 'NO_ROLE' });
  var perms = {};
  dbList_('Permissions', { where: function (p) { return p.role_id === user.role_id; } }).forEach(function (p) {
    perms[p.module] = {
      view: toBool_(p.can_view), add: toBool_(p.can_add), edit: toBool_(p.can_edit),
      'delete': toBool_(p.can_delete), approve: toBool_(p.can_approve), print: toBool_(p.can_print),
      scope: p.scope || 'ALL'
    };
  });
  return {
    email: em, user: user, roleId: user.role_id, roleName: role.name_th, perms: perms,
    duties: String(user.duty_codes || '').split(',').map(function (d) { return d.trim(); }).filter(function (d) { return d; })
  };
}

/** มีสิทธิ์ action ในโมดูลนี้หรือไม่ */
function can_(ctx, module, action) {
  if (PERM_ACTIONS_.indexOf(action) < 0) throw new Error('action สิทธิ์ไม่ถูกต้อง: ' + action);
  var p = ctx.perms[module];
  return !!(p && p[action]);
}

/** ตรวจสิทธิ์ ถ้าไม่มีให้ throw FORBIDDEN */
function requireCan_(ctx, module, action) {
  if (!can_(ctx, module, action)) {
    var names = { view: 'ดู', add: 'เพิ่ม', edit: 'แก้ไข', 'delete': 'ลบ', approve: 'อนุมัติ', print: 'พิมพ์' };
    throw appError_('FORBIDDEN', 'คุณไม่มีสิทธิ์' + names[action] + 'ข้อมูลในส่วนนี้');
  }
}

/** ขอบเขตข้อมูล ALL | OWN | COMMITTEE (ไม่มีสิทธิ์ดู = null) */
function scopeOf_(ctx, module) {
  var p = ctx.perms[module];
  return p && p.view ? p.scope : null;
}

/** สรุปสิทธิ์สำหรับส่งให้หน้าเว็บใช้ซ่อน/แสดงปุ่ม */
function permsForClient_(ctx) {
  var out = {};
  Object.keys(ctx.perms).forEach(function (m) { out[m] = ctx.perms[m]; });
  return out;
}

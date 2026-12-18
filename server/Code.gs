/**
 * Code.gs  (server/Code.gs)
 * จุดเข้าของเว็บแอป (doGet) — ให้บริการหน้าเว็บ index.html
 * Phase 3: ระบบพื้นฐาน
 *
 * การ Deploy: Deploy > New deployment > Web app
 *   Execute as: Me (เจ้าของระบบ)   Who has access: Anyone
 * หมายเหตุ: ตั้งเป็น "Anyone" เพราะผู้ใช้เป็น Gmail ส่วนตัว การยืนยันตัวตนทำโดยชื่อผู้ใช้+รหัสผ่านใน Auth.gs
 * ข้อมูลทุกอย่างจึงต้องผ่าน apiCall ซึ่งตรวจ Session และสิทธิ์ที่ฝั่งเซิร์ฟเวอร์ทุกครั้ง
 */

function doGet() {
  var out = HtmlService.createTemplateFromFile('index').evaluate();
  out.setTitle('ระบบบริหารงานจัดซื้อจัดจ้างและพัสดุโรงเรียน');
  out.addMetaTag('viewport', 'width=device-width, initial-scale=1');
  out.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  return out;
}

/** แทรกไฟล์ HTML ย่อย (ใช้ใน index.html ด้วย <?!= include_('styles') ?>) */
function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

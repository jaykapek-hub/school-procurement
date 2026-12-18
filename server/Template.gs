/**
 * Template.gs  (server/Template.gs)
 * ตัวสร้างเอกสารจากแม่แบบ HTML + ตัวแปร (ชุดย่อยของ Mustache) Phase 5
 *
 * รูปแบบ
 *   {{a.b}}        ใส่ค่า (หนีอักขระ HTML) ถ้าไม่มีข้อมูลจะแสดงเส้นประให้เขียนมือ และบันทึกเป็น "ยังไม่มีข้อมูล"
 *   {{{a.b}}}      ใส่ค่าแบบ HTML ตรง ๆ (ใช้กับตัวแปรที่ระบบเตรียม HTML ให้แล้ว เช่น ตราโรงเรียน)
 *   {{#a}}..{{/a}} ถ้า a เป็นรายการ = วนซ้ำ (ในวงมี {{@no}} ลำดับเริ่มที่ 1) ถ้าเป็นค่าจริง = แสดงหนึ่งครั้ง
 *   {{^a}}..{{/a}} แสดงเมื่อ a ไม่มีค่า/ว่าง
 *   {{! หมายเหตุ }} ไม่แสดงผล
 * ไม่มีการรันโค้ดใด ๆ ในแม่แบบ (ปลอดภัยสำหรับแม่แบบที่นำเข้ามา)
 */

var TPL_MAX_DEPTH_ = 12;
var TPL_MAX_OUTPUT_ = 400000;
var TPL_FILL_HTML_ = '<span class="fill">&nbsp;………………&nbsp;</span>';

function tplEscape_(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function tplLineOf_(src, idx) {
  var n = 1;
  for (var i = 0; i < idx && i < src.length; i++) if (src.charAt(i) === '\n') n++;
  return n;
}

/**
 * แยกแม่แบบเป็นโครงสร้างต้นไม้ ตรวจวงเล็บเปิด/ปิดให้ตรงกัน
 * @return {{nodes: Array, paths: Array<string>}} paths = ชื่อตัวแปรทั้งหมดที่ใช้ (ไว้ตรวจตัวแปรที่ไม่รู้จัก)
 * @throws appError_ VALIDATION เมื่อแม่แบบผิดรูปแบบ (บอกบรรทัด)
 */
function tplParse_(src) {
  src = String(src === null || src === undefined ? '' : src);
  var re = /\{\{\{\s*([^{}]*?)\s*\}\}\}|\{\{\s*([#^\/!@]?)\s*([^{}]*?)\s*\}\}/g;
  var root = { type: 'root', children: [] };
  var stack = [root];
  var paths = [];
  var last = 0, m;
  while ((m = re.exec(src)) !== null) {
    var cur = stack[stack.length - 1];
    if (m.index > last) cur.children.push({ type: 'text', text: src.substring(last, m.index) });
    last = re.lastIndex;
    if (m[1] !== undefined) {                                  // {{{raw}}}
      if (!m[1]) throw appError_('VALIDATION', 'แม่แบบผิดรูปแบบ: ตัวแปรว่างที่บรรทัด ' + tplLineOf_(src, m.index));
      cur.children.push({ type: 'raw', path: m[1] });
      paths.push(m[1]);
      continue;
    }
    var sig = m[2], name = m[3];
    if (sig === '!') continue;                                 // หมายเหตุ
    if (sig === '@') { cur.children.push({ type: 'special', name: name }); continue; }
    if (!name) throw appError_('VALIDATION', 'แม่แบบผิดรูปแบบ: ตัวแปรว่างที่บรรทัด ' + tplLineOf_(src, m.index));
    if (!/^[A-Za-z0-9_.\-]+$/.test(name)) throw appError_('VALIDATION', 'แม่แบบผิดรูปแบบ: ชื่อตัวแปร "' + name + '" ที่บรรทัด ' + tplLineOf_(src, m.index) + ' ใช้ได้เฉพาะ a-z 0-9 _ . -');
    if (sig === '#' || sig === '^') {
      var node = { type: sig === '#' ? 'section' : 'inverted', path: name, children: [] };
      cur.children.push(node);
      stack.push(node);
      if (stack.length > TPL_MAX_DEPTH_) throw appError_('VALIDATION', 'แม่แบบซ้อนกันลึกเกินไป (บรรทัด ' + tplLineOf_(src, m.index) + ')');
      paths.push(name);
    } else if (sig === '/') {
      if (stack.length === 1 || stack[stack.length - 1].path !== name) {
        throw appError_('VALIDATION', 'แม่แบบผิดรูปแบบ: ปิด {{/' + name + '}} ที่บรรทัด ' + tplLineOf_(src, m.index) + ' ไม่ตรงกับที่เปิดไว้');
      }
      stack.pop();
    } else {
      cur.children.push({ type: 'var', path: name });
      paths.push(name);
    }
  }
  if (last < src.length) stack[stack.length - 1].children.push({ type: 'text', text: src.substring(last) });
  if (stack.length > 1) throw appError_('VALIDATION', 'แม่แบบผิดรูปแบบ: เปิด {{#' + stack[stack.length - 1].path + '}} แล้วไม่ได้ปิด');
  return { nodes: root.children, paths: paths };
}

/** ค้นหาค่าตามเส้นทางจากกองบริบท (ใน→นอก) คืน {found, value} */
function tplLookup_(stack, path) {
  if (path === '.' || path === 'this') return { found: true, value: stack[stack.length - 1] };
  var parts = path.split('.');
  for (var i = stack.length - 1; i >= 0; i--) {
    var ctx = stack[i];
    if (ctx === null || typeof ctx !== 'object') continue;
    if (!Object.prototype.hasOwnProperty.call(ctx, parts[0])) continue;
    var v = ctx[parts[0]];
    var ok = true;
    for (var k = 1; k < parts.length; k++) {
      if (v === null || v === undefined || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, parts[k])) { ok = false; break; }
      v = v[parts[k]];
    }
    if (ok) return { found: true, value: v };
  }
  return { found: false, value: undefined };
}

function tplTruthy_(v) {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'number') return true;
  return true;
}

/**
 * สร้างผลลัพธ์ HTML
 * @return {{html:string, empty:Array<string>, unknown:Array<string>}}
 *   empty = ตัวแปรที่รู้จักแต่ไม่มีข้อมูล, unknown = ตัวแปรที่ไม่มีในข้อมูลเลย (พิมพ์ผิด/ไม่รองรับ)
 */
function tplRender_(parsed, data) {
  var out = [];
  var size = 0;
  var empty = {}, unknown = {};
  function push(s) { size += s.length; if (size > TPL_MAX_OUTPUT_) throw appError_('VALIDATION', 'เอกสารที่สร้างมีขนาดใหญ่เกินกำหนด (ตรวจแม่แบบว่าวนซ้ำเกินจำเป็นหรือไม่)'); out.push(s); }
  function walk(nodes, stack, loop) {
    nodes.forEach(function (n) {
      switch (n.type) {
        case 'text': push(n.text); break;
        case 'special':
          if (n.name === 'no') push(loop ? String(loop.index + 1) : '');
          else if (n.name === 'index') push(loop ? String(loop.index) : '');
          break;
        case 'var': case 'raw': {
          var r = tplLookup_(stack, n.path);
          if (!r.found) { unknown[n.path] = true; push(TPL_FILL_HTML_); break; }
          var v = r.value;
          if (v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v))) { empty[n.path] = true; push(TPL_FILL_HTML_); break; }
          if (typeof v === 'object') { unknown[n.path] = true; push(TPL_FILL_HTML_); break; }
          push(n.type === 'raw' ? String(v) : tplEscape_(v));
          break;
        }
        case 'section': {
          var s = tplLookup_(stack, n.path);
          if (!s.found) { unknown[n.path] = true; break; }
          var val = s.value;
          if (Array.isArray(val)) {
            val.forEach(function (item, i) { walk(n.children, stack.concat([item]), { index: i }); });
          } else if (tplTruthy_(val)) {
            walk(n.children, typeof val === 'object' ? stack.concat([val]) : stack, loop);
          }
          break;
        }
        case 'inverted': {
          var iv = tplLookup_(stack, n.path);
          if (!iv.found) { unknown[n.path] = true; }
          if (!iv.found || !tplTruthy_(iv.value)) walk(n.children, stack, loop);
          break;
        }
      }
    });
  }
  walk(parsed.nodes, [data], null);
  return { html: out.join(''), empty: Object.keys(empty), unknown: Object.keys(unknown) };
}

/** สะดวกใช้: แยก+สร้างในครั้งเดียว */
function tplRenderString_(src, data) {
  return tplRender_(tplParse_(src), data);
}

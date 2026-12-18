/**
 * DefaultTemplates.gs  (server/DefaultTemplates.gs)
 * แม่แบบเอกสารมาตรฐานชุดแรก (ขั้นที่ 1–10) เขียนใหม่ตามโครงสร้างงานใน Excel เดิม
 *
 * ข้อควรระวัง: เป็นแบบมาตรฐานทั่วไป ไม่ใช่แบบทางการของเขตพื้นที่ฯ ใดโดยเฉพาะ
 * เจ้าหน้าที่พัสดุต้องเทียบกับแบบของต้นสังกัดก่อนใช้จริง และแก้แม่แบบได้ที่เมนู "แม่แบบเอกสาร"
 * ไม่มีการอ้างข้อกฎหมายเอง: ชื่อระเบียบ/ข้อที่อ้างมาจากการตั้งค่า (doc.*) ซึ่งเจ้าหน้าที่ต้องกรอกและยืนยัน
 */

var DEFAULT_MARGINS_ = { top: 20, right: 20, bottom: 20, left: 30 };

function dtMemoHead_(subject, to) {
  return '<div class="memo-head">{{{school.logo_img}}}<div class="memo-title">บันทึกข้อความ</div></div>\n' +
    '<p><b>ส่วนราชการ</b> {{school.name}} {{school.affiliation}}</p>\n' +
    '<table class="plain"><tr><td style="width:55%"><b>ที่</b> {{doc.no}}</td><td><b>วันที่</b> {{doc.date}}</td></tr></table>\n' +
    '<p><b>เรื่อง</b> ' + subject + '</p>\n' +
    '<p><b>เรียน</b> ' + to + '</p>\n<hr class="thin">\n';
}

function dtSign_(nameVar, positionText) {
  return '<div class="sig"><div>(ลงชื่อ)……………………………………………</div><div>(' + nameVar + ')</div><div>' + positionText + '</div></div>\n';
}

function dtDirectorBox_() {
  return '<div class="box"><div><b>ความเห็น/คำสั่งผู้อำนวยการ</b></div>' +
    '<div>☐ อนุมัติ &nbsp;&nbsp; ☐ ไม่อนุมัติ เนื่องจาก……………………………………………</div>' +
    '<div class="sig"><div>(ลงชื่อ)……………………………………………</div><div>({{sign.director.name}})</div><div>{{sign.director.position}}</div><div>วันที่ ……………………………</div></div></div>\n';
}

function dtItemsTable_(withSpec) {
  return '<table class="items"><thead><tr><th style="width:8%">ที่</th><th>รายการ</th>' + (withSpec ? '<th style="width:22%">รายละเอียด/คุณลักษณะ</th>' : '') +
    '<th style="width:10%">จำนวน</th><th style="width:10%">หน่วย</th><th style="width:14%">ราคาต่อหน่วย</th><th style="width:15%">จำนวนเงิน</th></tr></thead><tbody>\n' +
    '{{#items}}<tr><td class="c">{{@no}}</td><td>{{description}}</td>' + (withSpec ? '<td>{{spec}}</td>' : '') +
    '<td class="r">{{quantity}}</td><td class="c">{{unit}}</td><td class="r">{{unit_price}}</td><td class="r">{{line_total}}</td></tr>{{/items}}\n' +
    '</tbody><tfoot><tr><td colspan="' + (withSpec ? 6 : 5) + '" class="r"><b>รวมเป็นเงิน</b></td><td class="r"><b>{{case.total}}</b></td></tr>' +
    '<tr><td colspan="' + (withSpec ? 7 : 6) + '">({{case.total_text}})</td></tr></tfoot></table>\n';
}

function dtMoneyNote_() {
  return '{{#money.has_vat}}<p class="small">ราคาข้างต้น{{money.vat_mode_text}} (ภาษีมูลค่าเพิ่ม ร้อยละ {{money.vat_rate}} เป็นเงิน {{money.vat}} บาท รวมทั้งสิ้น {{money.grand}} บาท)</p>{{/money.has_vat}}\n';
}

function dtCommitteeTable_(path) {
  return '<table class="plain" style="margin-left:2em">{{#' + path + '.members}}<tr><td style="width:6%">{{@no}}.</td><td style="width:42%">{{name}}</td><td style="width:26%">{{position}}</td><td>{{role}}</td></tr>{{/' + path + '.members}}</table>\n';
}

function dtMemoBuy_(subject, to, bodyHtml, signerVar, signerPos, withBox) {
  return dtMemoHead_(subject, to) + bodyHtml + dtSign_(signerVar, signerPos) + (withBox ? dtDirectorBox_() : '');
}

/** แม่แบบมาตรฐานทั้งหมด: { doc_type: {name, body, margins?} } */
function docDefaultTemplates_() {
  var T = {};
  var purposeLine = '{{#case.purpose}}<p class="ind">เพื่อ {{case.purpose_html}}</p>{{/case.purpose}}\n';
  var projLine = '{{#activity.name}}<p class="ind">ตามโครงการ {{project.name}} กิจกรรม {{activity.name}} งบประมาณจาก {{source.name}}</p>{{/activity.name}}\n';

  T.REQ_START = { name: 'บันทึกขอดำเนินโครงการ', body: dtMemoBuy_(
    'ขอดำเนินการ{{case.verb}} {{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ด้วย {{case.department}} มีความประสงค์จะ{{case.verb}} {{case.title}} จำนวน {{case.item_count}} รายการ ตามรายละเอียดแนบ</p>\n' + purposeLine + projLine +
    '<p class="ind">วงเงินที่ขอดำเนินการ {{case.total}} บาท ({{case.total_text}})</p>\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณา</p>\n', '{{requester.name}}', 'ผู้ขอ', false) };

  T.REQ_START_ATT = { name: 'แบบประมาณการ (แนบท้ายขออนุมัติ)', body:
    '<div class="center"><b>รายละเอียดประมาณการ{{case.verb}} {{case.title}}</b><br>{{school.name}}</div>\n' +
    '<p>ที่ {{doc.no}} &nbsp; วันที่ {{doc.date}}</p>\n' + dtItemsTable_(true) + dtMoneyNote_() +
    dtSign_('{{requester.name}}', 'ผู้ขอ') };

  T.APPROVE_REQ = { name: 'บันทึกขออนุมัติ', body: dtMemoBuy_(
    'ขออนุมัติ{{case.verb}} {{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ด้วย {{case.department}} มีความประสงค์จะ{{case.verb}} {{case.title}} โดยวิธี{{method.name}} ' +
    'วงเงิน {{case.total}} บาท ({{case.total_text}}) รายละเอียดตามเอกสารแนบ</p>\n' + purposeLine + projLine +
    '{{#legal.clause_method}}<p class="ind">ทั้งนี้ ดำเนินการตาม{{legal.regulation_ref}} {{legal.clause_method}}</p>{{/legal.clause_method}}\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ</p>\n', '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };

  T.ORDER_TOR = { name: 'คำสั่งแต่งตั้งคณะกรรมการกำหนดขอบเขต (TOR)', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>คำสั่ง{{school.name}}</b><br>ที่ {{doc.no}}<br><b>เรื่อง แต่งตั้งคณะกรรมการกำหนดขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะ {{case.title}}</b></div>\n<hr class="thin">\n' +
    '<p class="ind">ด้วย {{school.name}} มีความประสงค์จะ{{case.verb}} {{case.title}} จึงแต่งตั้งบุคคลต่อไปนี้เป็นคณะกรรมการกำหนดขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะ</p>\n' +
    dtCommitteeTable_('tor_committee') +
    '{{#legal.clause_tor_committee}}<p class="ind">ตาม{{legal.regulation_ref}} {{legal.clause_tor_committee}}</p>{{/legal.clause_tor_committee}}\n' +
    '<p class="ind">ให้คณะกรรมการดังกล่าวมีหน้าที่จัดทำขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะของ{{case.title}} และเสนอต่อผู้มีอำนาจเพื่อพิจารณาต่อไป</p>\n' +
    '<p class="ind">ทั้งนี้ ตั้งแต่บัดนี้เป็นต้นไป</p>\n<p class="ind">สั่ง ณ วันที่ {{doc.date}}</p>\n' +
    dtSign_('{{sign.director.name}}', '{{sign.director.position}}') };

  T.TOR = { name: 'ขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะ (TOR)', body:
    '<div class="center"><b>ขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะ<br>{{case.title}}</b><br>{{school.name}}</div>\n<hr class="thin">\n' +
    '<p><b>1. ความเป็นมา/วัตถุประสงค์</b></p><p class="ind">{{case.purpose_html}}</p>\n' +
    '<p><b>2. รายการและคุณลักษณะ</b></p>\n' + dtItemsTable_(true) +
    '<p><b>3. ขอบเขตการดำเนินงาน</b></p><p class="ind">{{terms.scope_html}}</p>\n' +
    '<p><b>4. ระยะเวลาและสถานที่ส่งมอบ</b></p><p class="ind">กำหนดส่งมอบภายใน {{terms.delivery_days}} วัน นับถัดจากวันที่ลงนามในใบสั่ง ณ {{terms.delivery_place}}</p>\n' +
    '<p><b>5. เงื่อนไขการตรวจรับ</b></p><p class="ind">{{terms.acceptance_html}}</p>\n' +
    '<p><b>6. การรับประกันและการแก้ไข</b></p><p class="ind">รับประกัน {{terms.warranty_days}} วัน หากชำรุดบกพร่องต้องแก้ไขภายใน {{terms.fix_days}} วัน</p>\n' +
    '<p><b>7. วงเงินและแหล่งงบประมาณ</b></p><p class="ind">วงเงิน {{case.total}} บาท ({{case.total_text}}) จาก {{source.name}}</p>\n' +
    '<p><b>คณะกรรมการกำหนดขอบเขตของงาน</b></p>\n' + dtCommitteeTable_('tor_committee') +
    '<table class="plain sigs">{{#tor_committee.members}}<tr><td>(ลงชื่อ)………………………………</td><td>({{name}})</td><td>{{role}}</td></tr>{{/tor_committee.members}}</table>\n' };

  T.TOR_ATT = { name: 'รายละเอียดแนบท้าย TOR', body:
    '<div class="center"><b>รายละเอียดแนบท้ายขอบเขตของงาน<br>{{case.title}}</b></div>\n' + dtItemsTable_(true) };

  T.CONCUR = { name: 'บันทึกขอความเห็นชอบ', body: dtMemoBuy_(
    'ขอความเห็นชอบ{{case.verb}} {{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ตามที่ได้รับอนุมัติให้ดำเนินการ{{case.verb}} {{case.title}} นั้น คณะกรรมการได้กำหนดขอบเขตของงานหรือรายละเอียดคุณลักษณะเฉพาะเสร็จเรียบร้อยแล้ว ' +
    'วงเงิน {{case.total}} บาท ({{case.total_text}}) รายละเอียดตามเอกสารแนบ</p>\n<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณาให้ความเห็นชอบ</p>\n',
    '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };

  var reportBody = '<p class="ind">ด้วย {{case.department}} มีความจำเป็นต้อง{{case.verb}} {{case.title}} จำนวน {{case.item_count}} รายการ ' +
    '{{#case.purpose}}เพื่อ {{case.purpose_html}}{{/case.purpose}} โดยวิธี{{method.name}} จึงขอรายงานขอ{{case.type_th}}ดังนี้</p>\n' +
    '<p class="ind">1. เหตุผลและความจำเป็นที่ต้อง{{case.type_th}}: {{case.purpose_html}}</p>\n' +
    '<p class="ind">2. รายละเอียดของพัสดุหรืองานที่{{case.type_th}} ตามเอกสารแนบ</p>\n' +
    '<p class="ind">3. ราคากลาง {{case.reference_price}} บาท &nbsp; ได้ราคามาจาก {{case.price_source}}</p>\n' +
    '<p class="ind">4. วงเงินที่จะ{{case.type_th}} {{case.total}} บาท ({{case.total_text}}) จาก {{source.name}}</p>\n' +
    '<p class="ind">5. กำหนดเวลาที่ต้องการใช้พัสดุหรือให้งานแล้วเสร็จภายใน {{terms.delivery_days}} วัน</p>\n' +
    '<p class="ind">6. วิธีที่จะ{{case.type_th}}: {{method.name}}</p>\n' +
    '{{#sign.procurement.name}}<p class="ind">7. ผู้ตรวจรับพัสดุ/งาน: ตามคำสั่งแต่งตั้งคณะกรรมการตรวจรับ</p>{{/sign.procurement.name}}\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณา หากเห็นชอบขอได้โปรดอนุมัติให้ดำเนินการ</p>\n';
  T.REPORT_BUY = { name: 'รายงานขอซื้อ', body: dtMemoBuy_('รายงานขอซื้อ {{case.title}}', 'ผู้อำนวยการ{{school.name}}', reportBody, '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };
  T.REPORT_HIRE = { name: 'รายงานขอจ้าง', body: dtMemoBuy_('รายงานขอจ้าง {{case.title}}', 'ผู้อำนวยการ{{school.name}}', reportBody, '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };
  T.REPORT_ATT = { name: 'รายละเอียดแนบท้ายรายงานขอซื้อ/ขอจ้าง', body:
    '<div class="center"><b>รายละเอียดแนบท้ายรายงานขอ{{case.type_th}}<br>{{case.title}}</b></div>\n' + dtItemsTable_(true) + dtMoneyNote_() };

  T.QUOTE = { name: 'ใบเสนอราคา', body:
    '<div class="center"><b>ใบเสนอราคา</b></div>\n<p>วันที่ ……………………………………</p>\n<p><b>เรียน</b> ผู้อำนวยการ{{school.name}}</p>\n' +
    '<p class="ind">ข้าพเจ้า ……………………………………………………… ที่อยู่ ……………………………………………………………………………</p>\n' +
    '<p class="ind">ขอเสนอราคา{{case.title}} ดังนี้</p>\n' +
    '<table class="items"><thead><tr><th style="width:8%">ที่</th><th>รายการ</th><th style="width:10%">จำนวน</th><th style="width:10%">หน่วย</th><th style="width:16%">ราคาต่อหน่วย</th><th style="width:16%">จำนวนเงิน</th></tr></thead><tbody>\n' +
    '{{#items}}<tr><td class="c">{{@no}}</td><td>{{description}} {{spec}}</td><td class="r">{{quantity}}</td><td class="c">{{unit}}</td><td>&nbsp;</td><td>&nbsp;</td></tr>{{/items}}\n' +
    '</tbody><tfoot><tr><td colspan="5" class="r"><b>รวมเป็นเงิน</b></td><td>&nbsp;</td></tr></tfoot></table>\n' +
    '<p class="ind">กำหนดยืนราคา {{terms.quote_validity_days}} วัน กำหนดส่งมอบภายใน {{terms.delivery_days}} วัน</p>\n' +
    '<div class="sig"><div>(ลงชื่อ)……………………………………………</div><div>(……………………………………………)</div><div>ผู้เสนอราคา</div></div>\n' };

  T.PRICE_COMPARE = { name: 'เอกสารเปรียบเทียบราคา', body:
    '<div class="center"><b>ตารางเปรียบเทียบราคา{{case.verb}} {{case.title}}</b><br>{{school.name}}</div>\n' +
    '<table class="items"><thead><tr><th style="width:8%">ที่</th><th>ผู้เสนอราคา</th><th style="width:16%">วันที่เสนอ</th><th style="width:16%">ราคาที่เสนอ</th><th style="width:16%">ราคาหลังต่อรอง</th><th style="width:14%">ผล</th></tr></thead><tbody>\n' +
    '{{#quotes}}<tr><td class="c">{{@no}}</td><td>{{vendor_name}}</td><td class="c">{{quote_date}}</td><td class="r">{{offered_price}}</td><td class="r">{{negotiated_price}}</td><td class="c">{{#is_winner}}ได้รับคัดเลือก{{/is_winner}}</td></tr>{{/quotes}}\n' +
    '</tbody></table>\n<p>ราคากลาง {{case.reference_price}} บาท &nbsp; วงเงิน {{case.total}} บาท</p>\n' +
    '<p>ผู้ได้รับการคัดเลือก {{vendor.name}} ราคา {{winner.price}} บาท ({{winner.price_text}})</p>\n<p>เหตุผล {{winner.reason}}</p>\n' +
    dtSign_('{{sign.procurement.name}}', '{{sign.procurement.position}}') };

  T.NEGOTIATE = { name: 'บันทึกหลักฐานต่อรองราคา', body: dtMemoHead_('บันทึกหลักฐานการต่อรองราคา {{case.title}}', 'ผู้อำนวยการ{{school.name}}') +
    '<p class="ind">ตามที่ {{school.name}} ได้ดำเนินการ{{case.verb}} {{case.title}} โดยวิธี{{method.name}} ได้เชิญ {{vendor.name}} เสนอราคา ' +
    'ในวันที่ {{winner.quote_date}} และได้ต่อรองราคาแล้ว ได้ราคาสุดท้ายเป็นเงิน {{winner.price}} บาท ({{winner.price_text}})</p>\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดทราบ</p>\n' + dtSign_('{{sign.procurement.name}}', '{{sign.procurement.position}}') };

  T.RESULT_REPORT = { name: 'รายงานผลการพิจารณา', body: dtMemoBuy_(
    'รายงานผลการพิจารณาและขออนุมัติสั่ง{{case.type_th}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ตามที่ได้รับอนุมัติให้{{case.verb}} {{case.title}} โดยวิธี{{method.name}} นั้น ได้ดำเนินการเรียบร้อยแล้ว ผลการพิจารณาปรากฏดังนี้</p>\n' +
    '<table class="items"><thead><tr><th>ผู้เสนอราคา</th><th style="width:20%">ราคาที่เสนอ</th><th style="width:20%">ราคาหลังต่อรอง</th></tr></thead><tbody>{{#quotes}}<tr><td>{{vendor_name}}</td><td class="r">{{offered_price}}</td><td class="r">{{negotiated_price}}</td></tr>{{/quotes}}</tbody></table>\n' +
    '<p class="ind">จึงเห็นควรเลือก {{vendor.name}} เป็นผู้ได้รับการคัดเลือก ในราคา {{winner.price}} บาท ({{winner.price_text}}) เนื่องจาก {{winner.reason}}</p>\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติสั่ง{{case.type_th}}จาก {{vendor.name}}</p>\n', '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };

  T.ANNOUNCE_REQ = { name: 'ขออนุมัติประชาสัมพันธ์ประกาศผลผู้ชนะ', body: dtMemoBuy_(
    'ขออนุมัติเผยแพร่ประกาศผู้ชนะการเสนอราคา {{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ตามที่ได้ดำเนินการ{{case.verb}} {{case.title}} และได้ผู้ได้รับการคัดเลือกแล้ว คือ {{vendor.name}} ราคา {{winner.price}} บาท ' +
    'จึงขออนุมัติประกาศผลผู้ชนะการเสนอราคาเพื่อเผยแพร่ตามขั้นตอน</p>\n<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณา</p>\n', '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };

  T.ANNOUNCE = { name: 'ประกาศผู้ชนะการเสนอราคา', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>ประกาศ{{school.name}}<br>เรื่อง ประกาศผู้ชนะการเสนอราคา {{case.title}} โดยวิธี{{method.name}}</b></div>\n<hr class="thin">\n' +
    '<p class="ind">ตามที่ {{school.name}} ได้ดำเนินการ{{case.verb}} {{case.title}} โดยวิธี{{method.name}} วงเงิน {{case.total}} บาท นั้น ' +
    'ผลการพิจารณาปรากฏว่า ผู้ได้รับการคัดเลือก ได้แก่ {{vendor.name}} {{#vendor.tax_id}}เลขประจำตัวผู้เสียภาษี {{vendor.tax_id}}{{/vendor.tax_id}} ราคาที่เสนอ {{winner.price}} บาท ({{winner.price_text}})</p>\n' +
    '<p class="ind">จึงประกาศมาเพื่อทราบโดยทั่วกัน</p>\n<p class="ind">ประกาศ ณ วันที่ {{doc.date}}</p>\n' +
    dtSign_('{{sign.director.name}}', '{{sign.director.position}}') };

  T.ORDER_INSPECT = { name: 'คำสั่งแต่งตั้งคณะกรรมการตรวจรับพัสดุ', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>คำสั่ง{{school.name}}<br>ที่ {{doc.no}}<br>เรื่อง แต่งตั้งคณะกรรมการตรวจรับ{{case.title}}</b></div>\n<hr class="thin">\n' +
    '<p class="ind">ด้วย {{school.name}} ได้ดำเนินการ{{case.verb}} {{case.title}} จาก {{vendor.name}} จึงแต่งตั้งบุคคลต่อไปนี้เป็นคณะกรรมการตรวจรับ</p>\n' +
    dtCommitteeTable_('inspect_committee') +
    '{{#legal.clause_inspect_committee}}<p class="ind">ตาม{{legal.regulation_ref}} {{legal.clause_inspect_committee}}</p>{{/legal.clause_inspect_committee}}\n' +
    '<p class="ind">ให้คณะกรรมการมีหน้าที่ตรวจรับให้ถูกต้องครบถ้วนตามเงื่อนไขที่กำหนดไว้ในใบสั่ง</p>\n<p class="ind">สั่ง ณ วันที่ {{doc.date}}</p>\n' +
    dtSign_('{{sign.director.name}}', '{{sign.director.position}}') };

  function orderDoc(kind) {
    var verbs = kind === 'PO' ? { title: 'ใบสั่งซื้อ', party: 'ผู้ขาย', act: 'สั่งซื้อ' } : { title: 'ใบสั่งจ้าง', party: 'ผู้รับจ้าง', act: 'สั่งจ้าง' };
    return { name: verbs.title, body:
      '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>' + verbs.title + '</b></div>\n' +
      '<table class="plain"><tr><td style="width:55%"><b>' + verbs.party + '</b> {{vendor.name}}</td><td><b>เลขที่</b> {{doc.no}}</td></tr>' +
      '<tr><td>ที่อยู่ {{vendor.address}}</td><td><b>วันที่</b> {{doc.date}}</td></tr>' +
      '<tr><td>เลขประจำตัวผู้เสียภาษี {{vendor.tax_id}}</td><td>โทร {{vendor.phone}}</td></tr></table>\n' +
      '<p class="ind">ตามที่ {{vendor.name}} ได้เสนอราคา{{case.title}} ต่อ {{school.name}} ซึ่งได้รับราคาและตกลง' + verbs.act + 'ตามรายการดังต่อไปนี้</p>\n' +
      dtItemsTable_(false) + dtMoneyNote_() +
      '<p class="ind">กำหนดส่งมอบภายใน {{terms.delivery_days}} วัน (ครบกำหนดวันที่ {{order.due_date}}) ณ {{terms.delivery_place}}</p>\n' +
      '<p class="ind">หากผิดนัด ต้องชำระค่าปรับเป็นรายวันในอัตราร้อยละ {{terms.late_fee_percent}} ของมูลค่าที่ยังไม่ได้รับมอบ นับถัดจากวันครบกำหนด</p>\n' +
      '<p class="ind">การรับประกัน {{terms.warranty_days}} วัน หากชำรุดบกพร่องต้องแก้ไขภายใน {{terms.fix_days}} วัน</p>\n' +
      '<table class="plain sigs"><tr><td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{sign.director.name}})</div><div>{{sign.director.position}}</div><div>ผู้' + verbs.act + '</div></div></td>' +
      '<td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{vendor.name}})</div><div>ผู้รับ' + verbs.act + '</div></div></td></tr></table>\n' };
  }
  T.PO = orderDoc('PO');
  T.WO = orderDoc('WO');
  T.PO_ATT = { name: 'รายละเอียดแนบใบสั่งซื้อ/ใบสั่งจ้าง', body:
    '<div class="center"><b>รายละเอียดแนบ{{#case.is_hire}}ใบสั่งจ้าง{{/case.is_hire}}{{#case.is_buy}}ใบสั่งซื้อ{{/case.is_buy}} เลขที่ {{doc.no}}</b><br>{{vendor.name}}</div>\n' + dtItemsTable_(true) };


  // ---- ขั้นที่ 10-12: สัญญา ตรวจรับ เบิกจ่าย (ข้อมูลตรวจรับ/จ่ายจริงยังไม่มีในระบบ จึงเว้นเส้นประให้เขียนมือ) ----
  function contractDoc(kind) {
    var hire = kind === 'HIRE';
    var party = hire ? 'ผู้รับจ้าง' : 'ผู้ขาย', act = hire ? 'จ้าง' : 'ซื้อขาย';
    return { name: hire ? 'สัญญาจ้าง' : 'สัญญาซื้อขาย', body:
      '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>สัญญา' + act + '</b></div>\n' +
      '<p class="right">เลขที่ {{doc.no}}</p>\n<p class="right">วันที่ {{doc.date}}</p>\n' +
      '<p class="ind">สัญญาฉบับนี้ทำขึ้นระหว่าง {{school.name}} {{school.affiliation}} โดย {{sign.director.name}} ตำแหน่ง {{sign.director.position}} ซึ่งต่อไปนี้เรียกว่า "ผู้' + (hire ? 'ว่าจ้าง' : 'ซื้อ') + '" ฝ่ายหนึ่ง กับ {{vendor.name}} เลขประจำตัวผู้เสียภาษี {{vendor.tax_id}} ที่อยู่ {{vendor.address}} ซึ่งต่อไปนี้เรียกว่า "' + party + '" อีกฝ่ายหนึ่ง</p>\n' +
      '<p class="ind"><b>ข้อ ๑</b> ผู้' + (hire ? 'ว่าจ้างตกลงจ้าง' : 'ซื้อตกลงซื้อ') + ' และ' + party + 'ตกลง' + (hire ? 'รับจ้าง' : 'ขาย') + ' {{case.title}} ตามรายการดังต่อไปนี้</p>\n' +
      dtItemsTable_(false) + dtMoneyNote_() +
      '<p class="ind"><b>ข้อ ๒</b> ราคารวมทั้งสิ้น {{case.total}} บาท ({{case.total_text}})</p>\n' +
      '<p class="ind"><b>ข้อ ๓</b> กำหนดส่งมอบภายใน {{terms.delivery_days}} วัน นับจากวันที่ลงนามในสัญญา ณ {{terms.delivery_place}}</p>\n' +
      '<p class="ind"><b>ข้อ ๔</b> หากผิดนัด ต้องชำระค่าปรับเป็นรายวันในอัตราร้อยละ {{terms.late_fee_percent}} ของมูลค่าที่ยังไม่ได้รับมอบ</p>\n' +
      '<p class="ind"><b>ข้อ ๕</b> การรับประกัน {{terms.warranty_days}} วัน หากชำรุดบกพร่องต้องแก้ไขภายใน {{terms.fix_days}} วัน</p>\n' +
      '<p class="ind">สัญญานี้ทำขึ้นเป็นสองฉบับ มีข้อความตรงกัน คู่สัญญาได้อ่านและเข้าใจข้อความโดยตลอดแล้ว จึงลงลายมือชื่อไว้เป็นสำคัญต่อหน้าพยาน</p>\n' +
      '<table class="plain sigs"><tr><td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{sign.director.name}})</div><div>ผู้' + (hire ? 'ว่าจ้าง' : 'ซื้อ') + '</div></div></td>' +
      '<td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{vendor.name}})</div><div>' + party + '</div></div></td></tr>' +
      '<tr><td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>(……………………………………)</div><div>พยาน</div></div></td>' +
      '<td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>(……………………………………)</div><div>พยาน</div></div></td></tr></table>\n' };
  }
  T.CONTRACT_BUY = contractDoc('BUY');
  T.CONTRACT_HIRE = contractDoc('HIRE');
  T.DELIVERY = { name: 'ใบส่งของ/ใบส่งมอบงาน', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>ใบส่ง{{#case.is_hire}}มอบงาน{{/case.is_hire}}{{#case.is_buy}}ของ{{/case.is_buy}}</b></div>\n' +
    '<table class="plain"><tr><td style="width:55%"><b>จาก</b> {{vendor.name}}</td><td><b>วันที่ส่ง</b> ……………………………</td></tr>' +
    '<tr><td><b>ถึง</b> {{school.name}}</td><td><b>อ้างอิงใบสั่ง/สัญญาเลขที่</b> {{order.doc_no}}</td></tr></table>\n' +
    '<p class="ind">ขอส่งมอบ {{case.title}} ตามรายการดังต่อไปนี้</p>\n' + dtItemsTable_(false) +
    '<table class="plain sigs"><tr><td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{vendor.name}})</div><div>ผู้ส่งมอบ</div></div></td>' +
    '<td><div class="sig"><div>(ลงชื่อ)……………………………………</div><div>(……………………………………)</div><div>ผู้รับของ</div></div></td></tr></table>\n' };
  T.INSPECTION = { name: 'ใบตรวจรับพัสดุ', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>ใบตรวจรับพัสดุ</b></div>\n' +
    '<p class="right">เลขที่ {{doc.no}}</p>\n<p class="right">วันที่ {{doc.date}}</p>\n' +
    '<p class="ind">ตามที่ {{school.name}} ได้{{case.verb}} {{case.title}} จาก {{vendor.name}} ตามใบสั่ง/สัญญาเลขที่ {{order.doc_no}} คณะกรรมการตรวจรับได้ตรวจรับพัสดุแล้ว ผลการตรวจรับเป็นดังนี้</p>\n' +
    dtItemsTable_(false) +
    '<p class="ind">☐ ถูกต้องครบถ้วนตามที่กำหนด &nbsp;&nbsp; ☐ ไม่ถูกต้อง เนื่องจาก……………………………………………</p>\n' +
    '<p>คณะกรรมการตรวจรับพัสดุ</p>\n{{#inspect_committee.members}}<div class="sig"><div>(ลงชื่อ)……………………………………</div><div>({{name}})</div><div>{{role}}</div></div>{{/inspect_committee.members}}\n' };
  T.INSPECT_REPORT = { name: 'รายงานผลการตรวจรับ', body: dtMemoBuy_(
    'รายงานผลการตรวจรับ{{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ตามที่ได้{{case.verb}} {{case.title}} จาก {{vendor.name}} ตามใบสั่ง/สัญญาเลขที่ {{order.doc_no}} เป็นเงิน {{case.total}} บาท ({{case.total_text}}) นั้น</p>\n' +
    '<p class="ind">คณะกรรมการตรวจรับพัสดุได้ตรวจรับเมื่อวันที่ {{inspect.date}} (งวดที่ {{inspect.no}}) แล้ว ผลการตรวจรับ {{inspect.result_text}} มูลค่าที่ตรวจรับ {{inspect.amount}} บาท ({{inspect.amount_text}}) {{inspect.note}}</p>\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดทราบและพิจารณาดำเนินการต่อไป</p>\n', '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };
  T.PAYMENT_REQ = { name: 'บันทึกขออนุมัติจ่ายเงิน', body: dtMemoBuy_(
    'ขออนุมัติเบิกจ่ายเงินค่า{{case.title}}', 'ผู้อำนวยการ{{school.name}}',
    '<p class="ind">ตามที่ได้{{case.verb}} {{case.title}} จาก {{vendor.name}} และคณะกรรมการตรวจรับพัสดุได้ตรวจรับถูกต้องครบถ้วนแล้ว จึงขออนุมัติเบิกจ่ายเงินให้ {{vendor.name}} เป็นเงิน {{pay.gross}} บาท ({{pay.gross_text}}) หักภาษี ณ ที่จ่าย {{pay.wht}} บาท คงจ่ายสุทธิ {{pay.net}} บาท ({{pay.net_text}})</p>\n' +
    '{{#activity.name}}<p class="ind">จากโครงการ {{project.name}} กิจกรรม {{activity.name}} งบประมาณ {{source.name}}</p>{{/activity.name}}\n' +
    '<p class="ind">จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ</p>\n', '{{sign.procurement.name}}', '{{sign.procurement.position}}', true) };
  T.PURCHASE_SUMMARY = { name: 'ใบสรุปผลการจัดซื้อจัดจ้าง', body:
    '<div class="center">{{{school.logo_img}}}</div>\n<div class="center"><b>ใบสรุปผลการจัดซื้อจัดจ้าง</b></div>\n' +
    '<table class="plain"><tr><td style="width:30%"><b>เรื่อง</b></td><td>{{case.title}}</td></tr>' +
    '<tr><td><b>โครงการ/กิจกรรม</b></td><td>{{project.name}} / {{activity.name}}</td></tr>' +
    '<tr><td><b>ผู้ได้รับการคัดเลือก</b></td><td>{{vendor.name}}</td></tr>' +
    '<tr><td><b>วงเงินรวม</b></td><td>{{case.total}} บาท ({{case.total_text}})</td></tr>' +
    '<tr><td><b>ใบสั่ง/สัญญาเลขที่</b></td><td>{{order.doc_no}}</td></tr></table>\n' +
    dtSign_('{{sign.procurement.name}}', '{{sign.procurement.position}}') };

  Object.keys(T).forEach(function (k) { if (!T[k].margins) T[k].margins = DEFAULT_MARGINS_; });
  return T;
}

/* desktop/worker-prelude.js — สร้างตัวแทน Google แล้วประกาศเป็นตัวแปรส่วนกลางของ Worker ก่อนโหลดโค้ดเซิร์ฟเวอร์ */
var __shim = GasShim.create({ onChange: function () { __scheduleSave(); } });
(function () { var g = __shim.globals; Object.keys(g).forEach(function (k) { self[k] = g[k]; }); }());

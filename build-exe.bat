@echo off
chcp 65001 >nul
rem สร้างไฟล์ .exe ของโปรแกรม (ดับเบิลคลิกไฟล์นี้บน Windows) ต้องติดตั้ง Node.js (https://nodejs.org เลือกรุ่น LTS) ก่อน 1 ครั้ง
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo ยังไม่พบ Node.js กรุณาติดตั้งจาก https://nodejs.org แล้วปิดหน้าต่างนี้ เปิดใหม่อีกครั้ง
  pause
  exit /b 1
)
if not exist tools\node_modules\@electron\packager (
  echo กำลังดาวน์โหลดเครื่องมือสร้าง .exe ครั้งแรก ใช้เวลาสักครู่ ต้องมีอินเทอร์เน็ต...
  if not exist tools mkdir tools
  pushd tools
  if not exist package.json call npm init -y >nul
  call npm install electron@33 @electron/packager@18
  popd
)
node desktop\package-win.js tools out
if errorlevel 1 (
  echo สร้างไม่สำเร็จ ดูข้อความด้านบน
  pause
  exit /b 1
)
echo.
echo เสร็จแล้ว ไฟล์โปรแกรมอยู่ที่ โฟลเดอร์ out\win\SchoolProcurement-win32-x64
echo ดับเบิลคลิก SchoolProcurement.exe เพื่อเปิดใช้ (ก๊อปทั้งโฟลเดอร์ไปไว้ที่ใดก็ได้)
pause

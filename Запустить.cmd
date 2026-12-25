@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\fastify\package.json (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if not exist apps\server\dist\index.js goto build
if exist apps\client\dist\index.html goto run
:build
call npm.cmd run build
if errorlevel 1 goto failed
:run
node scripts/play.mjs
if not errorlevel 1 exit /b 0
:failed
pause
exit /b 1

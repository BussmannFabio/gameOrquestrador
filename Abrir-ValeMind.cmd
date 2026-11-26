@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto missing
node -e "const [m,n]=process.versions.node.split('.').map(Number);process.exit(m>22||(m===22&&n>=12)?0:1)"
if errorlevel 1 goto missing
if not exist node_modules (
  call npm ci --ignore-scripts
  if errorlevel 1 goto failed
)
call npm run build
if errorlevel 1 goto failed
set VALEMIND_OFFICE=1
set HABBLAUD_DEMO=0
set HABBLAUD_HOST=127.0.0.1
set HABBLAUD_PORT=4747
echo Abra http://127.0.0.1:4747/ no navegador. Para parar, feche esta janela.
call npm start
if errorlevel 1 goto failed
exit /b 0
:missing
echo Instale Node.js 22.12 ou superior em https://nodejs.org/ e tente novamente.
:failed
pause
exit /b 1

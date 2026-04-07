REM Opinet UI quick-start helper for Windows`r`n@echo off
cd /d "%~dp0"

REM Validate .env before starting server`r`nif not exist ".env" (
  echo [ERROR] .env file not found.
  echo Copy .env.example to .env and set OPINET_API_KEY.
  pause
  exit /b 1
)

if not exist "node_modules\proj4" goto INSTALL_DEPS
if not exist "node_modules\pg" goto INSTALL_DEPS
goto START_SERVER

REM Install missing npm dependencies`r`n:INSTALL_DEPS
echo [INFO] Installing dependencies...
npm.cmd install
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

REM Start Node.js web server`r`n:START_SERVER
echo [INFO] Starting Opinet UI server...
echo [INFO] Open: http://localhost:3000
node src\server.mjs

if errorlevel 1 (
  echo [ERROR] Server exited with error.
  pause
)


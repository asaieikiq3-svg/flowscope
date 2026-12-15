@echo off
setlocal
REM ==================================================================
REM  FlowScope - one-click launcher. Double-click this file.
REM
REM  1. First run: creates .venv and installs the Python packages.
REM  2. Builds the web screen (frontend\dist) when the code changed
REM     (needs Node.js; skipped when it is already up to date).
REM  3. Starts the app in ONE minimised window and opens the browser
REM     at http://127.0.0.1:8000
REM  To stop the app, close the "FlowScope API" window.
REM ==================================================================
cd /d "%~dp0"
title FlowScope launcher

REM --- already running? just open the browser ---
curl -sf -o nul http://127.0.0.1:8000/api/health
if not errorlevel 1 goto open_browser

REM --- Python -------------------------------------------------------
where python >nul 2>nul
if errorlevel 1 goto no_python

if exist ".venv\Scripts\activate.bat" goto venv_ok
echo [FlowScope] First run: creating the Python environment .venv ...
python -m venv .venv
if errorlevel 1 goto fail
:venv_ok
call ".venv\Scripts\activate.bat"

REM Install packages only when the requirement files changed.
copy /b /y requirements.txt+backend\requirements.txt .venv\req.now >nul
fc /b .venv\req.now .venv\req.installed >nul 2>nul
if not errorlevel 1 goto python_ok
echo [FlowScope] Installing Python packages - first run or after an update, a few minutes ...
python -m pip install -q --upgrade pip
python -m pip install -q -r requirements.txt -r backend\requirements.txt
if errorlevel 1 goto fail
copy /y .venv\req.now .venv\req.installed >nul
:python_ok

REM --- Web screen (frontend) ----------------------------------------
REM Rebuild when the code version (git commit) differs from the last build.
set "COMMIT=none"
for /f %%c in ('git rev-parse HEAD 2^>nul') do set "COMMIT=%%c"
set "BUILT="
if exist "frontend\dist\build-commit.txt" set /p BUILT=<"frontend\dist\build-commit.txt"
if not exist "frontend\dist\index.html" goto build
if "%COMMIT%"=="none" goto frontend_ok
if "%BUILT%"=="%COMMIT%" goto frontend_ok

:build
where npm >nul 2>nul
if errorlevel 1 goto no_node
echo [FlowScope] Building the web screen - after an update, about a minute ...
pushd frontend
if not exist "node_modules" call npm install --no-audit --no-fund
if errorlevel 1 goto fail_popd
call npx vite build
if errorlevel 1 goto fail_popd
popd
>"frontend\dist\build-commit.txt" echo %COMMIT%
:frontend_ok

REM --- Start the app --------------------------------------------------
echo [FlowScope] Starting ...
start "FlowScope API" /min cmd /c "%~dp0_run_api.bat"

REM Wait until the API answers (up to ~60 s).
set /a N=0
:wait
timeout /t 1 >nul
curl -sf -o nul http://127.0.0.1:8000/api/health
if not errorlevel 1 goto open_browser
set /a N+=1
if %N% lss 60 goto wait
echo [FlowScope] The app did not start. Open the "FlowScope API" window (taskbar) to see why.
pause
exit /b 1

:open_browser
start "" "http://127.0.0.1:8000"
echo [FlowScope] Running at http://127.0.0.1:8000
echo [FlowScope] To stop: close the "FlowScope API" window in the taskbar.
timeout /t 4 >nul
exit /b 0

:no_python
echo [FlowScope] Python was not found. Install Python 3.11 from https://www.python.org/downloads/
echo             and tick "Add python.exe to PATH" during the installation, then run this file again.
pause
exit /b 1

:no_node
echo [FlowScope] Node.js is needed once to build the web screen.
echo             Install the LTS version from https://nodejs.org/ and run this file again.
pause
exit /b 1

:fail_popd
popd
:fail
echo [FlowScope] Something failed - see the messages above.
pause
exit /b 1

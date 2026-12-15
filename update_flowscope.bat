@echo off
REM ============================================================
REM  FlowScope updater - double-click to fetch the latest code
REM  from GitHub. Then start the app with FlowScope.bat, which
REM  installs new packages and rebuilds the web screen as needed.
REM ============================================================

cd /d "%~dp0"

echo [FlowScope] Fetching the latest code from GitHub...
git pull
if errorlevel 1 (
    echo [FlowScope] git pull failed. Make sure Git is installed and this is a clone.
    pause
    exit /b 1
)
git log --oneline -1

echo.
echo [FlowScope] Up to date. Close the running app (the "FlowScope API" window),
echo [FlowScope] then double-click FlowScope.bat to start the new version.
pause

@echo off
REM Helper: run the FlowScope frontend dev server. Launched by start_webapp.bat.
REM Keep this window open while using the app.
cd /d "%~dp0frontend"
echo [FlowScope Web] http://localhost:5173   (close this window to stop)
call npm run dev

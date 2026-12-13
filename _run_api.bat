@echo off
REM Helper: run the FlowScope backend API. Launched by start_webapp.bat.
REM Keep this window open while using the app.
cd /d "%~dp0"
call ".venv\Scripts\activate.bat"
echo [FlowScope API] http://127.0.0.1:8000   (close this window to stop)
uvicorn backend.main:app --port 8000

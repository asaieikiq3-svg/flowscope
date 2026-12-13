@echo off
REM ============================================================
REM  FlowScope web app launcher (React + Python API).
REM  Double-click to start the backend and frontend. Each server
REM  runs in its OWN window so neither can be stopped by accident.
REM  First run installs dependencies; later runs skip that.
REM ============================================================

cd /d "%~dp0"
set "ROOT=%~dp0"

REM --- Python backend deps (reuses the root .venv) ---
if not exist ".venv\Scripts\activate.bat" (
    echo [FlowScope] Creating Python virtual environment .venv ...
    python -m venv .venv
)
call ".venv\Scripts\activate.bat"
echo [FlowScope] Ensuring Python dependencies ...
pip install -q -r requirements.txt -r backend\requirements.txt

REM --- Frontend deps (first run only) ---
if not exist "frontend\node_modules" (
    echo [FlowScope] Installing frontend dependencies (first run, may take a minute) ...
    pushd frontend
    call npm install
    popd
)

REM --- Backend API in its own window (leave it open, do not touch) ---
echo [FlowScope] Starting backend API  -> window "FlowScope API"  (http://127.0.0.1:8000)
start "FlowScope API" cmd /k "cd /d "%ROOT%" && call .venv\Scripts\activate.bat && uvicorn backend.main:app --port 8000"

REM --- Frontend dev server in its own window (leave it open, do not touch) ---
echo [FlowScope] Starting frontend    -> window "FlowScope Web"  (http://localhost:5173)
start "FlowScope Web" cmd /k "cd /d "%ROOT%frontend" && npm run dev"

REM --- Open the browser once Vite has had a few seconds to come up ---
start "" cmd /c "timeout /t 6 >nul && start http://localhost:5173"

echo.
echo [FlowScope] Two windows have opened: "FlowScope API" and "FlowScope Web".
echo [FlowScope] Keep BOTH open while using the app; do not press Ctrl+C in them.
echo [FlowScope] To stop the app, simply close those two windows.
echo [FlowScope] You can close THIS window now.
echo.
pause

@echo off
REM ============================================================
REM  FlowScope web app launcher (React + Python API).
REM  Starts the backend and frontend, each in its own window via
REM  small helper scripts (avoids fragile nested quoting).
REM  First run installs dependencies; later runs skip that.
REM ============================================================

cd /d "%~dp0"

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

REM --- Launch each server in its own window via a helper script ---
echo [FlowScope] Starting backend API  -> window "FlowScope API"  (http://127.0.0.1:8000)
start "FlowScope API" cmd /k "%~dp0_run_api.bat"

echo [FlowScope] Starting frontend    -> window "FlowScope Web"  (http://localhost:5173)
start "FlowScope Web" cmd /k "%~dp0_run_web.bat"

REM --- Wait for Vite to come up, then open the browser ---
echo [FlowScope] Waiting for the frontend to start, then opening the browser...
timeout /t 8 >nul
start "" "http://localhost:5173"

echo.
echo [FlowScope] Two windows have opened: "FlowScope API" and "FlowScope Web".
echo [FlowScope] Keep BOTH open while using the app; do not press Ctrl+C in them.
echo [FlowScope] If the browser did not open, go to  http://localhost:5173  manually.
echo [FlowScope] To stop the app, simply close those two windows.
echo [FlowScope] You can close THIS window now.
echo.
pause

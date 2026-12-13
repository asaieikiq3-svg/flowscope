@echo off
REM ============================================================
REM  FlowScope web app launcher (React + Python API).
REM  Double-click to start the backend and frontend together.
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

REM --- Start the backend API in its own window ---
echo [FlowScope] Starting backend API on http://127.0.0.1:8000 ...
start "FlowScope API" cmd /k ".venv\Scripts\activate.bat && uvicorn backend.main:app --port 8000 --reload"

REM --- Open the browser after a delay, then start the frontend ---
REM The browser is opened by a short background job so it fires a few seconds
REM after Vite has had time to come up, while npm run dev runs in this window.
echo [FlowScope] Starting frontend on http://localhost:5173 ...
start "" cmd /c "timeout /t 6 >nul && start http://localhost:5173"
pushd frontend
call npm run dev
popd

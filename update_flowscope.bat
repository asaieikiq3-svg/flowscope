@echo off
REM ============================================================
REM  FlowScope updater — double-click to fetch the latest code
REM  from GitHub and (re)install dependencies.
REM  Use this after a pull request is merged on GitHub.
REM ============================================================

cd /d "%~dp0"

echo [FlowScope] Fetching the latest code from GitHub...
git pull
if errorlevel 1 (
    echo [FlowScope] git pull failed. Make sure Git is installed and this is a clone.
    pause
    exit /b 1
)

if exist ".venv\Scripts\activate.bat" (
    call ".venv\Scripts\activate.bat"
) else (
    echo [FlowScope] Creating virtual environment ".venv"...
    python -m venv .venv
    call ".venv\Scripts\activate.bat"
)

echo [FlowScope] Installing / updating dependencies...
pip install -r requirements.txt

echo.
echo [FlowScope] Up to date. You can now double-click start_flowscope.bat to run the app.
pause

@echo off
REM ============================================================
REM  FlowScope launcher — double-click this file to start the app.
REM  It activates the virtual environment and runs Streamlit.
REM ============================================================

REM Always run from the folder this .bat lives in.
cd /d "%~dp0"

REM Activate the virtual environment if present.
if exist ".venv\Scripts\activate.bat" (
    call ".venv\Scripts\activate.bat"
) else (
    echo [FlowScope] Virtual environment ".venv" not found.
    echo             Create it once with:  python -m venv .venv
    echo             then:                 .venv\Scripts\activate ^&^& pip install -r requirements.txt
    pause
    exit /b 1
)

echo [FlowScope] Starting the app... a browser tab will open at http://localhost:8501
echo [FlowScope] To stop the app, close this window or press Ctrl+C.
echo.

streamlit run app.py

REM Keep the window open if Streamlit exits with an error.
if errorlevel 1 (
    echo.
    echo [FlowScope] The app exited with an error. See the messages above.
    pause
)

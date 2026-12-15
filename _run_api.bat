@echo off
REM Helper: run the FlowScope backend API. Launched by start_webapp.bat.
REM Keep this window open while using the app.
cd /d "%~dp0"
call ".venv\Scripts\activate.bat"
REM Print a Python traceback even if the process crashes in native code (numpy etc.).
set PYTHONFAULTHANDLER=1
REM One BLAS thread per call: many parallel numpy calls could crash the API.
set OPENBLAS_NUM_THREADS=1
set OMP_NUM_THREADS=1
set MKL_NUM_THREADS=1
echo [FlowScope API] http://127.0.0.1:8000   (close this window to stop)
python -c "import struct, sys; print('[FlowScope API] Python', sys.version.split()[0], str(struct.calcsize('P') * 8) + '-bit')"
python -X faulthandler -m uvicorn backend.main:app --port 8000
echo.
echo [FlowScope API] The API has stopped (exit code %ERRORLEVEL%).
echo [FlowScope API] Copy the messages above when reporting the problem.
pause

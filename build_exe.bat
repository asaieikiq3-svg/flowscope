@echo off
setlocal
REM ==================================================================
REM  Build FlowScope.exe (for the lab LAN). Run on YOUR PC only.
REM  Needs: Python 3.11 (.venv), Node.js. Output: build\exe\FlowScope\
REM  Then run publish_to_lan.bat to put it on the LAN disk.
REM  Bump the number in VERSION before building a new release.
REM ==================================================================
cd /d "%~dp0"
set /p VER=<VERSION
echo [build] FlowScope %VER%

if not exist ".venv\Scripts\activate.bat" python -m venv .venv
call ".venv\Scripts\activate.bat"
python -m pip install -q -r requirements.txt -r backend\requirements.txt pyinstaller
if errorlevel 1 goto fail

echo [build] Building the web screen ...
pushd frontend
if not exist "node_modules" call npm install --no-audit --no-fund
if errorlevel 1 goto fail_popd
call npx vite build
if errorlevel 1 goto fail_popd
popd

echo [build] Packaging with PyInstaller - several minutes ...
pyinstaller --noconfirm --clean --console --name FlowScope ^
  --distpath build\exe --workpath build\work --specpath build ^
  --add-data "%~dp0frontend\dist;frontend\dist" ^
  --add-data "%~dp0VERSION;." ^
  --collect-submodules backend ^
  --collect-submodules flowscope ^
  --collect-submodules uvicorn ^
  --collect-submodules statsmodels ^
  --collect-submodules patsy ^
  --collect-all scikit_posthocs ^
  --exclude-module streamlit --exclude-module plotly --exclude-module tkinter ^
  flowscope_app.py
if errorlevel 1 goto fail

echo [build] Self-test of the packaged app ...
build\exe\FlowScope\FlowScope.exe --selftest
if errorlevel 1 goto fail

echo.
echo [build] Done: build\exe\FlowScope\FlowScope.exe  (version %VER%)
echo [build] Next: publish_to_lan.bat
pause
exit /b 0

:fail_popd
popd
:fail
echo [build] FAILED - see the messages above.
pause
exit /b 1

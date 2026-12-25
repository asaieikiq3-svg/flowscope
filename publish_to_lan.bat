@echo off
setlocal EnableDelayedExpansion
REM ==================================================================
REM  Copy the built app (build_exe.bat) to the lab LAN disk.
REM  Usage: publish_to_lan.bat "\\lab-nas\software\FlowScope"
REM  (the folder is remembered in lan_target.txt for next time)
REM
REM  LAN layout:  FlowScope_<VERSION>\  <- users COPY this folder anywhere
REM                 FlowScope.exe, _internal\, README*.txt
REM               latest.txt           <- newest version (written LAST)
REM               README.txt / README_ja.txt
REM               FlowScope.bat        <- optional auto-copy launcher
REM
REM  The LAN path is only used as !LAN! (delayed expansion) and inside
REM  quotes, so paths with & ( ) spaces or Japanese characters work.
REM ==================================================================
cd /d "%~dp0"
set /p VER=<VERSION
set "LAN=%~1"

if not "!LAN!"=="" goto have_lan
if not exist lan_target.txt goto ask_lan
set /p LAN=<lan_target.txt
echo [publish] Last LAN folder: "!LAN!"
choice /c YN /m "Use this folder"
if errorlevel 2 set "LAN="
if not "!LAN!"=="" goto have_lan
:ask_lan
set /p LAN=LAN folder for FlowScope: 
:have_lan
REM strip surrounding quotes and a trailing backslash
set "LAN=!LAN:"=!"
if "!LAN:~-1!"=="\" set "LAN=!LAN:~0,-1!"
if "!LAN!"=="" goto fail
if not exist "!LAN!\" (
  echo [publish] Folder not found:
  echo   "!LAN!"
  goto fail
)
>lan_target.txt echo(!LAN!

if not exist "build\exe\FlowScope\FlowScope.exe" (
  echo [publish] build\exe\FlowScope\FlowScope.exe not found - run build_exe.bat first.
  goto fail
)
if not exist "build\exe\FlowScope\_internal\" (
  echo [publish] build\exe\FlowScope\_internal is missing - run build_exe.bat again.
  goto fail
)
set "DEST=!LAN!\FlowScope_%VER%"
if exist "!DEST!\FlowScope.exe" (
  echo [publish] Version %VER% already exists on the LAN disk.
  echo           Bump the number in VERSION and rebuild, or press Y to overwrite it.
  choice /c YN /m "Overwrite %VER%"
  if errorlevel 2 goto fail
)

echo [publish] Copying FlowScope %VER% to:
echo   "!DEST!"
robocopy "build\exe\FlowScope" "!DEST!" /MIR /NFL /NDL /NP /R:2 /W:2
if errorlevel 8 goto fail
if not exist "!DEST!\FlowScope.exe" goto fail
REM Readme files inside the app folder.
copy /y "lan\README_app.txt" "!DEST!\README.txt" >nul
copy /y "lan\README_app_ja.txt" "!DEST!\README_ja.txt" >nul
copy /y "MANUAL_ja.md" "!DEST!\MANUAL_ja.md" >nul
copy /y "MANUAL.md" "!DEST!\MANUAL.md" >nul
copy /y "lan\FlowScope.bat" "!LAN!\FlowScope.bat" >nul
if errorlevel 1 goto fail
copy /y "lan\README_LAN.txt" "!LAN!\README.txt" >nul
copy /y "lan\README_LAN_ja.txt" "!LAN!\README_ja.txt" >nul
copy /y "MANUAL_ja.md" "!LAN!\MANUAL_ja.md" >nul
REM latest.txt last: users switch only after the copy is complete.
>"!LAN!\latest.txt" echo %VER%

echo.
echo [publish] Done. Users copy this folder to their PC:
echo   "!DEST!"
echo [publish] Tell the users that a new version is here; they copy the new folder.
echo [publish] Old FlowScope_x.y.z folders can be deleted when nobody needs them.
pause
exit /b 0

:fail
echo [publish] Not published.
pause
exit /b 1

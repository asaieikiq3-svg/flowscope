@echo off
setlocal EnableDelayedExpansion
REM ==================================================================
REM  FlowScope - OPTIONAL auto launcher (lives on the LAN disk).
REM  The usual way is to copy a FlowScope_<version> folder anywhere you
REM  like. This launcher instead copies the newest version to
REM  %LOCALAPPDATA%\FlowScope\app automatically and runs it. Your data and sessions stay on your PC:
REM  %LOCALAPPDATA%\FlowScope  (not shared with others).
REM
REM  Paths are only used as !VAR! (delayed expansion) and inside quotes,
REM  so LAN folders with & ( ) spaces or Japanese characters work.
REM ==================================================================
set "SHARE=%~dp0"
set "SELF=%~f0"
set "VER="
if exist "!SHARE!latest.txt" set /p VER=<"!SHARE!latest.txt"
if "!VER!"=="" (
  echo [FlowScope] latest.txt not found next to this file.
  pause
  exit /b 1
)
set "LOCAL=%LOCALAPPDATA%\FlowScope\app"
set "TARGET=!LOCAL!\!VER!"
if exist "!TARGET!\FlowScope.exe" goto run

echo [FlowScope] Copying version !VER! to this PC - first time or after an update, about a minute ...
if not exist "!LOCAL!" mkdir "!LOCAL!"
if exist "!TARGET!.partial" rmdir /s /q "!TARGET!.partial"
robocopy "!SHARE!FlowScope_!VER!" "!TARGET!.partial" /E /NFL /NDL /NJH /NJS /NP /R:2 /W:2
if errorlevel 8 goto copy_fail
if not exist "!TARGET!.partial\FlowScope.exe" goto copy_fail
REM Rename only after a complete copy, so a broken copy is never started.
ren "!TARGET!.partial" "!VER!"
if errorlevel 1 goto copy_fail

REM Remove older local versions (a running one is locked and simply stays).
for /d %%d in ("!LOCAL!\*") do if /i not "%%~nxd"=="!VER!" rmdir /s /q "%%d" 2>nul

REM Desktop shortcut to THIS launcher (once), so updates keep working.
REM The paths go to PowerShell through environment variables (no quoting issues).
if not exist "%USERPROFILE%\Desktop\FlowScope.lnk" (
  set "FS_LNK_TARGET=!SELF!"
  set "FS_LNK_ICON=!TARGET!\FlowScope.exe"
  powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\FlowScope.lnk'); $s.TargetPath=$env:FS_LNK_TARGET; $s.IconLocation=$env:FS_LNK_ICON+',0'; $s.Save()" >nul 2>nul
)

:run
start "FlowScope" "!TARGET!\FlowScope.exe"
exit /b 0

:copy_fail
echo [FlowScope] Could not copy from the LAN disk:
echo   "!SHARE!FlowScope_!VER!"
echo   Check that the LAN disk is reachable and try again.
pause
exit /b 1

@echo off
setlocal
REM ==================================================================
REM  Copy the built app (build_exe.bat) to the lab LAN disk.
REM  Usage: publish_to_lan.bat \\lab-nas\software\FlowScope
REM  (the folder is remembered in lan_target.txt for next time)
REM
REM  LAN layout:  FlowScope.bat   <- users double-click this
REM               latest.txt      <- version users get (written LAST)
REM               versions\<VERSION>\FlowScope.exe ...
REM ==================================================================
cd /d "%~dp0"
set /p VER=<VERSION
set "LAN=%~1"
if "%LAN%"=="" if exist lan_target.txt set /p LAN=<lan_target.txt
if "%LAN%"=="" set /p LAN=LAN folder for FlowScope (e.g. \\lab-nas\software\FlowScope): 
if "%LAN%"=="" goto fail
>lan_target.txt echo %LAN%

if not exist "build\exe\FlowScope\FlowScope.exe" (
  echo [publish] build\exe\FlowScope\FlowScope.exe not found - run build_exe.bat first.
  goto fail
)
if exist "%LAN%\versions\%VER%" (
  echo [publish] Version %VER% already exists on the LAN disk.
  echo           Bump the number in VERSION and rebuild, or press Y to overwrite it.
  choice /c YN /m "Overwrite %VER%"
  if errorlevel 2 goto fail
)

echo [publish] Copying FlowScope %VER% to %LAN% ...
robocopy "build\exe\FlowScope" "%LAN%\versions\%VER%" /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:2
if errorlevel 8 goto fail
copy /y "lan\FlowScope.bat" "%LAN%\FlowScope.bat" >nul
copy /y "lan\README_LAN.txt" "%LAN%\README.txt" >nul
REM latest.txt last: users switch only after the copy is complete.
>"%LAN%\latest.txt" echo %VER%

echo.
echo [publish] Done. Users get %VER% the next time they start %LAN%\FlowScope.bat
echo [publish] Older versions stay in %LAN%\versions\ - delete them when nobody needs them.
pause
exit /b 0

:fail
echo [publish] Not published.
pause
exit /b 1

@echo off
setlocal

title Claw AI Studio - STOP

set "ROOT=D:\LocalAI"
set "CONFIG=%ROOT%\Config"

echo ================================
echo       STOPPING CLAW AI
echo ================================

echo.
echo [1/3] Stopping React...

if exist "%CONFIG%\frontend.pid" (
    set /p PID=<"%CONFIG%\frontend.pid"
    call :killtree %PID%
    del "%CONFIG%\frontend.pid"
)

echo.
echo [2/3] Stopping FastAPI...

if exist "%CONFIG%\backend.pid" (
    set /p PID=<"%CONFIG%\backend.pid"
    call :killtree %PID%
    del "%CONFIG%\backend.pid"
)

echo.
echo [3/3] Stopping Ollama...

call "%ROOT%\Scripts\STOP.bat"

echo.
echo Claw AI Studio shutdown requested.
pause
exit /b

:killtree
taskkill /PID %1 /T /F >nul 2>&1
exit /b

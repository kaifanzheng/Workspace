@echo off
setlocal

title Claw AI Studio - START

set "ROOT=D:\LocalAI"
set "BACKEND=%ROOT%\Workspace\backend"
set "FRONTEND=%ROOT%\Workspace\frontend"
set "SCRIPTS=%ROOT%\Scripts"
set "CONFIG=%ROOT%\Config"

echo ================================
echo       CLAW AI STUDIO
echo ================================

if not exist "%BACKEND%\.venv\Scripts\python.exe" (
    echo Backend environment missing.
    pause
    exit /b 1
)

if not exist "%FRONTEND%\node_modules" (
    echo Frontend dependencies missing.
    pause
    exit /b 1
)

echo.
echo [1/3] Starting Ollama...

call "%SCRIPTS%\START.bat"

if errorlevel 1 (
    echo Ollama failed to start.
    exit /b 1
)

echo.
echo [2/3] Starting FastAPI...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "$p=Start-Process -FilePath '%BACKEND%\.venv\Scripts\python.exe' -ArgumentList @('-m','uvicorn','main:app','--host','0.0.0.0','--port','8000') -WorkingDirectory '%BACKEND%' -WindowStyle Hidden -RedirectStandardOutput '%ROOT%\Logs\backend.log' -RedirectStandardError '%ROOT%\Logs\backend-error.log' -PassThru; $p.Id | Set-Content '%CONFIG%\backend.pid'"

timeout /t 3 /nobreak >nul

curl.exe -s http://127.0.0.1:8000/api/health

echo.
echo.
echo [3/3] Starting React frontend...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "$p=Start-Process -FilePath 'npm.cmd' -ArgumentList @('run','dev','--','--host','0.0.0.0') -WorkingDirectory '%FRONTEND%' -WindowStyle Hidden -RedirectStandardOutput '%ROOT%\Logs\frontend.log' -RedirectStandardError '%ROOT%\Logs\frontend-error.log' -PassThru; $p.Id | Set-Content '%CONFIG%\frontend.pid'"

timeout /t 5 /nobreak >nul

echo.
echo ================================
echo       APPLICATION STARTED
echo ================================
echo.
echo Local: http://localhost:5173
echo API:   http://localhost:8000/api/health
echo.
echo Find your LAN IP using ipconfig.
echo.
echo Use APP-STOP.bat to shut down.
echo.
pause

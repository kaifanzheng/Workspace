@echo off
title Claw AI Studio - STATUS

echo ================================
echo       CLAW AI STUDIO STATUS
echo ================================

echo.
echo OLLAMA:
curl.exe -s --max-time 2 http://127.0.0.1:11434/api/tags

echo.
echo.
echo FASTAPI:
curl.exe -s --max-time 2 http://127.0.0.1:8000/api/health

echo.
echo.
echo FRONTEND:
curl.exe -s --max-time 2 http://127.0.0.1:5173

echo.
pause
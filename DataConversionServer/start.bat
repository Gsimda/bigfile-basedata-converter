@echo off
chcp 65001 >nul
title BigFile SQL Converter - Server
cd /d "%~dp0"

echo ============================================
echo   BigFile SQL Converter  -  Server
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node.js 18+ first.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] node_modules missing, installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo [INFO] Starting server ...
echo [INFO] Health check : http://127.0.0.1:3000/health
echo [INFO] Stop server  : press Ctrl+C
echo.

call npm start

echo.
echo [INFO] Server stopped.
pause

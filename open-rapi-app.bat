@echo off
title Rapi.app — Server
cd /d "%~dp0"

:: Check Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo ❌ Node.js belum terinstall!
    echo.
    echo Download di: https://nodejs.org
    echo Pilih versi LTS, install, lalu coba lagi.
    pause
    start https://nodejs.org
    exit
)

echo ✅ Menjalankan Rapi.app...
echo.
echo 🌐 Buka browser di: http://127.0.0.1:4173
echo 💡 Untuk install di desktop: klik ikon ⊕ di address bar Chrome
echo.
echo Tekan Ctrl+C untuk stop server.
echo.

start "" "http://127.0.0.1:4173"
timeout /t 1 /nobreak >nul
node server.js
pause

@echo off
title FITMIND
cd /d "%~dp0"
where node >nul 2>nul || (echo. & echo   Please install Node.js 22 or newer from https://nodejs.org and run this again. & echo. & pause & exit /b 1)
echo.
echo   Starting FITMIND... If Windows asks about the firewall, allow "Private networks" so your phone can connect.
node scripts\start.mjs
pause

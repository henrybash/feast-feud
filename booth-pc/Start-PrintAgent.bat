@echo off
title Thanksgiving Print Agent
cd /d "%~dp0"
:loop
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0print-agent.ps1"
echo.
echo Print agent stopped. Restarting in 5 seconds (close this window to stop it)...
timeout /t 5 /nobreak >nul
goto loop

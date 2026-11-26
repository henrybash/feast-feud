@echo off
title Thanksgiving Reunion server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo First run: installing...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
start "" "http://localhost:3000/"
echo Leave this window open during the party. Close it to stop everything.
node server.js
pause

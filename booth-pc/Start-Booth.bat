@echo off
title Thanksgiving Photo Booth
cd /d "%~dp0"

rem Reads BOOTH_URL and BOOTH_KEY from booth-settings.txt (next to this file).
set BOOTH_URL=
set BOOTH_KEY=
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("booth-settings.txt") do (
  if /i "%%a"=="BOOTH_URL" set BOOTH_URL=%%b
  if /i "%%a"=="BOOTH_KEY" set BOOTH_KEY=%%b
)
if "%BOOTH_URL%"=="" (
  echo Set BOOTH_URL in booth-settings.txt first.
  pause
  exit /b 1
)
if "%BOOTH_URL:~-1%"=="/" set BOOTH_URL=%BOOTH_URL:~0,-1%

echo Starting the print agent...
start "Thanksgiving Print Agent" /min "%~dp0Start-PrintAgent.bat"

rem With a booth key, open the pairing page: it pairs this computer by itself and then shows the booth.
set OPEN=%BOOTH_URL%/booth/
if not "%BOOTH_KEY%"=="" set OPEN=%BOOTH_URL%/pair-booth#k=%BOOTH_KEY%

set CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe
if not exist "%CHROME%" set CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe
if not exist "%CHROME%" set CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe
if not exist "%CHROME%" (
  echo Chrome not found - opening the booth in your default browser. Press F11 for full screen.
  echo If it asks for a booth key, type: %BOOTH_KEY%
  start "" "%BOOTH_URL%/booth/"
  exit /b 0
)

rem Plain http addresses (other than https) need this flag or Chrome blocks the camera.
set EXTRA=
if /i "%BOOTH_URL:~0,5%"=="http:" set EXTRA=--unsafely-treat-insecure-origin-as-secure=%BOOTH_URL%

echo Opening the booth full screen. Press Alt+F4 to close it.
start "" "%CHROME%" --kiosk --kiosk-printing --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --user-data-dir="%LocalAppData%\ThanksgivingBoothChrome" %EXTRA% "%OPEN%"
exit /b 0

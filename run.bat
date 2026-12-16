@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Nebula Torrent

where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Python not found. Install Python 3.10+ from https://python.org
  echo   and tick "Add python.exe to PATH" during setup.
  echo.
  pause
  exit /b 1
)

python -c "import libtorrent, webview" >nul 2>nul
if errorlevel 1 (
  echo Installing dependencies, please wait...
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo   Could not install dependencies. Check the internet connection.
    echo.
    pause
    exit /b 1
  )
)

where pythonw.exe >nul 2>nul
if not errorlevel 1 (
  start "" pythonw.exe main.py
) else (
  start "" python.exe main.py
)
exit /b 0

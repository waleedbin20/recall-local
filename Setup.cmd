@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  python install.py --interactive
) else (
  py -3 install.py --interactive
)
if errorlevel 1 pause

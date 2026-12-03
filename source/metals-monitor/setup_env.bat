@echo off
setlocal
cd /d "%~dp0"

if exist ".runtime\python311\python.exe" (
  ".runtime\python311\python.exe" -m venv .venv
) else (
  python -m venv .venv
)

".venv\Scripts\python.exe" -m pip install --upgrade pip setuptools wheel
".venv\Scripts\python.exe" -m pip install -r requirements.txt

pause

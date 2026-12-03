@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Please run setup_env.bat first.
  exit /b 1
)

".venv\Scripts\python.exe" -m PyInstaller ^
  --onefile ^
  --name "AI量化" ^
  scripts\ai_quant_chinese.py

if not exist "dist\configs" mkdir "dist\configs"
copy /Y "configs\config.json" "dist\configs\config.json"

pause

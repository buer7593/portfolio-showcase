@echo off
setlocal
cd /d "%~dp0"

if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" scripts\ai_quant_chinese.py
) else (
  python scripts\ai_quant_chinese.py
)

pause

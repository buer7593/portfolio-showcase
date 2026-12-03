@echo off
setlocal
set "PROJECT_DIR=%~dp0.."
set "PYTHON_EXE=python"
if exist "%PROJECT_DIR%\.runtime\python311\python.exe" set "PYTHON_EXE=%PROJECT_DIR%\.runtime\python311\python.exe"
if not exist "%PROJECT_DIR%\.venv\Scripts\python.exe" "%PYTHON_EXE%" -m venv "%PROJECT_DIR%\.venv"
"%PROJECT_DIR%\.venv\Scripts\python.exe" -m pip install --no-cache-dir -r "%PROJECT_DIR%\python_core\requirements.txt"
exit /b %ERRORLEVEL%

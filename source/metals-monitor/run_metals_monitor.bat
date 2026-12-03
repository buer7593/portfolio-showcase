@echo off
setlocal
cd /d "%~dp0"

if exist ".venv\Scripts\streamlit.exe" (
  ".venv\Scripts\streamlit.exe" run src\metals_monitor\app.py --server.address 127.0.0.1 --server.port 8501 --client.toolbarMode minimal
) else (
  streamlit run src\metals_monitor\app.py --server.address 127.0.0.1 --server.port 8501 --client.toolbarMode minimal
)

pause

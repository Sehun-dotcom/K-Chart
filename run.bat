@echo off
cd /d "%~dp0"

rem First run on this PC: create .venv and install packages
if not exist ".venv\Scripts\python.exe" (
  echo [setup] creating .venv ...
  python -m venv .venv || goto :fail
  ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :fail
)

echo [run] http://127.0.0.1:8765  (close this window to stop)
start "" http://127.0.0.1:8765
".venv\Scripts\python.exe" -m uvicorn server.main:app --host 127.0.0.1 --port 8765
pause
exit /b

:fail
echo [error] setup failed. Check that Python 3.12 is installed.
pause

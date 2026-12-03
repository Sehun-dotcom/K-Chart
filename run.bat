@echo off
cd /d "%~dp0"

rem First run on this PC: create .venv and install packages
rem "python" may be the Microsoft Store shortcut (not real Python), so fall back to "py -3"
if exist ".venv\Scripts\python.exe" goto :run
set "PY="
python -c "import sys" >nul 2>&1 && set "PY=python"
if not defined PY py -3 -c "import sys" >nul 2>&1 && set "PY=py -3"
if not defined PY goto :fail
if not exist ".venv\Scripts\python.exe" (
  echo [setup] creating .venv with %PY% ...
  %PY% -m venv .venv || goto :fail
  ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :fail
)

:run
echo [run] http://127.0.0.1:8765  (close this window to stop)
start "" http://127.0.0.1:8765
".venv\Scripts\python.exe" -m uvicorn server.main:app --host 127.0.0.1 --port 8765
pause
exit /b

:fail
echo [error] setup failed. Install Python 3 from python.org (not the Microsoft Store shortcut).
pause

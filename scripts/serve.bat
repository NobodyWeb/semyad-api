@echo off
rem Start the always-on data service in the background (no console window).
rem API: http://127.0.0.1:8770  —  refreshes every REFRESH_MINUTES (default 60).
cd /d "%~dp0.."
start "" /b pythonw "scrape\api.py"

@echo off
rem One refresh, for Task Scheduler (hourly) if you do not want a server running.
cd /d "%~dp0.."
python "scrape\refresh.py" >> "data\refresh.log" 2>&1

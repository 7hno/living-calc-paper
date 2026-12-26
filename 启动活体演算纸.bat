@echo off
chcp 65001 >nul
cd /d "%~dp0"
python "%~dp0launch_local.py"
if errorlevel 1 (
  echo 未检测到 Python，正在直接用默认浏览器打开 index.html ...
  start "" "%~dp0index.html"
)

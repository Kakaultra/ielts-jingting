@echo off
rem 雅思精听工具 —— 本地启动
rem 用途：本地预览/自测。要部署到线上请用 GitHub Pages 等（见使用说明）。
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动雅思精听工具...
echo 请稍候，浏览器会自动打开 http://localhost:8818
echo 按 Ctrl+C 可停止服务。
start "" http://localhost:8818
node server.js
pause

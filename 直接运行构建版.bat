@echo off
chcp 65001 >nul
title BD Music · 运行已构建版本

cd /d "%~dp0"

if not exist out\main\index.js (
    echo out\ 目录还没有构建产物，先运行 打包绿色版.bat 或执行 npm run build
    pause
    exit /b 1
)

echo 启动 BD Music（生产构建）...
call npx.cmd electron .

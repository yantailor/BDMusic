@echo off
chcp 65001 >nul
title BD Music · 开发预览

cd /d "%~dp0"

if not exist node_modules (
    echo [1/2] 首次运行，正在安装依赖...
    call npm.cmd install --registry=https://registry.npmmirror.com || goto :err
    echo.
) else (
    echo [1/2] 依赖已就绪，跳过安装。
)

echo.
echo [2/2] 启动 BD Music 开发预览...
echo.
echo   启动后会自动弹出 Electron 桌面窗口。
echo   如果要在浏览器看界面，可访问 http://localhost:5173
echo   关闭本窗口即可停止。
echo.

call npm.cmd run dev
goto :eof

:err
echo.
echo ! 出错了，请检查网络或手动运行 npm install
pause

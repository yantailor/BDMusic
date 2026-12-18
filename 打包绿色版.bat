@echo off
chcp 65001 >nul
title BD Music · 打包绿色免安装版

cd /d "%~dp0"

if not exist node_modules (
    echo [1/3] 首次运行，正在安装依赖...
    call npm.cmd install --registry=https://registry.npmmirror.com || goto :err
)

echo.
echo [2/3] electron-vite 构建三进程...
call npm.cmd run build || goto :err

echo.
echo [3/3] 生成绿色免安装版到 release\win-unpacked\ ...
call npx.cmd electron-builder --win --dir || goto :err

echo.
echo ============================================================
echo  打包完成！
echo  可执行文件在: release\win-unpacked\BD-Music.exe
echo  双击即用，无需安装。
echo ============================================================
echo.
pause
exit /b 0

:err
echo.
echo ! 打包失败了，看上面的错误提示。
pause
exit /b 1

@echo off
chcp 65001 >nul
title BD Music · 打包 macOS 版本

cd /d "%~dp0"

if not exist node_modules (
    echo [1/3] 首次运行，正在安装依赖...
    call npm.cmd install --registry=https://registry.npmmirror.com || goto :err
)

echo.
echo [2/3] electron-vite 构建三进程...
call npm.cmd run build || goto :err

echo.
echo [3/3] 生成 macOS 安装包到 release\ ...
echo.
echo   ⚠️  Windows 上跨平台产出 Mac 包：
echo      会自动生成 dmg（安装镜像）和 zip（解压即用）
echo      架构：x64 (Intel Mac) + arm64 (Apple Silicon)
echo.
echo   ⚠️  未签名的 Mac 应用第一次打开需要：
echo      右键 BD Music.app → 打开 → 确认「仍要打开」
echo      （Gatekeeper 限制，正式分发时需要 Apple Developer 证书签名）
echo.

call npx.cmd electron-builder --mac || goto :err

echo.
echo ============================================================
echo  macOS 打包完成！产物在 release\ 目录下：
echo    BD-Music-1.0.0-x64.dmg     - Intel Mac 安装镜像
echo    BD-Music-1.0.0-arm64.dmg   - Apple Silicon (M1/M2/M3) 安装镜像
echo    BD-Music-1.0.0-x64.zip     - Intel Mac 免安装
echo    BD-Music-1.0.0-arm64.zip   - Apple Silicon 免安装
echo ============================================================
echo.
pause
exit /b 0

:err
echo.
echo ! 打包失败，看上面的错误提示。
pause
exit /b 1

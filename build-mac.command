#!/bin/bash
# ============================================================
#  BD Music · macOS 一键打包脚本
#  用法：双击本文件；或在「终端」里执行 bash build-mac.command
#  流程：检查环境 -> 安装依赖 -> 构建 -> 产出 dmg / zip
# ============================================================

# 进入脚本所在目录，保证从任何位置双击都能找到项目
cd "$(dirname "$0")" || { echo "无法进入脚本所在目录"; exit 1; }
ROOT="$(pwd)"

STEP="启动"

pause_close() {
  echo
  if [ -t 0 ]; then
    read -r -n 1 -s -p "按任意键关闭这个窗口…" || true
  fi
  echo
}

fail() {
  echo
  echo "❌ 打包失败：$1"
  echo "   卡住的步骤：$STEP"
  if [ -n "$2" ]; then
    echo "   建议：$2"
  fi
  echo
  echo "   把窗口里最后的报错整段截图，发给开发者即可。"
  pause_close
  exit 1
}

clear
echo "============================================"
echo "        BD Music · macOS 打包工具"
echo "============================================"
echo

# ---------- 第 1 步：检查环境 ----------
STEP="检查 Node.js 环境"
echo "── 第 1/4 步：检查 Node.js 环境"

if ! command -v node >/dev/null 2>&1; then
  fail "这台 Mac 上还没有安装 Node.js" \
       "先安装 Node.js 20 LTS：https://nodejs.org/zh-cn/download （下载 macOS 的 .pkg，双击一路“继续”，装完重新双击本脚本）"
fi

NODE_VER="$(node -v 2>/dev/null)"
NODE_MAJOR="$(printf '%s' "$NODE_VER" | sed 's/^v//' | cut -d. -f1)"
case "$NODE_MAJOR" in
  ''|*[!0-9]*)
    fail "无法识别 Node.js 版本（$NODE_VER）" \
         "建议卸载后重新安装 Node.js 20 LTS：https://nodejs.org/zh-cn/download"
    ;;
esac
if [ "$NODE_MAJOR" -lt 18 ]; then
  fail "Node.js 版本太低（$NODE_VER），需要 18 或更高" \
       "去 https://nodejs.org/zh-cn/download 安装 20 LTS，装完重新双击本脚本"
fi
if ! command -v npm >/dev/null 2>&1; then
  fail "找不到 npm" "npm 是随 Node.js 一起安装的，请重新安装 Node.js 20 LTS 后重试"
fi

echo "   Node.js $NODE_VER ，npm $(npm -v)"
echo "   系统架构：$(uname -m)（arm64 = 苹果芯片，x86_64 = Intel）"
echo

# ---------- 第 2 步：安装依赖 ----------
STEP="安装依赖（npm install）"
echo "── 第 2/4 步：安装依赖（首次需要几分钟，会下载 Electron，请保持联网）"

if [ ! -f package.json ]; then
  fail "当前目录找不到 package.json" \
       "请确认解压后 build-mac.command 和 package.json 在同一个文件夹里，并把整个文件夹一起拷贝到 Mac 上"
fi

# 国内镜像，加速 npm 与 Electron 下载
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

if ! npm install --no-audit --no-fund --registry=https://registry.npmmirror.com; then
  echo
  echo "⚠️  使用镜像安装失败，改用官方源重试一次…"
  if ! npm install --no-audit --no-fund; then
    fail "npm install 失败" \
         "检查网络是否可用；公司/校园网若要求代理证书会失败；也可以手动在终端执行：npm install --registry=https://registry.npmmirror.com"
  fi
fi
echo "   依赖安装完成"
echo

# ---------- 第 3 步：构建打包 ----------
STEP="构建并生成 dmg（npm run build:mac）"
echo "── 第 3/4 步：构建并打包（需要几分钟，请勿关闭窗口）"

if ! CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:mac; then
  fail "构建或打包过程出错" \
       "最常见是网络中断导致 Electron 下载失败，直接重新双击本脚本再跑一次即可（已下载的部分会复用）；也请确认磁盘剩余空间大于 3GB"
fi
echo

# ---------- 第 4 步：检查产物 ----------
STEP="检查产物"
echo "── 第 4/4 步：检查产物"

FOUND=0
for f in "$ROOT"/release/*.dmg "$ROOT"/release/*.zip; do
  [ -e "$f" ] || continue
  FOUND=1
  SIZE="$(du -h "$f" | cut -f1)"
  echo "   $(basename "$f")  ($SIZE)"
done

if [ "$FOUND" -eq 0 ]; then
  fail "release 目录里没有生成 dmg" \
       "请把 release 目录里最后生成的文件名和窗口报错发给开发者"
fi

echo
echo "✅ 打包完成！产物目录：$ROOT/release"
if [ "$(uname -m)" = "arm64" ]; then
  echo "   这台 Mac 是苹果芯片（Apple Silicon），安装时请用文件名带 arm64 的 dmg。"
else
  echo "   这台 Mac 是 Intel 芯片，安装时请用文件名带 x64 的 dmg。"
fi
echo "   下一步：双击 dmg -> 把 BD Music 拖进「应用程序」-> 推出磁盘映像。"
echo

# 自动在访达里打开产物目录（终端环境下失败也不影响）
open "$ROOT/release" >/dev/null 2>&1 || true

pause_close
exit 0

# macOS 打包说明（从零到出包）

面向维护者的技术说明：在一台 macOS（包括 Windows 主机上的 macOS 虚拟机）上，从零环境把 BD Music 打成 `.dmg` 与 `.zip`。

打包配置全部在仓库根目录的 [electron-builder.yml](../electron-builder.yml) 的 `mac:` / `dmg:` 段，命令在 [package.json](../package.json) 的 `build:mac`。**Windows 段配置与此无关，不要因为打 mac 包去改 `win:` / `nsis:` / `portable:`。**

> 面向完全不懂开发的“小白版”图文步骤见仓库根目录的 [Mac打包说明.md](../Mac打包说明.md)（配套一键脚本 [build-mac.command](../build-mac.command)）。本文是给开发者看的版本。

---

## 1. 前置要求

| 项目 | 要求 | 说明 |
| --- | --- | --- |
| 系统 | macOS 11+（建议 12/13 及以上） | dmg 依赖系统自带 `hdiutil`、`ditto`，不需要完整 Xcode |
| Node.js | **20.x LTS**（最低 18；避免 23/25 这类非 LTS 奇数版本） | electron-vite 2.x + vite 5 在 Node 20 验证通过；Windows 侧对应 `E:\tools\node20` |
| npm | 随 Node 自带（10.x） | |
| 磁盘 | ≥ 3 GB 空闲 | 首次要下载 x64 与 arm64 两份 Electron 运行时（各约 100 MB） |
| 芯片 | 不限 | Intel 与 Apple Silicon 都能同时产出 x64 + arm64 两种包（Electron 为纯 JS，无原生模块需要编译） |

确认环境：

```bash
node -v      # v20.x.x
npm -v
uname -m     # x86_64 = Intel，arm64 = Apple Silicon
```

如果是全新安装的 Node，装完请**新开一个终端窗口**（否则 `node` 可能还不在 `PATH` 里）。

---

## 2. 安装依赖（含国内镜像）

在仓库根目录执行。国内网络建议先切镜像，能显著减少 `npm install` 与 Electron 下载的失败率：

```bash
cd /path/to/DBMusic

npm config set registry https://registry.npmmirror.com
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
export ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/

npm ci            # 有 package-lock.json，锁定版本，推荐
# 若 lock 与 package.json 不同步导致 npm ci 报错，改用：
# npm install --no-audit --no-fund
```

要点：

- `ELECTRON_MIRROR` 只影响 `electron` 二进制下载；`ELECTRON_BUILDER_BINARIES_MIRROR` 影响 electron-builder 自身要用的二进制（dmg、签名相关工具）。
- 三个变量只在当前终端会话有效。想固化可以写进 `~/.npmrc`（`electron_mirror=...`），但**不要**提交到仓库，避免影响别人和 CI。
- 网络正常时也可以完全不设镜像，用官方源。

---

## 3. 执行打包

```bash
npm run build:mac
```

等价于 `electron-vite build && electron-builder --mac`：先产出版本构建产物到 `out/`，再由 electron-builder 按 `electron-builder.yml` 的 `mac.target` 打 dmg + zip。

**未签名打包（当前默认场景，没有 Apple 开发者证书时用这条）：**

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:mac
```

`CSC_IDENTITY_AUTO_DISCOVERY=false` 让 electron-builder 不去钥匙串里探测证书，直接跳过签名，日志里会出现 `skipped macOS code signing`，这是**正常且期望**的。不设这个变量也能出包，只是会多一段探测/告警（万一虚拟机钥匙串里恰好有开发证书，还可能被误签成开发签名）。

与之配套，`electron-builder.yml` 里的 `mac.hardenedRuntime` 现在是 `false`：未签名包开着 hardened runtime 并不会更安全，反而会让 Gatekeeper 更容易判成“已损坏 / 无法验证”；正式签名时再把它改回 `true`，让“是否签名”和“是否 hardened”保持一致。

**常用变体：**

```bash
# 只出 .app，不压缩成 dmg/zip，用于快速验证配置与运行（最快）
npx electron-builder --mac --dir

# 只打某一个架构（调试用；正式出包不要加，yml 里已经写了 x64 + arm64）
npx electron-builder --mac --arm64
npx electron-builder --mac --x64
```

打包过程中涉及一次编译 + 两种架构的 Electron 下载，保持联网，别让机器睡眠。

---

## 4. 产物是什么、在哪

输出目录由 `directories.output: release` 决定，全部落在仓库的 `release/` 下：

```
release/
├── BD-Music-1.1.0-mac-x64.dmg       # Intel Mac 安装包（双击 → 拖进「应用程序」）
├── BD-Music-1.1.0-mac-arm64.dmg     # Apple Silicon 安装包
├── BD-Music-1.1.0-mac-x64.zip       # 免安装压缩版（解压即用）
├── BD-Music-1.1.0-mac-arm64.zip
├── mac/                             # x64 的 .app 与中间产物
├── mac-arm64/                       # arm64 的 .app 与中间产物
└── *.blockmap                       # 增量更新用，手动分发可忽略
```

产物里**不会**出现 `latest.yml` / `latest-mac.yml`：项目没有接入 `electron-updater`，`electron-builder.yml` 顶层写了 `publish: null`，显式关掉了这类更新元数据的生成（否则 builder 会从 git remote 推断出 GitHub 发布配置并自动写出，看上去像已支持自动更新）。将来真要做自动更新，再去掉这行并配置 `publish`。

- 文件名来自 `mac.artifactName: BD-Music-${version}-mac-${arch}.${ext}`，版本号取自 `package.json`。
- 给用户装哪个：Apple Silicon 用 `arm64`，Intel 用 `x64`。装错会提示“需要更新版本的 macOS”或直接无法启动。
- dmg 打开后是 `BD Music` 图标 + `Applications` 快捷方式（布局见 `dmg:` 段），拖进去即可完成安装。

---

## 5. 未签名包在 Gatekeeper 下怎么打开

未签名的包第一次运行一定会被拦，属于正常现象。按顺序尝试：

1. **右键打开**（最省事）：打开 dmg → 拖 `BD Music` 到「应用程序」→ 在 `BD Music` 上**右键 → 打开** → 弹窗里再点「打开」。之后就可以正常双击启动。
2. **系统设置放行**：提示“Apple 无法验证”时，打开 系统设置 → 隐私与安全性 → 滚到底部，点「仍要打开」，输入登录密码。
3. **去掉隔离属性**（提示“已损坏，无法打开”，或从浏览器/聊天工具下载的 zip 解压后）：

   ```bash
   xattr -dr com.apple.quarantine "/Applications/BD Music.app"
   ```

   对 zip 里的 app 也可以先解压、去隔离、再运行。
4. **补一个 ad-hoc 签名**（Apple Silicon 上偶发“已损坏”时最有效）：重命名/重新打包后的二进制在 arm64 上要求至少有临时签名。

   ```bash
   codesign --force --deep --sign - "/Applications/BD Music.app"
   ```

   对未打包的目录同样适用：`codesign --force --deep --sign - "release/mac-arm64/BD Music.app"`。

排查命令：

```bash
xattr -l "/Applications/BD Music.app"        # 看是否还带 com.apple.quarantine
codesign -dv --verbose=4 "/Applications/BD Music.app"   # 未签名会显示 code object is not signed at all
spctl -a -vvv "/Applications/BD Music.app"   # rejected 属正常（未签名/未公证）
```

---

## 6. 将来要正式签名 / 公证需要什么

现在的配置已经为未签名出包对齐好了：`mac.hardenedRuntime: false`（未签名包再开 hardened runtime，Gatekeeper 更容易判成“已损坏”），`mac.entitlements` / `mac.entitlementsInherit` 指向 [build/entitlements.mac.plist](../build/entitlements.mac.plist)。**正式签名时需要把 `hardenedRuntime` 改回 `true` 并保留 entitlements**，其余只需要提供证书与公证凭据。

**需要准备的：**

| 项目 | 内容 |
| --- | --- |
| 账号 | Apple Developer Program（个人/公司，99 美元/年） |
| 证书 | **Developer ID Application** 证书（给 App Store 之外分发用），从 developer.apple.com 生成后导出为 `.p12` |
| 公证凭据 | 三种方式任选其一：① Apple ID + App 专用密码 + Team ID；② App Store Connect API Key（`.p8` + Key ID + Issuer ID）；③ 已登录 `notarytool` 的钥匙串 profile |
| 机器 | 必须在 macOS 上签名（`codesign` / `xcrun notarytool` 只在 macOS 提供） |

**方式 A：环境变量注入证书（适合本地与 CI，推荐）**

```bash
export CSC_LINK=/绝对路径/DeveloperIDApplication.p12   # 或 base64 内容
export CSC_KEY_PASSWORD='p12 的密码'
npm run build:mac
```

**方式 B：证书已装进钥匙串**

```bash
security find-identity -v -p codesigning     # 确认能看到 "Developer ID Application: ..."
# 指定用哪张证书（mac.identity），或不指定让 electron-builder 自动挑
CSC_NAME="Developer ID Application: Your Name (TEAMID)" npm run build:mac
```

**公证**：electron-builder 25 内置 `notarize`，通过环境变量自动启用，无需改 yml：

```bash
export APPLE_ID=you@example.com
export APPLE_APP_SPECIFIC_PASSWORD=xxxx-xxxx-xxxx-xxxx
export APPLE_TEAM_ID=XXXXXXXXXX
# 或者用 API Key：
# export APPLE_API_KEY=/路径/AuthKey_XXXX.p8
# export APPLE_API_KEY_ID=XXXX
# export APPLE_API_ISSUER=xxxx-xxxx
npm run build:mac
```

如果某天需要显式控制，可在 `electron-builder.yml` 的 `mac:` 段加（当前**不需要**，加了反而会写死）：

```yaml
mac:
  identity: "Developer ID Application: Your Name (TEAMID)"
  notarize: true
```

**签名 + 公证后的验收：**

```bash
codesign -dv --verbose=4 "release/mac-arm64/BD Music.app"   # Authority 应为 Developer ID Application
spctl -a -vvv -t exec "release/mac-arm64/BD Music.app"      # 应输出 accepted / source=Notarized Developer ID
xcrun stapler validate "release/BD-Music-1.1.0-mac-arm64.dmg"  # 应输出 validate action worked
```

注意事项：

- 只签名不公证，用户第一次打开仍会遇到 Gatekeeper 提示（只是文案变成“无法验证开发者”，可以“仍要打开”）；只有 **签名 + 公证 + 装订（staple）** 才能做到双击无提示。
- 公证是逐架构、逐产物进行的，x64 与 arm64 各打一次，dmg 与 zip 都会送审，耗时明显长于本地打包。
- 公证会真的联网调用 Apple 服务，网络不通时会失败；失败通常是证书/凭据不对，而不是配置问题。
- 一旦开始正式签名，`CSC_IDENTITY_AUTO_DISCOVERY=false` 就不要再设了（它会强制跳过签名），同时把 `mac.hardenedRuntime` 改回 `true`。

---

## 7. 在 Windows 主机 + macOS 虚拟机里打包的注意事项

- **Windows 上无法交叉打 mac 包**。在 Windows 执行 `npm run build:mac` 一定失败：

  ```
  • loaded configuration  file=E:\DBMusic\electron-builder.yml
  ⨯ Build for macOS is supported only on macOS, please see https://electron.build/multi-platform-build
  ```

  这条报错出现在读取配置之后，说明配置本身解析正常，只是平台不支持——所以把仓库拷进 macOS 虚拟机再跑。
- 虚拟机磁盘建议 ≥ 40 GB：`node_modules`（约 600 MB）+ `release/`（4 个产物 + 两份 .app，约 1.5 GB）+ Electron 缓存（`~/Library/Caches/electron`，约 200 MB）。
- 通过共享文件夹/拖拽把仓库拷进虚拟机后，请在虚拟机内**重新解压/重新执行 `npm ci`**，不要直接复用 Windows 的 `node_modules`（平台二进制不同）。
- 虚拟机的芯片类型与目标产物无关：Intel 虚拟机与 Apple Silicon 虚拟机都会各出一份 x64、一份 arm64。
- 首次打包下载 electron 崩溃/超时时，直接重跑即可，缓存会复用。

---

## 8. 与 CI 的关系

[.github/workflows/build-mac.yml](../.github/workflows/build-mac.yml) 在 GitHub 的 `macos-15-intel` 上跑的就是同一条 `npm run build:mac`（并设了 `CSC_IDENTITY_AUTO_DISCOVERY=false`），产物从 `release/*.dmg`、`release/*.zip` 上传。本地/虚拟机出包流程与 CI 完全一致，差异只在依赖下载来源与是否签名。

---

## 9. 故障排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `Build for macOS is supported only on macOS` | 在 Windows/Linux 上执行 | 在 macOS（或 macOS 虚拟机）里执行 |
| `command not found: node` | Node 未安装或没重开终端 | 装 Node 20 LTS 后新开终端 |
| `npm ci` 报 lock 不一致 | `package-lock.json` 与 `package.json` 不同步 | 用 `npm install` 并提交更新后的 lock |
| 卡在下载 Electron 很久后失败 | 网络/镜像问题 | 设 `ELECTRON_MIRROR` 后重跑，或换网络 |
| `hdiutil: create failed - 设备上没有空间` | 磁盘不足 | 清理空间或换更大虚拟磁盘 |
| 打包成功但 dmg 里没有 App | `dmg.contents` 被改成只写了 `/Applications` 链接 | 确认 `dmg.contents` 第一项只写 `x/y`（不写 `path`），该项会被解析为 `BD Music.app` |
| 安装后打开提示“已损坏” | 未签名 + 隔离属性 / arm64 缺临时签名 | 见第 5 节，`xattr -dr` + `codesign --sign -` |
| 打开白屏/闪退 | 渲染层资源缺失或协议注册失败 | 先 `npm run build` 后 `npx electron-builder --mac --dir`，直接运行 `release/mac-arm64/BD Music.app` 看 `~/Library/Logs` 与终端输出 |

---

## 附：这份配置在 Windows 上做过的静态验证

macOS 目标无法在 Windows 上真正构建，因此这里用可本地执行的手段验证了配置正确性：

1. 用 electron-builder 25.1.8 自己的配置加载器（`app-builder-lib` 的 `getConfig`）解析 `electron-builder.yml`，通过 JSON Schema 校验，无告警。
2. 解析结果确认：`mac.target` = `dmg(x64, arm64)` + `zip(x64, arm64)`，`artifactName` 展开为 `release/BD-Music-1.1.0-mac-{x64,arm64}.{dmg,zip}`，`output=release`，`icon`/`entitlements` 文件均存在。
3. `npx electron-builder --mac --dir` 在 Windows 上的失败点停在“仅支持 macOS”的平台判断上（配置解析阶段已通过）。
4. 解析 `build/icon.icns`：ICNS 头长度与文件长度一致，含 `icp4/icp5/icp6/ic07~ic10/ic11~ic14` 全尺寸（含 @2x），macOS 图标要求满足。
5. `dmg-builder` 的 `computeDmgEntries` 逻辑确认 `dmg.contents` 中未写 `path` 的第一项会被解析为 `BD Music.app`（不会打出空 dmg）。

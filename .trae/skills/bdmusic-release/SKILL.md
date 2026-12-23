---
name: bdmusic-release
description: Run the BD Music release flow, from version bump and tag to local packaging. Use when the user says 发版, cut a release, bump version or package installers. Never publish without explicit approval.
---

# BD Music 发版

## 硬规则（优先于本文其余全部内容）

1. **升版本号、打 tag、往 `yantailor/BDMusic-releases` 发布 Release，这三件必须先停下来问用户，拿到明确同意后再动手。** 不确认不动。
2. **日常提交不用问**：改完代码、修完 bug，按主题直接 `git commit`，不需要每次征求同意。
3. **Release 攒批发布**：一个安装包约 70 MB，不要每个版本都往 release 仓库传。平时只做「提交 + 改版本 + tag + 本地打包」，等用户说「发吧」再一次性发。
4. **用户说「发版」不等于同意发布到 release 仓库。** 只有看到明确的「发 / 可以发 / 发吧」才算发布授权；在此之前最多做到本地打包那一步，然后停下来复述「已就绪，等你确认发布」。
5. **禁止 force push**，禁止改写远端历史。
6. 没有发布凭据时**只告知、不重试**；token 只从本机 `%USERPROFILE%\.bdmusic\bdm-token.txt`（旧命名 `release-token` / `release-token.txt` 只作兜底；或环境变量 `BDMUSIC_RELEASE_TOKEN`）读取，一律不进仓库、不进代码、不写进文档、不打印。
7. **推送失败先按第 4 步排查，别急着让用户登录**。用户主动发来的账号密码一律不接收、不使用——GitHub 已禁用密码推送，且密码进入聊天即算泄露，提示用户立刻改密码。凭据文件也只交给脚本自读，agent 不 materialize 其内容。
8. **两个仓库的凭据是两套**：推源码用系统凭据（Windows 凭据管理器），传安装包用 `~/.bdmusic` 里的发布 token。不要因为其中一个失败就去改另一个的权限。

「发版」这个词的边界：它允许你开始走准备流程（检查、质量门、改版本、打 tag、本地打包），但升版本号与打 tag 本身仍属于第 1 条要问的三件事，所以在动手前用一句话确认（这两项可以一起确认）；这次确认**不包含**发布 Release 的授权。

## 两个仓库，别搞混

| 仓库 | 放什么 | 谁推 |
| --- | --- | --- |
| `yantailor/BDMusic`（`origin`） | 源码、tag、CHANGELOG | `git push` |
| `yantailor/BDMusic-releases` | Release 正文 + 安装包附件 | `publish-release.mjs`（或 gh / 网页手动） |

客户端 `src/main/update.ts` 读 release 仓库最新 Release 的 `tag_name`、`body`、`assets`：`body` 原样当更新提示显示，`assets` 优先取名字含 `Setup` 的 exe，其次含 `portable` 的 exe。所以正文要写成人话，附件名必须保留 `Setup` / `portable` 这两个词，平台前缀由脚本统一加。

## 附件命名与平台

同一个版本的不同平台**共用一个版本 tag**（以后发 mac 版走 `--platform mac`，与 win 版共用同一个版本 tag，不另开 `v1.2.0-mac` 之类的 tag），靠附件名区分平台：

| 平台 | 附件名 | 来源（`release/` 里的产物） |
| --- | --- | --- |
| win（默认） | `BD-Music-<version>-win-x64-Setup.exe` | `BD-Music-Setup-<version>.exe` |
| win（默认） | `BD-Music-<version>-win-x64-portable.exe` | `BDMusic-<version>-Win64.exe` |
| mac | `BD-Music-<version>-mac-<arch>-Setup.dmg` | `BD-Music-<version>-mac-<arch>.dmg` |
| mac | `BD-Music-<version>-mac-<arch>-portable.zip` | `BD-Music-<version>-mac-<arch>.zip` |

`<arch>` 是 `x64` / `arm64`，从 `release/` 里实际存在的文件推断；dmg 与 zip 缺一个就报错并列出缺哪个文件。Release 标题是 `BD Music <version> (<平台显示名>)`，如 `BD Music 1.2.0 (Windows)`；多平台共存时是 `BD Music 1.2.0 (Windows, macOS)`。正文第一行固定是平台与架构（`平台：Windows x64` / `平台：macOS x64、arm64`），空一行后接 CHANGELOG 原文。

人话版说明在 [docs/release.md](../../../docs/release.md)：网页上手动发 Release 的点击步骤只写在那份文档里，本文只写命令与校验点。两边是同一条流程，改任何一步必须同步改那份文档。


---

## 第 0 步：切到 Node 20（每开一个新终端都要做）

默认 `node` 是 v16，vite 5 会在启动时报 `crypto.getRandomValues is not a function`。

```powershell
$env:Path = 'E:\tools\node20;' + $env:Path
node -v      # 必须 v20.x
npm -v
```

cmd 里等价写法：`set PATH=E:\tools\node20;%PATH%`。

**校验点**：`node -v` 打印 v20.x。若仍是 v16，后面所有命令都不可信，先解决这一步。

## 第 1 步：前置检查

```powershell
git status --short          # 期望：空输出（工作区干净）
git rev-parse --abbrev-ref HEAD   # 期望：main
git fetch origin
git status -sb              # 期望：## main...origin/main（无 ahead / behind）
```

**校验点**：

- 有未提交改动 → 先按主题提交，或确认哪些该丢弃；不要带着半成品发版。
- `ahead` → 上一批还没推上去，先走第 4 步推送。
- `behind` → `git pull --rebase`（不要 merge 出一个发版无关的合并提交，也不要 force）。

## 第 2 步：质量门（不通过就停）

```powershell
npm run typecheck
npm run build
```

**校验点**：两条命令都以退出码 0 结束，`out/main`、`out/preload`、`out/renderer` 都有产物。红了一条就修完重跑，别绕过。

## 第 3 步：版本号与 CHANGELOG（需同意）

```powershell
npm version 1.2.1 --no-git-tag-version
```

用 npm 改，它会同时写 `package.json` 和 `package-lock.json`；手改常漏 lock 文件。版本号规则：加功能升次版本号（1.1.0 → 1.2.0），只修 bug 升修订号（1.2.0 → 1.2.1）。

然后在 `CHANGELOG.md` 顶部（`# 更新日志` 说明段之后、旧版本之前）插入一节：

```markdown
## [1.2.1] - 2026-12-20

### 新增
- ……

### 变更
- ……

### 修复
- ……

### 性能
- ……
```

没有内容的分类整段删掉，不要留空标题。日期写当天。

```powershell
npm run version:check
```

这个脚本（`scripts/version-check.mjs`）比对三处：`package.json`、`CHANGELOG.md` 顶部版本、最新 `v*` tag。

**校验点**：此刻 tag 还没打，它大概率会报「最新 git tag 是 v1.2.0，package.json 是 1.2.1」——这是预期，说明只差打 tag；只要不再抱怨 CHANGELOG 与 package.json 不一致即可。打完 tag 后再跑一次必须完全通过。

## 第 4 步：提交与 tag（tag 需同意）

按主题提交，别把无关改动塞进发版提交：

```powershell
git add -A
git commit -m "chore(release): 版本号升到 1.2.1"
git tag v1.2.1
npm run version:check      # 现在必须三处一致
```

推送 `main` 和 tag。**按 4.1 → 4.2 的顺序走，通常一次就能过**；不要一看到 `could not read Password` 就判定「需要用户登录」。

### 4.1 先确定网络怎么走

```powershell
$reg = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
"ProxyEnable=$($reg.ProxyEnable) ProxyServer=$($reg.ProxyServer)"
```

- `ProxyEnable=1` → 用注册表里的那个地址，**不要猜 7890**。本机是 `127.0.0.1:7877`。
- `ProxyEnable=0` → 先试直连；超时就加 `-c http.curloptResolve=github.com:443:20.27.177.113`。本机 DNS 解析出的 IP 常常连不通，反而固定 IP 能通。

`push-with-fallback.mjs` 只探 7890 / 7897 / 7891 / 10809 / 1080 这五个端口，**探不到 7877**，所以本机直接手写 `git -c http.proxy=...`，不要依赖脚本的自动探测：

```powershell
node .trae/skills/bdmusic-release/scripts/push-with-fallback.mjs main v1.2.1   # 端口是标准五个时才用
```

### 4.2 中文用户名的坑（本机必做）

用户名含中文时，`git-credential-manager-core` 算临时目录会把 `徐国yan` 变成乱码路径，表现为：

```
fatal: 对路径"C:\Users\寰愬浗yan\AppData\Local\Temp\system-commandline-sentinel-files"的访问被拒绝
fatal: could not read Password for 'https://yantailor@github.com'
```

凭据其实还在，只是 GCM 起不来。给它一个纯英文 `TEMP` 即可。**只对 git 子进程生效，不要改全局 TEMP**：

```powershell
New-Item -ItemType Directory -Force "d:\DBMusic\.gcmtmp" | Out-Null
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = (Get-Command git).Source
$psi.Arguments = '-c http.proxy=http://127.0.0.1:7877 push origin main v1.2.1'
$psi.WorkingDirectory = 'd:\DBMusic'
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$psi.EnvironmentVariables['TEMP'] = 'd:\DBMusic\.gcmtmp'
$psi.EnvironmentVariables['TMP']  = 'd:\DBMusic\.gcmtmp'
$p = [System.Diagnostics.Process]::Start($psi)
$p.StandardOutput.ReadToEnd(); $p.StandardError.ReadToEnd(); $p.WaitForExit()
"EXIT=$($p.ExitCode)"
Remove-Item "d:\DBMusic\.gcmtmp" -Recurse -Force
```

`-c http.proxy=...` 换成 `-c http.curloptResolve=github.com:443:20.27.177.113` 就是直连兜底版。

### 4.3 什么情况下才真的找用户

做完 4.2、代理和固定 IP 都试过，**仍然**报 `could not read Password`，才说明 Windows 凭据管理器里确实没有可用凭据。此时只让用户在 CMD 里跑一次 `git push` 并粘贴 token。

不要因为推送失败就让用户去改 `~/.bdmusic/release-token.txt` 的仓库权限——**源码仓库的推送走系统凭据，跟发布用的 token 是两套东西**。

**校验点**：

- 输出 `✓ 推送成功`；
- `git status -sb` 不再显示 `ahead`；
- `git ls-remote --tags origin v1.2.1` 能查到。
- 三段全失败时，把失败原因报给用户，不要反复重试，也不要 force。

## 第 5 步：本地打包

```powershell
npm run build:win
```

产物在 `release/`，文件名必须带当前版本号：

| 文件 | 说明 | 体积 |
| --- | --- | --- |
| `BD-Music-Setup-1.2.1.exe` | 安装包（上传后叫 `BD-Music-1.2.1-win-x64-Setup.exe`，客户端优先下载这个） | 约 67 MB |
| `BDMusic-1.2.1-Win64.exe` | 绿色免安装版（上传后叫 `BD-Music-1.2.1-win-x64-portable.exe`） | 约 67 MB |
| `BD-Music-1.2.1-x64.zip` | 压缩包 | 约 100 MB |

`release/` 里的文件名保持 electron-builder 的原样，**不要手动改名**；平台前缀由发布脚本在建立 Release 时统一加。

mac 版（`npm run build:mac`）产物是 `BD-Music-<version>-mac-x64.dmg` / `BD-Music-<version>-mac-arm64.dmg` 与对应的 `.zip`，发布时用 `--platform mac`。

**校验点**：三个文件名版本号对得上；图标是奶娃图标（`build/icon.ico`）；双击安装包和绿色版都能启动，关于页显示 1.2.1。`release/` 已被 gitignore，不要提交。

到此为止就是「日常」模式的终点：**停下来，等用户说「发吧」。**

## 第 6 步：发布 Release（需用户明确的「发 / 可以发 / 发吧」）

### 发布凭据的首次配置（每台机器做一次，照着做即可）

脚本按顺序取 token，取到第一个有效值就用：

1. 环境变量 `BDMUSIC_RELEASE_TOKEN`；
2. 文件 `%USERPROFILE%\.bdmusic\bdm-token.txt`（本机统一用这个；同目录的 `bdm-token`、`release-token`、`release-token.txt` 只作兜底）。

#### 1. token 生成

GitHub → 头像菜单 → **Settings** → 左侧最下 **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**。三项选对，其余默认：

| 项目 | 选什么 |
| --- | --- |
| Resource owner | `yantailor` |
| Repository access | `Only select repositories`，只勾 `yantailor/BDMusic-releases`（**不要**勾源码仓库 `BDMusic`） |
| Permissions → Repository permissions → `Contents` | **`Read and write`** |

其它权限一律留 `No access`（`Metadata` 会自动是只读，不用动）。点 **Generate token**，把屏幕上那串 `github_pat_` 开头的字符串复制下来——页面关掉就再也看不到。

#### 2. token 保存位置

```
%USERPROFILE%\.bdmusic\release-token
```

文件里**只放 token 本身**：允许结尾有一个换行，不要引号、不要 `token=` 前缀、不要多行。这个路径在仓库之外，永远不进版本管理。

#### 3. 目录建不出来时（交给用户手动做）

agent 的沙箱只允许写项目目录和临时目录，建 `%USERPROFILE%\.bdmusic` 会报 `Access denied`。这时**不要反复重试，也不要把 token 改存到项目目录里**，把下面几步原样转给用户，由用户手动完成：

1. 打开「资源管理器」，在地址栏输入 `%USERPROFILE%` 回车；
2. 新建文件夹，命名 `.bdmusic`（**带前导点**）；
3. 进入 `.bdmusic`，新建文本文件，命名 `release-token`（去掉默认的 `.txt` 后缀；看不到后缀时先在「查看」里勾上「文件扩展名」）；
4. 用记事本打开 `release-token`，粘贴 token，保存并关闭。

用户做完后助手只做验证，**不用 `Get-Content` 打印内容**：

```powershell
Test-Path "$env:USERPROFILE\.bdmusic\release-token"   # 期望 True
```

#### 4. 验证（`--dry-run` 随时可以跑，不算发布）

```powershell
node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run
```

期望看到：

- `→ 校验版本号（scripts/version-check.mjs）` 之后没有报错（版本号三处一致）；
- `发布计划` 段里 tag、标题、`正文 xxx 字符`、两个 exe 的文件名与体积都在；
- `凭据来源：环境变量 BDMUSIC_RELEASE_TOKEN` 或 `凭据来源：<用户目录>\.bdmusic\release-token`（只显示来源，不含 token 任何片段）；
- `✓ 演练完成`，退出码 **0**。

缺 token、文件为空、文件里混进空格或换行时，退出码 **1**，并打印生成步骤与保存命令。把这段提示原样转给用户，**不重试**。

#### 5. token 轮换

1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens，找到旧 token → **Revoke**；
2. 按第 1 节重新生成一个；
3. 用新 token 覆盖同一个文件 `%USERPROFILE%\.bdmusic\release-token`。

不需要改代码、不需要重新打包（环境变量方案同理，只换变量值）。**token 一旦出现在聊天记录或截图里，配置完成后就轮换一次。**

#### 6. `gh` 作为备选（可选，不装也能发）

本机已装 `gh 2.108.0`：`C:\Users\徐国yan\AppData\Local\gh\bin\gh.exe`，已加入**用户级 PATH**（旧终端要重开一次才认 `gh` 这个命令），当前**未登录**（`gh auth status` 报 `You are not logged into any GitHub hosts`）。

改用 gh 发布，必须**用户本人**在终端执行 `gh auth login`（GitHub.com → HTTPS → 浏览器 device code 授权）；agent 不能代做交互登录，也不要把 token 偷偷喂给 gh。

**优先用 token 文件方案，gh 是可选项。**

#### 7. 红线

- token 不写进仓库、代码、CHANGELOG、issue、提交信息或任何日志；
- 不贴进聊天窗口、不截图、不用 `Get-Content` / `echo` 打印；
- 脚本输出只允许显示「凭据来源」，不允许出现 token 的任何片段（前缀也不行）；
- 缺 token、401、403 时：把生成步骤告诉用户然后停下，**不重试、不换其他仓库硬发**。

### 发 Release

```powershell
# 1. 先演练：不发任何请求，只核对版本一致性、tag、标题、正文长度、两个 exe 的大小、凭据来源
node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run

# 2. 用户明确说「发 / 可以发 / 发吧」之后才执行
node .trae/skills/bdmusic-release/scripts/publish-release.mjs
```

脚本（`scripts/publish-release.mjs`）的顺序是：跑 `scripts/version-check.mjs`（不一致直接中止）→ 从 `CHANGELOG.md` 截当前版本那一节，前面拼一行 `平台：<显示名> <arch>` 当正文（去掉标题行和文末链接定义）→ `GET /releases/tags/v<version>` 查这个 tag → 不存在就 `POST /repos/yantailor/BDMusic-releases/releases`（`tag_name` 为 `v<version>`、`name` 为 `BD Music <version> (<平台>)`、`draft: false`）→ 用返回的 `upload_url` 逐个流式上传本平台的两个附件（`Content-Type: application/octet-stream`，不整包读进内存）。

同一版本多平台共存：tag 已存在时**不停下**，改为 `PATCH` 该 Release 的标题与正文（把本平台行并进开头的平台块、标题里列出已有平台，如 `BD Music 1.2.0 (Windows, macOS)`），再补传本平台缺的附件；Release 上已有同名附件则跳过并打印说明，不会重复上传 70 MB。

正文会原样进客户端的更新弹窗，**客户端按纯文本渲染**，别在 CHANGELOG 那一节里放表格、图片、折叠块这类花样。

参数：

| 参数 | 作用 |
| --- | --- |
| `--platform <win\|mac>` | 发哪个平台，缺省 `win`；附件名带平台前缀，标题带平台显示名。发 mac 版就加这个参数，与 win 版共用同一个版本 tag |
| `--dry-run` | 只打印将创建的 tag、标题、正文长度、附件大小和凭据来源，不发任何请求 |
| `--version <x.y.z>` | 指定版本（默认读 `package.json`，且必须与 `package.json` 一致） |
| `--notes-file <path>` | 正文文件（默认从 CHANGELOG 截取；文件放系统临时目录，不要放进仓库） |

`publish-release.mjs` 只在用户明确同意发布后才执行；`--dry-run` 不算发布，随时可以跑。

> **网络注意**：脚本用 `node:https` 直连，**不读系统代理**。本机实测直连能上传成功；直连不通时开代理的 **TUN 模式**（或临时全局代理）再跑，不要给脚本设 `HTTPS_PROXY`——Node 20 的 `node:https` 不认这个变量。
> token 存成 `release-token.txt`（带 `.txt`）也能用，脚本第 3 个来源会兜住，不用非改名。
> 校验时若 API 报 `rate limit exceeded`，改用网页版 releases 页面查 tag。

`gh` 备选（仅当用户本人已经 `gh auth login` 过；先按本节第 6 小节确认 `gh auth status` 不是 `You are not logged into any GitHub hosts`）：

```powershell
# 1. 把正文写到系统临时目录（不要放进仓库）
#    例如 $env:TEMP\bdmusic-notes-1.2.1.md

# 2. 创建 Release 并挂附件（附件用平台化名字）
gh release create v1.2.1 `
  "release/BD-Music-Setup-1.2.1.exe#BD-Music-1.2.1-win-x64-Setup.exe" `
  "release/BDMusic-1.2.1-Win64.exe#BD-Music-1.2.1-win-x64-portable.exe" `
  --repo yantailor/BDMusic-releases `
  --title "BD Music 1.2.1 (Windows)" `
  --notes-file "$env:TEMP\bdmusic-notes-1.2.1.md"

# 3. 删掉临时文件
Remove-Item "$env:TEMP\bdmusic-notes-1.2.1.md"
```

没有 token 也没有 gh 时，改走网页手动发布，步骤见 [docs/release.md](../../../docs/release.md)。

**校验点**：

```powershell
curl.exe -s -H "User-Agent: BD-Music/1.2.1" https://api.github.com/repos/yantailor/BDMusic-releases/releases/latest
```

返回里 `tag_name` 是 `v1.2.1`、`name` 是 `BD Music 1.2.1 (Windows)`、`body` 第一行是 `平台：Windows x64` 之后是给人看的更新说明、`assets` 含 `BD-Music-1.2.1-win-x64-Setup.exe` 与 `BD-Music-1.2.1-win-x64-portable.exe`。四项都对，才算发完。

## 常见故障

| 现象 | 原因与处置 |
| --- | --- |
| `crypto.getRandomValues is not a function` | 用了默认 node v16，重做第 0 步 |
| `npm run version:check` 报 tag 不一致 | 正常：tag 还没打；打完 tag 重跑 |
| 推送超时 / 连不上 | 从注册表读真实代理端口（本机 7877），再直连，最后 `http.curloptResolve`；三步都不行就报给用户 |
| `system-commandline-sentinel-files` 访问被拒绝 + `could not read Password` | 中文用户名导致 GCM 临时路径乱码。按第 4.2 节给 git 子进程单独设纯英文 `TEMP`，**不要让用户重新登录** |
| `Password authentication is not supported for Git operations` | GitHub 早已禁用账号密码，凭据必须是 PAT（`ghp_`）或已存的 OAuth token；账号密码无论怎么用都会失败 |
| 代理开着但 git 仍超时 | 端口未必是 7890，按注册表 `ProxyServer` 的实际值（本机 7877）；`push-with-fallback.mjs` 探不到这个端口 |
| `curl` 能访问 GitHub 但 `git` 超时 | git 自己解析的 IP 不通，加 `-c http.curloptResolve=github.com:443:20.27.177.113` |
| 校验时 API 报 `rate limit exceeded` | 未认证请求被限流；改用 HTML 页面抓 tag：`https://github.com/yantailor/BDMusic-releases/releases` 里的 `/releases/tag/vX.Y.Z` |
| 打包产物缺某个 exe | 看 `release/builder-debug.yml`；重跑 `npm run build:win`，别手改 `electron-builder.yml` 里的命名 |
| 发布时提示「本机没有找到发布 token」 | 正常，按第 6 步配置凭据；若建目录报 `Access denied`，把「交给用户手动做」那四步原样转给用户，脚本不会重试 |
| 发布返回 401 / 403 | token 过期或权限不对（Contents 要 Read and write、仓库只选 `BDMusic-releases`）；重新生成后停下问用户，别反复试 |
| 发布提示「这个 tag 已有 Release」但只补传了部分附件 | 正常行为：同一版本多平台共用一个 tag，脚本会 `PATCH` 标题/正文并补传本平台缺的附件，同名附件跳过、不重复上传 |
| 发 mac 版时提示「release/ 里没有 macOS 安装包」 | 先 `npm run build:mac`；脚本只认 `BD-Music-<version>-mac-<arch>.dmg` 与 `.zip`，缺哪个会在报错里列出来 |
| `gh: command not found` | gh 只是备选；先重开终端（用户级 PATH 才生效），仍不行就直接用 token 文件方案 |
| `gh` 提示未登录 | `gh auth login` 必须用户本人做（浏览器授权），agent 不能代做；不要因此卡住发版，改用 token 方案 |
| 发布后客户端没提示更新 | 检查 release 仓库该 Release 是否 latest、`tag_name` 是否严格大于运行版本、正文是否为空 |

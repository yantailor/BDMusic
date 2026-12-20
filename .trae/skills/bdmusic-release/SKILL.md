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
6. 没有发布凭据时**只告知、不重试**；token 一律不进仓库、不进代码、不写进文档。

「发版」这个词的边界：它允许你开始走准备流程（检查、质量门、改版本、打 tag、本地打包），但升版本号与打 tag 本身仍属于第 1 条要问的三件事，所以在动手前用一句话确认（这两项可以一起确认）；这次确认**不包含**发布 Release 的授权。

## 两个仓库，别搞混

| 仓库 | 放什么 | 谁推 |
| --- | --- | --- |
| `yantailor/BDMusic`（`origin`） | 源码、tag、CHANGELOG | `git push` |
| `yantailor/BDMusic-releases` | Release 正文 + 安装包附件 | `gh release create` 或网页 |

客户端 `src/main/update.ts` 读 release 仓库最新 Release 的 `tag_name`、`body`、`assets`：`body` 原样当更新提示显示，`assets` 优先取名字含 `Setup` 的 exe，其次含 `portable` 的 exe。所以正文要写成人话，附件名不能乱改。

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

推送 `main` 和 tag（脚本会依次试：本地代理 → 直连 → 把 `github.com` 解析到 `20.27.177.113`，并且拒绝 force）：

```powershell
node .trae/skills/bdmusic-release/scripts/push-with-fallback.mjs main v1.2.1
```

想先演练：同一命令加 `--dry-run`；只想看代理端口开没开：加 `--probe-only`（探 7890 / 7897 / 7891 / 10809 / 1080）。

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
| `BD-Music-Setup-1.2.1.exe` | 安装包（客户端优先下载这个） | 约 67 MB |
| `BDMusic-1.2.1-Win64.exe` | 绿色免安装版 | 约 67 MB |
| `BD-Music-1.2.1-x64.zip` | 压缩包 | 约 100 MB |

**校验点**：三个文件名版本号对得上；图标是奶娃图标（`build/icon.ico`）；双击安装包和绿色版都能启动，关于页显示 1.2.1。`release/` 已被 gitignore，不要提交。

到此为止就是「日常」模式的终点：**停下来，等用户说「发吧」。**

## 第 6 步：发布 Release（需用户明确的「发 / 可以发 / 发吧」）

### 认证前提

```powershell
gh --version
gh auth status
```

- `gh` 不存在 → 告诉用户先装（`winget install --id GitHub.cli`，或 https://cli.github.com/），装完 `gh auth login` 一次。
- 未登录 / token 失效 → 告诉用户 `gh auth login`，**不要在没有凭据时反复重试**，也不要把 token 写进仓库或代码。
- 本机 2026-12-20 实测：`gh` 未安装，必须先装再登录。没有 `gh` 时改走网页手动发布，步骤见 [docs/release.md](../../../docs/release.md)。

### 发 Release

正文取 `CHANGELOG.md` 顶部那一节：去掉 `## [版本]` 标题行和文末链接定义，保留四类小标题与条目，可补一句面向用户的开场白。客户端按纯文本渲染，别依赖表格、图片、Markdown 花活。

```powershell
# 1. 把正文写到系统临时目录（不要放进仓库）
#    例如 $env:TEMP\bdmusic-notes-1.2.1.md

# 2. 创建 Release 并挂附件
gh release create v1.2.1 `
  release/BD-Music-Setup-1.2.1.exe `
  release/BDMusic-1.2.1-Win64.exe `
  --repo yantailor/BDMusic-releases `
  --title "BD Music 1.2.1" `
  --notes-file "$env:TEMP\bdmusic-notes-1.2.1.md"

# 3. 删掉临时文件
Remove-Item "$env:TEMP\bdmusic-notes-1.2.1.md"
```

**校验点**：

```powershell
curl.exe -s -H "User-Agent: BD-Music/1.2.1" https://api.github.com/repos/yantailor/BDMusic-releases/releases/latest
```

返回里 `tag_name` 是 `v1.2.1`、`body` 是给人看的更新说明、`assets` 含上面两个 exe。三项都对，才算发完。

## 常见故障

| 现象 | 原因与处置 |
| --- | --- |
| `crypto.getRandomValues is not a function` | 用了默认 node v16，重做第 0 步 |
| `npm run version:check` 报 tag 不一致 | 正常：tag 还没打；打完 tag 重跑 |
| 推送超时 / 连不上 | 先看代理端口，再直连，最后 `http.curloptResolve`；三步都不行就报给用户 |
| 打包产物缺某个 exe | 看 `release/builder-debug.yml`；重跑 `npm run build:win`，别手改 `electron-builder.yml` 里的命名 |
| `gh: command not found` / 认证失败 | 装 gh + `gh auth login` 一次；不重试、不写 token |
| 发布后客户端没提示更新 | 检查 release 仓库该 Release 是否 latest、`tag_name` 是否严格大于运行版本、正文是否为空 |

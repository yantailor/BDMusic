# 发版说明（照着一节一节做就行）

发一次版要做的事：把版本号改掉、写一段用户能看懂的更新说明、提交、打个版本标记、打成 Windows 安装包，最后把安装包传到「发布仓库」让别人能下载。

不用懂代码细节也能照做。**命令交给助手执行**，你只需要在三个地方点「同意」：

1. 升版本号；
2. 打 tag（可以理解成给这次提交贴一个「第几版」的书签）；
3. 把安装包传到发布仓库。

日常改完代码、修完 bug 的提交不用你确认，助手会直接提交。

> 这份文档和助手用的发版 skill（[.trae/skills/bdmusic-release/SKILL.md](../.trae/skills/bdmusic-release/SKILL.md)）描述的是同一条流程。命令细节以 skill 为准，网页上点发布的操作细节以本文为准。改了任何一边，另一边要同步。

## 先记住三条规矩

| 规矩 | 意思 |
| --- | --- |
| 三件事要先问 | 升版本号、打 tag、上传发布包，动手之前一定会来问你，你不点头就不动 |
| 攒批发布 | 一个安装包大约 70 MB，不要每改一点就传一次。平时只在本地备好包，攒到一起发 |
| 「发版」≠「发布」 | 你说「发版」，助手开始准备（检查、改版本、打 tag、打包）；只有你说「发吧 / 可以发」，它才真的往发布仓库上传 |

## 先认识两个仓库

这两个仓库名字很像，作用完全不同，搞混就会出现「代码推上去了但用户收不到更新」。

| 仓库 | 里面放什么 |
| --- | --- |
| `yantailor/BDMusic` | 源代码、提交记录、tag、CHANGELOG。日常提交和版本标记都推到这里 |
| `yantailor/BDMusic-releases` | 只有「发布页」和安装包附件。别人下载安装包、客户端检查更新，都看这里 |

客户端的更新提示逻辑（[src/main/update.ts](../src/main/update.ts)）：启动后悄悄看 `BDMusic-releases` 最新一版发布页，如果你的版本比它低，就弹窗把**发布页的正文原样**显示给你，并优先下载名字里带 `Setup` 的安装包。

所以：**发布页的正文要写成用户能看懂的话，附件的文件名不能随手改。**

## 附件名要带平台前缀

同一个版本以后还会有 macOS 版，两种系统的人下到同一个发布页上，必须一眼看出哪个包是给自己下的。规则是**同一个版本共用一个版本标记（tag），靠附件名区分平台**：

| 平台 | 附件名 | 对应 `release/` 里的文件 |
| --- | --- | --- |
| Windows | `BD-Music-1.2.1-win-x64-Setup.exe` | `BD-Music-Setup-1.2.1.exe` |
| Windows | `BD-Music-1.2.1-win-x64-portable.exe` | `BDMusic-1.2.1-Win64.exe` |
| macOS | `BD-Music-1.2.1-mac-x64-Setup.dmg` | `BD-Music-1.2.1-mac-x64.dmg` |
| macOS | `BD-Music-1.2.1-mac-arm64-portable.zip` | `BD-Music-1.2.1-mac-arm64.zip` |

发布页标题相应写成 `BD Music 1.2.1 (Windows)`，两种平台都发过就是 `BD Music 1.2.1 (Windows, macOS)`；正文第一行固定写 `平台：Windows x64`（mac 版写 `平台：macOS x64、arm64`），空一行后再接更新说明。

名字里的 `Setup` 和 `portable` 两个词不能省——客户端就是靠它们挑下载项的，平台前缀只是加在前面。**以后发 mac 版走 `--platform mac`，与 win 版共用同一个版本 tag**，不要另开 `v1.2.1-mac` 之类的 tag。

---

## 开始前：确认用的是 Node 20

这台电脑默认的 Node 是旧版（v16），新版打包工具跑不起来，会报 `crypto.getRandomValues`。新开一个终端窗口就要做一次：

```powershell
$env:Path = 'E:\tools\node20;' + $env:Path
node -v
```

看到 `v20.x` 才往下走；看到 `v16` 说明没生效，先解决这个再继续。

## 第 1 步：检查现场

- 工作区是干净的（没有改了一半没提交的文件）；
- 当前在 `main` 分支；
- 本地和远端是同步的（没有「本地领先」或「落后远端」）。

助手会跑几条 `git` 命令把这三条查清楚。如果本地落后远端，先拉取（用 rebase，不要强行覆盖远端）；如果有没提交的改动，先按主题提交掉。

**这一步看到什么算通过**：工作区干净、在 `main`、和远端一致。

## 第 2 步：自检

打包前先把类型检查和构建跑一遍，任何一条报错就停下来修，不要带着错误打包。

**这一步看到什么算通过**：两条命令都成功，没有红色报错。

## 第 3 步：改版本号 + 写更新说明（需要你同意）

**版本号怎么定**：加功能升中间那位（1.1.0 → 1.2.0）；只修 bug 升最后一位（1.2.0 → 1.2.1）。

助手会用一条 npm 命令改版本号，它会同时更新两个文件（`package.json` 和 `package-lock.json`），比手动改可靠——手动改经常漏掉后者。

然后在 `CHANGELOG.md` 最上面加一节，分类写：**新增 / 变更 / 修复 / 性能**。没有内容的分类整段删掉，别留空标题。例如：

```markdown
## [1.2.1] - 2026-12-20

### 修复
- 切换歌曲时偶尔卡住的问题。

### 性能
- 减少切歌时的重复请求。
```

**这一步看到什么算通过**：`package.json` 和 `CHANGELOG.md` 顶部是同一个新版本号。版本号校验脚本还会比对最新的 tag，而 tag 要到第 4 步才打，所以这时提示「tag 还是上一版」是正常的；打完 tag 再校验，必须完全一致。

## 第 4 步：提交、打 tag、推送到源码仓库（打 tag 需要你同意）

1. 提交这次改动，提交信息写明是发版（例如「版本号升到 1.2.1」）；
2. 打 tag：`v1.2.1`（统一带 `v`，和发布页上的版本标记保持一致）；
3. 再校验一次版本号，这次必须三处一致；
4. 把 `main` 和 tag 推到 `yantailor/BDMusic`。

推送偶发连不上是常事（国内网络）。助手的脚本会按顺序试：本机代理 → 直连 → 把 GitHub 域名指到一个固定 IP。三条都不通时会把原因告诉你，**不会强行覆盖远端**。

**这一步看到什么算通过**：推送成功，远端能看到 `v1.2.1` 这个 tag。

## 第 5 步：本地打包

助手执行 `npm run build:win`，产物在项目里的 `release/` 文件夹（这个文件夹不进版本库）：

| 文件 | 是什么 | 大小 |
| --- | --- | --- |
| `BD-Music-Setup-1.2.1.exe` | 安装版，会引导选择安装目录、建桌面快捷方式 | 约 67 MB |
| `BDMusic-1.2.1-Win64.exe` | 绿色免安装版，双击即用 | 约 67 MB |
| `BD-Music-1.2.1-x64.zip` | 压缩包 | 约 100 MB |

这三个名字是打包工具自己起的，**不要手动改名**：平台前缀由发布脚本在上传时统一加上，改成 `BD-Music-1.2.1-win-x64-Setup.exe` 这种名字（见前面「附件名要带平台前缀」）。

mac 版用 `npm run build:mac`，产物是 `BD-Music-<版本>-mac-x64.dmg` / `-mac-arm64.dmg` 和同名的 `.zip`，发布时加上 `--platform mac`。

**这一步看到什么算通过**：三个文件名里的版本号都是 1.2.1；图标是正确的奶娃图标；双击安装包和绿色版都能启动，界面里（关于页）显示的版本号也是 1.2.1。

到这里就该停了。**全部准备完毕，等你说「发吧」。**

## 第 6 步：上传到发布仓库（需要你明确说「发」）

上传需要一个只有「发布仓库写权限」的令牌（token）。**令牌只存在这台电脑的一个文件里**，不进仓库、不进代码，助手也不会把它打印出来。

### 第一次发版前：在本机存一次 token

这一步每台电脑只做一次。做完以后每次发版都不用再碰。

**1）生成 token**：登录 GitHub → 点右上角头像 → **Settings** → 左侧菜单拉到最下面点 **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**。然后只改这三项，其余保持默认：

| 项目 | 选什么 |
| --- | --- |
| Resource owner | `yantailor` |
| Repository access | `Only select repositories`，只勾 `yantailor/BDMusic-releases`（**不要**勾源码仓库） |
| Permissions → Repository permissions → `Contents` | **`Read and write`** |

其它权限一律留 `No access`（`Metadata` 会自动变成只读，不用管）。点 **Generate token**，把屏幕上那串 `github_pat_` 开头的字符复制下来——**关掉页面就再也看不到了**。

**2）存在哪里**：存到这个文件，它在你自己的用户目录里，不在项目文件夹里，永远不会被提交到仓库：

```
%USERPROFILE%\.bdmusic\release-token
```

文件里**只放 token 本身**，结尾可以有一个换行，但不要加引号、不要写 `token=` 之类的前缀、不要写成多行。

**3）目录建不出来时，你自己手动建**：助手的运行环境只允许写项目文件夹和临时文件夹，让它建 `%USERPROFILE%\.bdmusic` 会报 `Access denied`，这时它会停下来把这几步交给你：

1. 打开「资源管理器」，在地址栏输入 `%USERPROFILE%` 回车；
2. 新建文件夹，命名 `.bdmusic`（**前面那个点是必须的**）；
3. 进入 `.bdmusic`，新建文本文件，命名 `release-token`（把默认的 `.txt` 后缀去掉；看不到后缀的话，先在窗口上方「查看」里勾上「文件扩展名」）；
4. 用记事本打开 `release-token`，粘贴 token，保存并关闭。

**4）验证一下配好了没有**：让助手跑演练命令，它随时可以跑，不算发布：

```powershell
node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run
```

配好了会看到：版本号校验通过、`发布计划` 里列出平台 / tag / 标题 / 正文多少字 / 两个附件的上传名与体积、`凭据来源：…\.bdmusic\release-token`（只显示来源，不显示 token）、最后 `✓ 演练完成`。没配或文件是空的，会以失败结束并把上面这套步骤再打印一遍——照着补上再跑一次即可。

**5）以后要换 token（轮换）**：去 GitHub 那个 Fine-grained tokens 列表里把旧的 **Revoke** 掉，重新生成一个，覆盖到同一个 `release-token` 文件就完事，**不用改代码、不用重新打包**。另外提醒一句：token 一旦出现在聊天记录或截图里，配好之后就该轮换一次。

> 兜底顺序：先看环境变量 `BDMUSIC_RELEASE_TOKEN`，再看上面这个文件。两者都没有时，助手只会把这段配置步骤再讲一遍然后停下，不会反复重试。

> 红线：token 只待在这台电脑的这个文件里。不写进仓库、代码、更新说明、issue 或日志；不贴进聊天窗口、不截图；助手打印出来的只有「凭据来源」，不会出现 token 的任何一段。

### 方式 A：让助手一条命令发布（推荐）

1. 先演练一遍，不发任何请求，只核对要做的事：

```powershell
node .trae/skills/bdmusic-release/scripts/publish-release.mjs --dry-run
```

演练会打印：发布到哪个仓库、平台是什么、tag 是 `v1.2.1`、标题是什么（`BD Music 1.2.1 (Windows)`）、正文有多少字（第一行是平台）、两个 exe 上传后会叫什么名字、凭据从哪里读到（只显示来源，不显示 token）。这一步不联网、不改任何东西，可以随便跑。

2. 你说「发吧」之后，助手执行：

```powershell
node .trae/skills/bdmusic-release/scripts/publish-release.mjs
```

脚本会自己完成这些事：

- 先跑版本号校验，`package.json`、`CHANGELOG.md`、最新 tag 三处不一致就直接中止；
- 从 `CHANGELOG.md` 截取当前版本那一节，去掉标题行后当发布页正文，并在开头加一行 `平台：Windows x64`；
- 给两个 exe 起平台化名字：`BD-Music-1.2.1-win-x64-Setup.exe`、`BD-Music-1.2.1-win-x64-portable.exe`；
- 查发布仓库里有没有同名的 `v1.2.1` 发布页：没有就新建（标题 `BD Music 1.2.1 (Windows)`，不是草稿）；已经有就**不覆盖、也不停下**，而是在那一页上补本平台的附件，同名附件跳过并提示，不会重复上传 70 MB；
- 上传是边读边传的，不会整包塞进内存。

想换正文、换版本号或发别的平台时用参数：`--notes-file <文件路径>`、`--version 1.2.1`（必须和 `package.json` 一致）、`--platform mac`（发 macOS 版，与 win 版共用同一个 `v1.2.1` tag）。

### 方式 B：在网页上手动发布（没有 token、不想用命令时）

1. 打开 `https://github.com/yantailor/BDMusic-releases`，点右侧的 **Releases**，再点 **Draft a new release**；
2. **Choose the tag**：如果这个版本的发布页还没建，就填 `v1.2.1` 并新建 tag；如果已经有一页（比如已经发过 Windows 版，这次补 macOS 版），直接**选中原来那个 `v1.2.1`**，在现有发布页上编辑，不要另建 tag；
3. **Release title** 填 `BD Music 1.2.1 (Windows)`（发过两个平台就写 `BD Music 1.2.1 (Windows, macOS)`）；
4. **正文**：第一行写 `平台：Windows x64`（mac 版写 `平台：macOS x64、arm64`），空一行，再把 `CHANGELOG.md` 顶部那一节拷进去，去掉 `## [1.2.1] - 日期` 这一行标题，保留分类和条目，开头可以加一句问候。**客户端是按纯文本显示的**，所以别用表格、图片、折叠块这些花样；
5. **附件**：网页上传时用的就是文件本名，所以先把要传的两个文件各复制一份、改成平台化名字（Windows：`BD-Music-1.2.1-win-x64-Setup.exe`、`BD-Music-1.2.1-win-x64-portable.exe`；macOS：`BD-Music-1.2.1-mac-arm64-Setup.dmg`、`BD-Music-1.2.1-mac-arm64-portable.zip`），再把改名后的文件拖进附件区，等上传进度条跑完（文件大，耐心等）。传完把复制出来的临时文件删掉，`release/` 里的原始文件不要动；
6. 确认没有勾选 **Set as a pre-release**，点 **Publish release**（已有发布页则是 **Update release**）。

要想每次都用网页，就不必配 token；配了 token 也不影响网页发布。

### 方式 C：用 gh 发布（备选，装了 gh 并由你本人登录过才可用）

`gh` 是 GitHub 官方命令行工具。**优先用方式 A 的 token 文件，gh 只是可选项。**

这台电脑已经装好 `gh 2.108.0`，程序在 `C:\Users\徐国yan\AppData\Local\gh\bin\gh.exe`，也已经加进你的**用户级 PATH**（已经开着的旧终端窗口要关掉重开，才认得 `gh` 这个命令）。但它现在**还没有登录**（`gh auth status` 会提示 `You are not logged into any GitHub hosts`）。

要用 gh 发布，需要**你本人**在终端里执行一次 `gh auth login`：选 GitHub.com → HTTPS → 按提示在浏览器里输入设备码授权。这是交互式登录，助手不能替你做，也不会把你的 token 偷偷塞给 gh。登录完让助手用一条命令建发布页并挂上两个附件。

不想登录也完全不影响发版——按方式 A 配一次 token 文件就够了。

### 几种方式都要满足的硬要求

- tag 必须和源码仓库的 `v1.2.1` 一致（客户端比较版本号时会自动忽略 `v`），同一版本的多平台共用这一个 tag；
- 只传平台化的那两个附件，名字原样别改（客户端靠名字里的 `Setup` / `portable` 挑选下载项，平台前缀写在前面）；
- 正文不能空、第一行要是平台与架构，否则用户看到的是空弹窗或不知道下哪个包；
- 发布页不能勾选成草稿或预发布，否则客户端看不到更新。

## 发布后确认

用浏览器打开 `https://api.github.com/repos/yantailor/BDMusic-releases/releases/latest`，检查四件事：

1. `tag_name` 是 `v1.2.1`；
2. `name` 是 `BD Music 1.2.1 (Windows)`；
3. `body` 第一行是 `平台：Windows x64`，后面是你写的那段人话更新说明；
4. `assets` 里有 `BD-Music-1.2.1-win-x64-Setup.exe` 和 `BD-Music-1.2.1-win-x64-portable.exe`。

都对了，这次发版才算完成。

## 附：客户端怎么判断「有新版本」

- 只有发布页版本**严格高于**当前运行的版本才会提示；检查失败、超时、仓库还没发过发布页，都当作「没有更新」，不会打扰用户。
- 「不再提醒」只压住被跳过的那个版本，下次发更高版本还会提示。
- 下载链接优先取名字含 `Setup` 的 exe，其次含 `portable` 的 exe，都没有才打开发布页。

## 常见问题

| 看到的情况 | 怎么处理 |
| --- | --- |
| 报错里有 `crypto.getRandomValues` | 用成了旧版 Node，重做「开始前」那一步 |
| 版本号校验说 tag 不一致 | 正常，tag 还没打；打完 tag 再校验 |
| 推送一直超时 | 先确认代理软件开着，再让助手换直连；都不行就等网络好了再推，别强行覆盖 |
| `gh` 不是可用的命令 | gh 只是备选，不影响发版；先关掉终端重开（PATH 才生效），还不行就用方式 A 的 token 文件 |
| `gh` 提示没有登录 | 需要你本人执行 `gh auth login` 走一次浏览器授权，助手不能代做；也可以直接用方式 A |
| 建 `.bdmusic` 目录报 `Access denied` | 正常：助手只能写项目目录和临时目录；按「第一次发版前」第 3 条自己手动建文件夹和文件 |
| 发布提示「本机没有找到发布 token」 | 还没配 token；按第 6 步生成并存到 `%USERPROFILE%\.bdmusic\release-token`，然后重跑 |
| 发布提示 401 / 403 | token 过期或权限不对（Contents 要 `Read and write`，仓库只选 `BDMusic-releases`）；重新生成一次并覆盖同一个文件，别反复重试 |
| 发布时提示「已有 Release」 | 正常：同一版本多平台共用一个 tag。脚本会在那一页上补本平台的附件，同名附件跳过，不重复上传；标题会更新成 `BD Music 1.2.1 (Windows)` 这种带平台的样子 |
| 发 mac 版提示「release/ 里没有 macOS 安装包」 | 先跑 `npm run build:mac`；脚本只认 `BD-Music-<版本>-mac-<arch>.dmg` 和 `.zip`，缺哪个会在报错里写明 |
| 发布完客户端没提示更新 | 检查发布页是不是「最新」、tag 是否高于当前运行版本、正文是否为空、附件名是否正确 |

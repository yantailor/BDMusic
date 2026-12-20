# 发版流程

客户端（`src/main/update.ts`）会读 **`yantailor/BDMusic-releases`** 仓库最新 Release 的**正文**作为更新提示，
所以发版必须按下面的顺序走：版本号、CHANGELOG、tag、安装包、Release。任何一步缺失都会让用户拿不到正确的更新信息。

发布仓库与源码仓库是分开的两个仓库：源码提交与 tag 推 `yantailor/BDMusic`，安装包和 Release 放在 `yantailor/BDMusic-releases`。

## 一、改版本号

`package.json` 与 `package-lock.json` 里的版本号一起改（用 npm 改，别手动只改一个文件）：

```bash
npm version 1.2.0 --no-git-tag-version
```

版本号遵循语义化版本：新增功能升次版本号（1.1.0 → 1.2.0），只修 bug 升修订号（1.2.0 → 1.2.1）。

## 二、补 CHANGELOG 顶部

在 `CHANGELOG.md` 顶部新增一节，格式沿用 Keep a Changelog：

```markdown
## [1.2.0] - 2026-12-20

### 新增
- ……
### 变更
- ……
### 修复
- ……
### 性能
- ……
```

顶部这一节的版本号必须和 `package.json` 完全一致：

```bash
npm run version:check
```

校验 package.json 版本、CHANGELOG 顶部版本、最新 git tag 三者是否一致；不一致会打印差异并以非零退出码结束。

## 三、提交并打 tag

```bash
git add -A
git commit -m "chore(release): 版本号升到 1.2.0"
git tag v1.2.0
npm run version:check      # 三处一致后才会通过
git push origin main
git push origin v1.2.0
```

tag 统一用 `v版本号`，和 Release 的 tag 保持一致（客户端比较版本号时会自动去掉 `v` 前缀）。

## 四、打包

```bash
npm run build:win     # Windows：nsis 安装包 + portable 绿色版 + zip
npm run build:mac     # macOS：dmg + zip（在 macOS 上执行）
```

产物输出到 `release/`：

- 安装包：`release/BD-Music-Setup-1.2.0.exe`
- 绿色版：`release/BDMusic-1.2.0-Win64.exe`
- 压缩包：`release/BD-Music-1.2.0-x64.zip`

打包后先自己装一遍 / 跑一遍绿色版，确认能启动、图标正常、版本号显示为 1.2.0。

## 五、到 BDMusic-releases 建 Release

在 `github.com/yantailor/BDMusic-releases` 上新建 Release：

1. **Tag**：填版本号 `v1.2.0`，与源码仓库的 tag 保持一致。
2. **正文（更新说明）**：写这次改了什么。**客户端把这个正文原样展示在更新弹窗里**，所以请用纯文本 + 列表，不要依赖 Markdown 渲染（弹窗按纯文本显示，换行会保留）。
3. **附件**：上传安装包与便携版：
   - `BD-Music-Setup-1.2.0.exe`（客户端优先下载它）
   - `BDMusic-1.2.0-Win64.exe`（绿色版；没有 Setup 时客户端会退回下载它）
4. 发布后可用下面的命令确认客户端能读到这次更新：

```bash
curl -s -H "User-Agent: BD-Music/1.2.0" \
  https://api.github.com/repos/yantailor/BDMusic-releases/releases/latest
```

返回的 `tag_name` 应是 `v1.2.0`，`body` 就是弹窗里显示的更新说明。

## 附：检查更新的判定规则

- 只有远端版本**严格高于**当前运行版本才提示；检查失败、超时、404、仓库还没发过 Release 都当作没有更新。
- 「不再提醒」把被跳过的版本号记在渲染层 `localStorage`（落盘在 `userData`，绿色版在 exe 同级的 `data` 目录），只压住**同一个版本**；发布更高版本时会照常提示。
- 下载地址优先取 Release 里名字含 `Setup` 的 exe，其次含 `portable` 的 exe，都没有时打开 Release 页面。

# OpenPaper

**开放式论文分享平台** —— 论文、评分与评论都由发布者写进自己的 Git 仓库，所有人用同一套开放协议订阅、校验、阅读与评价。

| 项 | 值 |
| --- | --- |
| 作者 | LostAbaddon |
| 应用版本 | 1.1.0 |
| 协议 | OpenPaperProtocol（OPP）1.0.0 |
| 端 | macOS · Windows · Android · iOS · 网页端 |

中文 | [English](README.en.md)

**协议**：OpenPaper 是 [OpenPaperProtocol（OPP）1.0.0](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md) 的客户端实现 —— 仓库 `.opp/` 下各文件的格式、签名与聚合规则都由该协议规定，本应用的读取、校验、订阅与排序按协议执行；协议说明见 [OpenPaperProtocol 仓库的 README](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/README.md)。

---

## 特点

- **内容在仓库里，不在平台里。** 每个发布人用自己的 Git 仓库发布：论文列表在 `.opp/papers.json`，评分与评论在 `.opp/reviews.json`，作者认领在 `.opp/claims.json`，身份在 `.opp/publisher.json`。文件格式与签名规则由协议规定，应用按协议读取和校验。
- **没有推荐。** 论文流只有一个列表，只按评分与发布时间排序，分类不参与排序、不设分组。
- **三类角色分开。** 发布人只表示「这里列了一篇论文」；作者身份由本人签名认领；评分与评论另写一个文件。
- **论文必须有正文。** 支持 Markdown、PDF、Word、LaTeX、Lean 五种格式；每一份正文都是仓库里的真实文件 `papers/<entry_id>/<原文件名>`。
- **私钥只在本机。** 没有谁能替你签名，网页后台也不接触私钥。
- **仓库地址来自你自己。** 应用不内置任何仓库；只要令牌对某个仓库有写权限（控制权在你手里），这个仓库就一定能用。

---

## 目录

- [下载](#下载)
- [快速上手](#快速上手)
- [搜索公式](#搜索公式)
- [使用要点](#使用要点)
- [协议与仓库里的文件](#协议与仓库里的文件)
- [数据与隐私](#数据与隐私)
- [从源码运行与构建](#从源码运行与构建)
- [文档](#文档)
- [更新日志](#更新日志)
- [历史版本下载](#历史版本下载)

---

## 下载

### 最新版本 1.1.0

| 平台 | 架构 | 安装包 | 大小 |
| --- | --- | --- | --- |
| macOS | Apple Silicon（arm64） | [openpaper_v1.1.0_arm64.dmg](dist/openpaper_v1.1.0_arm64.dmg) | 6,166,658 字节 |
| macOS | Intel（x64） | [openpaper_v1.1.0_x64.dmg](dist/openpaper_v1.1.0_x64.dmg) | 6,393,567 字节 |
| Windows | x64 | [openpaper_v1.1.0.exe](dist/openpaper_v1.1.0.exe) | 5,313,887 字节 |
| Android | Android 8.0 及以上 | [openpaper_v1.1.0.apk](dist/openpaper_v1.1.0.apk) | 5,091,161 字节 |

SHA-256：

```
2692f711bdb541b2a84a8557ce027c1146c84d52a8a20dbd606d1cc0e87a943e  openpaper_v1.1.0_arm64.dmg
3477c5bebb24148022fac2223a018895db7b08fe0410335406ab53779656d062  openpaper_v1.1.0_x64.dmg
c5875ed39b28f9bb6f42920aa0eda09e230e605605128ea23b2ecafdaac4463c  openpaper_v1.1.0.exe
d9133a8cbb49451807bc094ecb428ba2ebe39e418e7196ee4b733ab95134dbf7  openpaper_v1.1.0.apk
```

- **macOS**：按芯片选一个 dmg —— M 系列（Apple Silicon）用 `_arm64`，Intel 用 `_x64`。安装包是 ad-hoc 签名、未做公证，第一次打开若被系统拦下，在访达里右键 OpenPaper →「打开」，或到「系统设置 → 隐私与安全性」点「仍要打开」。
- **Windows**：NSIS 安装程序，未做代码签名，SmartScreen 提示时选「更多信息 → 仍要运行」。系统缺少 WebView2 时安装程序会自动下载。
- **Android**：release 签名包（APK Signature Scheme v2），安装时按提示允许「安装未知来源应用」。
- **iOS 与网页端**：iOS 安装包暂未提供（需要 Apple Developer 账号签名）；网页端由网页后台托管，见[从源码运行与构建](#从源码运行与构建)。

---

## 快速上手

第一次打开先登录或注册：macOS / Windows / Android / iOS 的账号是本机档案，网页端是网页后台的账号。要发布论文，需要一个 GitHub 仓库和一枚对它有写权限的 fine-grained personal access token（GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens；Repository permissions → Contents 设为 Read and write），向导里有直达链接。

1. **接入仓库**。登录后自动进入四步向导：Git 访问令牌 → 仓库地址（「探测仓库」）→ 发布人身份 → 初始化仓库。探测结果决定你看到的按钮：

   | 探测结果 | 操作 |
   | --- | --- |
   | 空仓库 | 「初始化并提交」：写入 `.opp/` 下四个已签名的骨架文件，一次提交 |
   | 已有 `.opp/`，发布人是本机身份 | 「确定」：直接接入，不改远端 |
   | 已有 `.opp/`，发布人是别的身份 | 「用本机身份接管仓库」：保留已有论文、评分与认领，重签四个文件 |
   | 有内容但没有 `.opp/` | 「`.opp/`」：在已有内容上补齐四个协议文件 |

   向导可以随时关掉，先只读浏览；没接入仓库时，发布、评分、评论、认领会先提示去接入。之后在「我的 → 我的仓库」按同一套流程补齐，也可以在那里随时更换仓库。
2. **发布人身份**。应用在本机生成 Ed25519 密钥，发布人 ID 形如 `k_…`；私钥用通行口令加密后只留在本机。多台设备用同一个身份：在「我的 → 设备与密钥」导出 `.oppkey` 备份，另一台导入。
3. **订阅**。在「订阅」里填仓库地址，选订阅面（论文 / 评论）与权重 `ω`（0–2，默认 1，决定这家仓库在综合评分里的分量）；也可以从别人仓库的 `.opp/subscriptions.json` 导入订阅清单。
4. **发布**。在「发布」里填标题、作者（每行一位 `姓名 | ORCID`，顺序即作者顺序）、分类（逗号分隔）、可选的 DOI / arXiv 与摘要，再加至少一份正文（Markdown、PDF、Word、LaTeX、Lean）。点「提交到仓库」后，正文文件与签名后的 `.opp/papers.json` 在同一次提交里推到你自己的仓库，论文马上出现在论文流里。
5. **参与**。论文详情页可以评分（0–10）、评论（最多 4000 字）、认领作者位、提出异议；这些写操作都要已接入仓库并解锁私钥，没联网时先排队，联网后自动同步。

---

## 搜索公式

论文流的搜索框支持搜索公式：按字段、按发布时间筛选，并用「且 / 或 / 非」组合条件。不写成公式时，整段输入按关键词搜索：标题、摘要、作者、分类任一处包含即命中（`GPT (2024)`、`3D (2024)` 这类输入不会被当成公式）。

- **基础搜索项**
  - `xxx` 或 `(xxx)`：在标题、摘要、作者、分类里找，不分大小写；`(Lost Abaddon)` 这样的词组作为一个整体匹配。
  - `T(xxx)` 只搜标题、`D(xxx)` 只搜摘要、`A(xxx)` 只搜作者、`C(xxx)` 只搜分类。
  - `P c 时间`：把论文的发布时间与给定时间比较。`c` 是 `<`（小于）、`>`（大于）、`=`（等于）、`<=`（不大于）、`>=`（不小于）、`<>`（不等于）之一；时间写成 `YYYY/MM/DD` 或 `YY/MM/DD`（两位年按 20YY，月、日可一位或两位），可再带 `hh:mm` 或 `hh:mm:ss`；按本机本地时区，没写的时、分、秒为 0。
- **运算**：`+` 或、`*` 且、`!` 非，括号分组；优先级 `!` > `*` > `+`，同级从左到右。
- **解析规则**：输入里出现 `+`、`*`、`!`、`X(…)`（单个英文字母紧跟括号）、`P` 加比较符，或者整段被一对括号包住时，按公式解析，字段只认 `T` / `D` / `A` / `C`。语法写错（字段不认识、括号没配对、时间不合法）时，搜索框下方用红字指出错在哪，不显示列表；合法公式一条都没命中才显示「没有匹配的论文」。
- **例子**
  - `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`：作者是 LostAbaddon 且摘要含「量子」，或者标题含「量子」且摘要不含「黑洞」。
  - `Lost * (Abaddon + Tartarus)`：标题、摘要、作者、分类之一含 Lost，同时四者之一含 Abaddon 或 Tartarus。
  - `(Wahaha Dada) * (P < 2026/12/31 12:30)`：发布时间早于 2026-12-31 12:30:00，且四者之一含「Wahaha Dada」。
  - `Alignment + LEAN`：两次关键词搜索的并集。

---

## 使用要点

四个一级入口：**论文流**（全部订阅汇总成的一个列表）、**发布**、**订阅**、**我的**（我的仓库 · 我的评分与评论 · 设备与密钥 · 屏蔽管理 · 设置）。

- **论文流**：一行一篇（作者 · 分类 · 期刊（有则显示）· 发布时间 · 来源数）；只按评分与发布时间排序，分类标签单独筛选、不参与排序。排序四选一：标准（评分 + 时间）、纯时间、时间正序、自定义权重。一次加载 20 条，滑到底自动加载下一批。左滑一行可以评分或屏蔽。
- **阅读**：点一行进论文详情，详情页点「阅读论文」进入全屏阅读页，五种格式都在这一页铺满整个视口。
- **评分与评论**：详情页「我的评分」0–10 分，可改评、可撤回；评论可以只写不打分。都写进你仓库的 `.opp/reviews.json`。
- **认领与异议**：作者名旁的「认领」要至少一项证据（ORCID、公开账号、机构邮箱域名）；别人可以在详情页「提出异议」（未经授权发布 / 元数据有误 / 重复条目 / 冒名认领 / 其他）。
- **屏蔽**：只在本机生效，在「我的 → 屏蔽管理」解除。
- **设置**：外观（跟随系统 / 浅色 / 深色）、语言（中文 / English）、排序权重 α（自身评分）、β（他人评分）、γ（时间），满足 α ≥ β + γ 且三者之和为 1。

---

## 协议与仓库里的文件

| 文件 | 内容 |
| --- | --- |
| `.opp/publisher.json` | 发布人身份：`id`、显示名、公钥、成员、撤销名单 |
| `.opp/papers.json` | 论文列表；正文文件在 `papers/<entry_id>/<原文件名>` |
| `.opp/reviews.json` | 评分与评论 |
| `.opp/claims.json` | 作者认领、认领撤销、异议 |
| `.opp/subscriptions.json` | 可选：订阅清单，供别人导入 |

- 签名：对象先按 RFC 8785（JCS）规范化，再用 Ed25519 签「去掉顶层 `sig` 之后的整个对象」。
- 论文详情页的来源列表逐条标出来源是 `signed`、未签名还是 `invalid`；签名对不上的文件不会被当作已签名内容采信。

完整规范见 [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md)。

---

## 数据与隐私

- **macOS / Windows / Android / iOS**：账号、订阅、抓取到的快照与密钥密文都在这台设备上；应用不连服务器，Git 访问由本机直连 GitHub。
- **网页端**：账号、订阅与抓取缓存存在该账号的网页后台库里；私钥只在你浏览器的 IndexedDB 里（口令加密），后台不接触私钥。
- 仓库地址不内置，全部由你在运行时输入。
- 没有推荐，也没有使用统计或第三方追踪脚本。

---

## 从源码运行与构建

环境：Node 24.3、pnpm 12.3.4；构建桌面端要 Rust ≥ 1.92（Tauri 2.13）；Android 要 JDK 21 与 Android SDK（compileSdk 37）。

```bash
pnpm install

pnpm -F @opp/web dev            # 网页前端开发服务（http://localhost:5173）
pnpm -F @opp/web-server dev     # 网页后台（http://127.0.0.1:8781，配置模板 apps/web-server/config.example.json）
pnpm -F @opp/desktop dev        # 桌面端开发
pnpm test                       # 单元与集成测试
pnpm typecheck
```

### 打包

```bash
pnpm -F @opp/desktop build:dmg     # macOS：arm64、x64 各一个 dmg
pnpm -F @opp/desktop build:win     # Windows：NSIS 安装程序（在 macOS 上交叉编译）
pnpm -F @opp/mobile build:android  # Android：release APK
pnpm dist:build                    # 一键三端，产物收进 dist/openpaper_v<版本>.*
```

- 版本号只有一个来源：根 `package.json` 的 `version`。`pnpm dist:build` 构建前把它同步到 `apps/web|desktop|mobile` 的 `package.json`、`tauri.conf.json`、Android `versionName` 与 iOS `MARKETING_VERSION`，再依次构建 macOS → Windows → Android，最后收集到 `dist/` 并打印大小与 sha256。
- 各平台的构建依赖与签名（macOS 的两个 Rust target、Windows 的 `cargo-xwin` / LLVM / NSIS、Android 的 `openpaper-release.jks`、iOS 的 `pnpm -F @opp/mobile build:ios` 与 Xcode）见 [docs/10-client-shells.md](docs/10-client-shells.md)。

---

## 文档

- [docs/README.md](docs/README.md)：实现规格文档集（产品范围、架构、协议核心、Git 接入、身份、网页后台、离线、设计系统、UX 流程、客户端外壳、测试与验收）。
- [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md)：OpenPaperProtocol 1.0.0 规范正文。

---

## 更新日志

### 1.1.0

**强化了论文搜索**：论文流的搜索框从「整段关键词子串匹配」升级为搜索公式 —— 可按标题、摘要、作者、分类与发布时间筛选，并用 `+`（或）、`*`（且）、`!`（非）组合条件；语法见[搜索公式](#搜索公式)。写错时在搜索框下方用红字指出，不再当作「没有匹配的论文」。

- 应用版本在五端同步为 1.1.0；协议仍是 OpenPaperProtocol 1.0.0，分类标签与四种排序不变。

---

## 历史版本下载

按版本从新到旧排列，最新的 1.1.0 同时列在[下载](#下载)一节。

| 版本 | 平台 | 架构 | 安装包 | 大小 |
| --- | --- | --- | --- | --- |
| 1.1.0 | macOS | Apple Silicon（arm64） | [openpaper_v1.1.0_arm64.dmg](dist/openpaper_v1.1.0_arm64.dmg) | 6,166,658 字节 |
| 1.1.0 | macOS | Intel（x64） | [openpaper_v1.1.0_x64.dmg](dist/openpaper_v1.1.0_x64.dmg) | 6,393,567 字节 |
| 1.1.0 | Windows | x64 | [openpaper_v1.1.0.exe](dist/openpaper_v1.1.0.exe) | 5,313,887 字节 |
| 1.1.0 | Android | Android 8.0 及以上 | [openpaper_v1.1.0.apk](dist/openpaper_v1.1.0.apk) | 5,091,161 字节 |
| 1.0.0 | macOS | Apple Silicon（arm64） | [openpaper_v1.0.0_arm64.dmg](dist/openpaper_v1.0.0_arm64.dmg) | 6,164,367 字节 |
| 1.0.0 | macOS | Intel（x64） | [openpaper_v1.0.0_x64.dmg](dist/openpaper_v1.0.0_x64.dmg) | 6,390,540 字节 |
| 1.0.0 | Windows | x64 | [openpaper_v1.0.0.exe](dist/openpaper_v1.0.0.exe) | 5,311,258 字节 |
| 1.0.0 | Android | Android 8.0 及以上 | [openpaper_v1.0.0.apk](dist/openpaper_v1.0.0.apk) | 5,087,689 字节 |

SHA-256：

```
2692f711bdb541b2a84a8557ce027c1146c84d52a8a20dbd606d1cc0e87a943e  openpaper_v1.1.0_arm64.dmg
3477c5bebb24148022fac2223a018895db7b08fe0410335406ab53779656d062  openpaper_v1.1.0_x64.dmg
c5875ed39b28f9bb6f42920aa0eda09e230e605605128ea23b2ecafdaac4463c  openpaper_v1.1.0.exe
d9133a8cbb49451807bc094ecb428ba2ebe39e418e7196ee4b733ab95134dbf7  openpaper_v1.1.0.apk
028314bc0ce052b95f4b6419fb9798a3a8f262d66bea4d33e722a90ad29835de  openpaper_v1.0.0_arm64.dmg
8ac41c1382b8ba5259a6dcf9d98175500d29eac46a421ca35a3c0487ae545e9c  openpaper_v1.0.0_x64.dmg
9835e4d4c3f60d666b2cc51485dc98429e6d4d7e9fbfbfe337c1dc92d0639859  openpaper_v1.0.0.exe
4116c46f9fc29b6b59f559081a6d130652914be3c4523eb636c474d9c2f59f1b  openpaper_v1.0.0.apk
```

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

## 1.1.0 版本亮点

**1.1.0 强化了论文搜索**：论文流的搜索框从「整段关键词子串匹配」升级为「搜索公式」，可以按字段、按发布时间筛选，也可以把多个条件用且 / 或 / 非组合起来。

- **基础搜索项**：`xxx` 与 `(xxx)` 是裸关键词，在标题、摘要、作者、分类里找（不分大小写，`(Lost Abaddon)` 这样的词组作为一个整体匹配）；`T(xxx)` 只搜标题、`D(xxx)` 只搜摘要、`A(xxx)` 只搜作者、`C(xxx)` 只搜分类；`P c 时间` 比较发布时间，`c` 可以是 `<`、`>`、`=`、`<=`、`>=`、`<>`，时间写成 `YYYY/MM/DD` 或 `YY/MM/DD`（两位年按 20YY），可带 `hh:mm` 或 `hh:mm:ss`（按本地时区，没写的时分秒为 0）。
- **运算**：`+` 或、`*` 且、`!` 非，括号分组，优先级 `!` > `*` > `+`。例如 `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`、`Lost * (Abaddon + Tartarus)`、`(Wahaha Dada) * (P < 2026/12/31 12:30)`、`Alignment + LEAN`（两次关键词搜索的并集）。
- **写错当场提示**：字段不认识、括号没配对、时间不合法等，搜索框下方会用红字说明错在哪；这时不显示论文列表，也不会当成「没有匹配的论文」——只有合法公式没有命中时才给出这个提示。
- **不写公式时照旧**是关键词搜索：标题、摘要、作者、分类任一处包含输入就命中，`GPT (2024)`、`3D (2024)` 这类输入不会被当成公式。
- 分类标签与四种排序（标准 / 纯时间 / 时间正序 / 自定义权重）不变；应用版本在五端与「我的 → 设置」底部的系统信息里同步为 1.1.0，协议仍是 OpenPaperProtocol 1.0.0。

完整的写法与规则见[在论文流里读](#在论文流里读)。

## 特点

- **内容在仓库里，不在平台里。** 每个发布人用自己的 Git 仓库发布：论文列表在 `.opp/papers.json`，评分与评论在 `.opp/reviews.json`，作者认领在 `.opp/claims.json`，身份在 `.opp/publisher.json`。文件格式与签名规则由协议规定，应用按协议读取和校验。
- **没有推荐。** 论文流只有一个列表，只按评分与发布时间排序，分类不参与排序、不设分组。
- **三类角色分开。** 发布人只表示「这里列了一篇论文」；作者身份由本人签名认领；评分与评论另写一个文件。
- **论文必须有正文。** 支持 Markdown、PDF、Word、LaTeX、Lean 五种格式；每一份正文都是仓库里的真实文件 `papers/<entry_id>/<原文件名>`。
- **私钥只在本机。** 没有谁能替你签名，网页后台也不接触私钥。
- **仓库地址来自你自己。** 应用不内置任何仓库；只要令牌对某个仓库有写权限（控制权在你手里），这个仓库就一定能用。

## 目录

- [1.1.0 版本亮点](#110-版本亮点)
- [下载](#下载)
- [界面与导航](#界面与导航)
- [首次启动与初始化](#首次启动与初始化)
- [添加自己的仓库（与更换仓库）](#添加自己的仓库与更换仓库)
- [订阅](#订阅)
- [发布论文](#发布论文)
- [评分、评论、认领与异议](#评分评论认领与异议)
- [我的：设备与密钥、屏蔽、设置](#我的设备与密钥屏蔽设置)
- [协议与仓库里的文件](#协议与仓库里的文件)
- [数据与隐私](#数据与隐私)
- [从源码运行与构建](#从源码运行与构建)
- [文档](#文档)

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

### 历史版本下载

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

- **macOS**：按芯片选一个 dmg —— M 系列（Apple Silicon）用 `_arm64`，Intel 用 `_x64`。安装包是 ad-hoc 签名、未做公证，第一次打开若被系统拦下，在访达里右键 OpenPaper →「打开」，或到「系统设置 → 隐私与安全性」点「仍要打开」。
- **Windows**：NSIS 安装程序，未做代码签名，SmartScreen 提示时选「更多信息 → 仍要运行」。系统缺少 WebView2 时安装程序会自动下载。
- **Android**：release 签名包（APK Signature Scheme v2），安装时按提示允许「安装未知来源应用」。
- **iOS 与网页端**：iOS 安装包暂未提供（需要 Apple Developer 账号签名）；网页端由网页后台托管，见[从源码运行与构建](#从源码运行与构建)。

## 界面与导航

四个一级入口（手机上是底部标签栏，宽屏是左侧栏）：

| 入口 | 内容 |
| --- | --- |
| 论文流 | 全部订阅汇总成的一个列表：搜索（关键词与搜索公式）、排序、分类标签 |
| 发布 | 发布论文的表单（`/publish`） |
| 订阅 | 订阅列表：添加、刷新、暂停 / 恢复、退订、从订阅清单导入 |
| 我的 | 我的仓库 · 我的评分与评论 · 设备与密钥 · 屏蔽管理 · 设置 |

论文流里一行一篇：作者 · 分类 · 期刊（有则显示）· 发布时间（`YYYY/MM/DD`）· 来源数，全部挤在同一行。点一行进论文详情；详情页点「阅读论文」进入全屏阅读页（`/read/:paperId`），Markdown、PDF、Word、LaTeX、Lean 都在这一页铺满整个视口，没有侧栏、底栏和顶栏。

## 首次启动与初始化

### 1. 登录 / 注册

- 打开应用先到登录页：填「用户名」和「密码」→「登录」。第一次用点「注册新账号」，填用户名、密码、确认密码；注册成功即登录。
- 用户名 2–32 个字符，以字母或数字开头，可用字母、数字、下划线、短横线、点；密码 8–128 个字符。
- macOS / Windows / Android / iOS 的账号是本机档案，只存在这台设备上，不需要服务器；网页端是网页后台的账号。

### 2. 向导「开始使用」（四步）

登录之后如果还没接入仓库，会自动进入向导。顶部四个圆点是步骤指示：**Git 访问令牌 → 仓库地址 → 发布人身份 → 初始化仓库**。右上角「关闭 ✕」随时可以退出向导（见本节末尾）。

#### 第 1 步 · Git 访问令牌

去 GitHub 生成一个 fine-grained personal access token：

1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token（应用里有直达链接「去 GitHub 生成访问令牌」）。
2. Repository access：选你要用来发布论文的那个仓库（或 All repositories）。
3. Repository permissions → Contents：选 Read and write。
4. 生成后立刻复制令牌（GitHub 只显示一次），粘进「Git 访问令牌」→「保存令牌」。

令牌只保存在你这边（网页端由后台加密保存，四端存在本机），不会写进任何仓库，也不会出现在日志里。

#### 第 2 步 · 仓库地址

填你的仓库地址，例如 `https://github.com/<用户名>/<仓库名>.git`（还没有仓库就先去 GitHub 建一个空仓库）。点「探测仓库」：应用会检查这个仓库是不是空、默认分支叫什么、有没有 `.opp/`、里面的发布人身份是哪把、令牌有没有写权限。探测结果决定第 4 步出现哪个按钮。

#### 第 3 步 · 发布人身份

- **这台设备还没有身份**：填「显示名称」和「通行口令」（至少 8 个字符）→「保存」。应用在本机生成一对 Ed25519 密钥，发布人 ID 形如 `k_…`；私钥用口令加密后只留在本机。
- **这台设备已有身份但还锁着**：在列表里选那把密钥，输入通行口令 →「解锁私钥」。
- **想让多台设备用同一个发布人身份**：到「我的 → 设备与密钥」导出 `.oppkey` 备份，在另一台设备导入（都用口令加密）。

#### 第 4 步 · 初始化仓库

| 探测结果 | 主按钮 | 按下之后 |
| --- | --- | --- |
| 空仓库 | 初始化并提交 | 写入 `.opp/publisher.json`、`.opp/papers.json`、`.opp/reviews.json`、`.opp/claims.json` 四个已签名骨架文件，一次提交 |
| 已有 `.opp/`，发布人就是本机身份 | 确定 | 直接接入，不改远端 |
| 已有 `.opp/`，发布人是别的身份 | 用本机身份接管仓库 | 保留已有论文、评分与认领，把 `id`、`issued_at` 换成本机身份并重签四个文件，一次提交 |
| 有内容但没有 `.opp/` | `.opp/` | 在已有内容上补四个 `.opp/` 文件并提交，原有文件不动 |

提交成功就进入论文流，向导结束。

**随时可以跳过**：点向导右上角「关闭 ✕」→ 进入只读浏览，可以先添加订阅、看论文。没接入仓库时，发布、评分、评论、认领会先提示去接入仓库。之后从「我的 → 我的仓库」走同一套流程补齐即可；关闭状态按账号记在本机，下次登录不会再弹。

## 添加自己的仓库（与更换仓库）

入口：**我的 → 我的仓库**（`/me/repo`）。

还没接入仓库时，这个页面就是接入表单：

1. **Git 访问令牌**：粘贴 GitHub fine-grained PAT（Repository permissions → Contents 为 Read and write）。已经保存过并且能解开时可以留空。
2. **仓库地址** →「探测仓库」。令牌框里填了东西的话，会在探测前自动保存。
3. 按探测结果出现对应操作：
   - 空仓库：填显示名称 + 通行口令 →「初始化并提交」。
   - 已有 `.opp/`：解锁一把本机密钥 → 同一把身份点「确定」，别的身份点「用本机身份接管仓库」。
   - 有内容但没有 `.opp/`：点「`.opp/`」补上协议文件。
4. 接入成功后页面显示：仓库地址、分支、publisher id，以及两个按钮「发布论文」和「更换仓库」。

几条规则：

- **只认控制权。** 只要令牌对这个仓库有写权限，这个仓库就一定能用 —— `.opp/` 原本属于别的发布人身份也没关系，接管会保留论文、评分与认领，只把身份换成你的并重签。
- **随时更换。** 点「更换仓库」会展开与第一次一样的表单（可「取消」）；接多少个仓库、来回换多少次都行，用过哪个仓库都不会挡住别的仓库。
- **本机没有身份时**，页面提示「这台设备还没有身份，先去「设备与密钥」新建或导入」，并给出入口。
- **权限不够会直接说明**：比如「仓库可读但没有写权限」「令牌已过期，请重新授权」「仓库不存在，或没有权限看到」。

## 订阅

入口：**订阅**（`/subscriptions`）。

### 添加订阅

1. 点右上角「+」（列表为空时还有「添加订阅」按钮）。
2. 在弹层里填：
   - **仓库地址**：例如 `https://github.com/owner/repo.git`，谁的仓库都行。
   - **订阅面**：「论文」「评论」两个复选框 —— 两个都勾 = 论文 + 评论；只勾「论文」= 只订论文；只勾「评论」= 只订评论。至少勾一个。
   - **权重**：0–2，默认 1；它是排序里的 `ω`，决定这家仓库在综合评分里的分量。
3. 点「添加订阅」：应用立刻探测并抓取一次，内容马上进论文流。

### 管理订阅

- 每个订阅项显示：仓库地址、订阅面徽标、权重 `ω`、上次抓取时间；抓取失败会显示「抓取错误」。
- 单项「刷新」立即重抓这一家；右上角 ⟳ 依次刷新全部订阅。
- 左滑一项：「暂停 / 恢复」「退订」。
- **从订阅清单导入**：页面下方「从仓库的订阅清单导入」→ 填仓库地址 →「预览清单」（读该仓库的 `.opp/subscriptions.json`，显示清单是否带签名）→ 勾选 →「导入所选」。

### 在论文流里读

- 搜索框实时筛选，支持搜索公式。基础搜索项有三种写法：`xxx` 与 `(xxx)` 是裸关键词，在标题、摘要、作者、分类里找（不分大小写，`(Lost Abaddon)` 这样的词组作为一个整体匹配）；`T(xxx)` 限定标题、`D(xxx)` 限定摘要、`A(xxx)` 限定作者、`C(xxx)` 限定分类；`P c 时间` 比较发布时间，`c` 可以是 `<`、`>`、`=`、`<=`、`>=`、`<>`，时间写成 `YYYY/MM/DD` 或 `YY/MM/DD`，可带 `hh:mm` 或 `hh:mm:ss`（按本地时区，没写的时分秒为 0，两位年按 20YY）。基础搜索项之间用 `+` 或、`*` 且、`!` 非、括号分组，例如 `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`、`Lost * (Abaddon + Tartarus)`、`(Wahaha Dada) * (P < 2026/12/31 12:30)`、`Alignment + LEAN`（两次关键词搜索的并集）。输入里出现 `+` / `*` / `!`、`X(…)`（单个英文字母紧跟括号）、`P` 加比较符或整段被括号括住的 `(xxx)` 就按公式解析，字段只认 `T` / `D` / `A` / `C`，写错就地报错不当作没有结果；都不出现时整段输入按关键词搜标题、摘要、作者、分类。分类标签只看某一类；排序四选一：标准（评分 + 时间）、纯时间、时间正序、自定义权重。
- 论文行：作者 · 分类 · 期刊（有则显示）· 发布时间 `YYYY/MM/DD` · 来源数，同一行显示。
- 分页：一次 20 条，滑到列表末尾自动加载后面 20 条，加载完就停；换搜索词或排序方式回到第一批 20 条。作者页的论文列表同样是每批 20 条。
- 论文行左滑：「评分」（进详情页评分）、「屏蔽这篇论文」。
- 屏蔽的解除在「我的 → 屏蔽管理」。

## 发布论文

入口：**发布**（`/publish`）—— 它是四个一级入口之一，不用先经过「我的仓库」。没有接入仓库时，这个页面会提示并给一个去「我的仓库」的按钮。

### 表单

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| 标题 | 是 | 论文标题 |
| 作者（每行一位：姓名 \| ORCID） | 是 | 每行一位，`姓名 \| ORCID`，ORCID 可省；行的顺序就是作者顺序，第一行是第一作者 |
| 分类（逗号分隔） | 是 | 例如 `cs.IR, cs.DL`；第一项是分类标签与按分类筛选时用的那一项 |
| DOI 或 arXiv（可选） | 否 | `10.…` 或 `doi.org/…` 记为 DOI；arXiv 编号（如 `2401.01234`）或 `arxiv.org/…` 记为 arXiv；`https://…` 记为链接 |
| 摘要 | 否 | 摘要 |
| 正文（必选，可多份） | **是** | 至少一份；见下 |

作者一栏的写法：

```
Zhang Wei | 0000-0001-2345-6789
Li Na
```

### 正文：必选，一份或多份

- 支持的格式（按扩展名自动识别）：Markdown `.md` / `.markdown`、PDF `.pdf`、Word `.docx`、LaTeX 源码 `.tex` / `.ltx` / `.latex`、Lean 源码 `.lean`。
- 限制：最多 10 份；文本类（Markdown / LaTeX / Lean）上限 20 万字符；二进制（PDF / Word）上限 32 MB；空文件、格式不支持、超限都会当场报错。
- 每份正文显示格式徽标、文件名、字数或大小，右侧 ✕ 可移除。
- 一份都没有时，字段下一直显示红字「论文必须有正文：至少添加一份正文文件才能发布」，「提交到仓库」按钮不可点。

### 提交

1. 点「提交到仓库」。
2. 私钥还锁着时，先弹出解锁层：输入通行口令解锁，原操作接着做。
3. 应用为新论文生成 `entry_id`（`e_…`），把每份正文作为真实文件提交到 `papers/<entry_id>/<原文件名>`，与签名后的 `.opp/papers.json` 在同一次提交里推到你的仓库 —— 在 GitHub 上直接看得见。
4. 提交成功后立刻重新抓取一次你的仓库，新论文马上出现在论文流里。

`.opp/papers.json` 不内嵌正文文本：每条正文只记格式、路径、字节数、sha256 与文件名。

别人想看到你的论文：把仓库地址告诉他，他在「订阅」里加就行；也可以在仓库的 `.opp/subscriptions.json` 里放一份订阅清单让对方「导入所选」。

## 评分、评论、认领与异议

这些写操作都需要已经接入仓库，并在写入时解锁私钥。

- **评分**：论文详情页「我的评分」里拖 0–10 的整数滑杆（松手即提交），或点旁边的 5 / 8 / 10 快捷按钮；再评一次就是改评（新记录 `supersedes` 旧记录）；可「撤回」。写进你仓库的 `.opp/reviews.json`。
- **评论**：论文详情页点「评论」→ 输入（最多 4000 字）→「提交」；可以只评论不打分。
- **离线排队**：没联网时评分 / 评论先排队（顶部显示「N 条待同步」），联网后自动同步。
- **认领作者位**：论文详情 → 作者名旁「认领」→ 填认领人姓名、ORCID、公开账号（如 `github.com/yourname`）、机构邮箱域名（至少一项证据）→「提交认领」。与作者位对不上时会提示将被标为「认领信息不符」，可确认继续或取消。认领写进 `.opp/claims.json`，可在详情页「撤销认领」。
- **异议**：论文详情 →「提出异议」→ 选类型（未经授权发布 / 元数据有误 / 重复条目 / 冒名认领 / 其他）→ 写说明（最多 2000 字）→「提交异议」。
- **作者页**：点论文行里已认证的作者名进入，列出该作者的已认证论文，也可以从那里屏蔽作者。

## 我的：设备与密钥、屏蔽、设置

- **我的 → 设备与密钥**：查看本机身份与密钥；解锁私钥；新建身份（显示名称 + 通行口令）；导出 `.oppkey` 备份（口令加密的 JSON）；导入 `.oppkey`（粘贴 JSON 文本 + 口令）。
- **我的 → 屏蔽管理**：解除屏蔽（作者、发布人、仓库、评分者、论文五类；屏蔽只在本机生效）。
- **我的 → 设置**：
  - 外观：跟随系统 / 浅色 / 深色
  - 语言：中文 / English
  - 排序权重：α（自身评分）、β（他人评分）、γ（时间），约束 α ≥ β + γ 且三者之和为 1
  - 页面最下方一行小字：`OpenPaper 1.1.0 · 协议 1.0.0 · <运行端> · 构建 YYYY/MM/DD`
- **我的 → 我的评分与评论**：列出你给过的评分与评论。
- **导出数据 / 退出登录** 在「我的」页面上。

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

## 数据与隐私

- **macOS / Windows / Android / iOS**：账号、订阅、抓取到的快照与密钥密文都在这台设备上；应用不连服务器，Git 访问由本机直连 GitHub。
- **网页端**：账号、订阅与抓取缓存存在该账号的网页后台库里；私钥只在你浏览器的 IndexedDB 里（口令加密），后台不接触私钥。
- 仓库地址不内置，全部由你在运行时输入。
- 没有推荐，也没有使用统计或第三方追踪脚本。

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
- macOS 双架构需要两个 Rust target：`rustup target add aarch64-apple-darwin x86_64-apple-darwin`。
- Windows 交叉编译需要 `x86_64-pc-windows-msvc` target、`cargo-xwin`、LLVM（`llvm-rc` / `clang-cl` / `lld-link`）与 NSIS（`makensis`）。
- Android release 用 `apps/mobile/android/openpaper-release.jks` 与 `apps/mobile/android/keystore.properties` 签名（两者不进版本库，后续升级必须用同一把密钥）。
- iOS：`pnpm -F @opp/mobile build:ios`（`cap sync ios` → 归档 → 导出 ipa），需要 Xcode 26、已登录的 Apple 账号与 `DEVELOPMENT_TEAM`；工程已备好（`MARKETING_VERSION` 1.1.0），尚未签名出包。

## 文档

- [docs/README.md](docs/README.md)：实现规格文档集（产品范围、架构、协议核心、Git 接入、身份、网页后台、离线、设计系统、UX 流程、客户端外壳、测试与验收）。
- [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md)：OpenPaperProtocol 1.0.0 规范正文。

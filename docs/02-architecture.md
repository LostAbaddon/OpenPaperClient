# 02 · 架构

## 1. 总览

```mermaid
flowchart LR
  subgraph 客户端[五端共用 React SPA]
    UI[界面层] --> APP[应用服务层]
    APP --> CORE[opp-core 协议核心]
    APP --> STORE[本地存储]
    APP --> GIT[git 适配层]
    APP --> ID[身份与密钥]
  end
  UI -. 网页端 .-> SW[Service Worker / IndexedDB]
  GIT --> HOST[Git 托管平台 GitHub / GitLab / Gitea / Gogs / 自建]
  APP -. 网页端 .-> API[OpenPaper Web 后台]
  API --> DB[(每账号 SQLite)]
  API --> HOST
  API --> MAIL[邮件服务]
  APP -. 微信登录 .-> RELAY[登录中继]
  RELAY --> WX[微信开放平台]
```

- 四端（iOS / Android / macOS / Windows）**完全本地**：数据存本机 SQLite，抓取与提交直接连 Git 托管平台；唯一外部服务是微信登录中继（只换 token，不存用户数据）与各登录提供方。
- 网页端由 **SPA + OpenPaper Web 后台** 组成：后台持有账号、订阅抓取缓存与 Git 代理；SPA 在浏览器里完成签名与本地计算，离线靠 Service Worker + IndexedDB。
- 全部端的协议计算都在同一个 `opp-core` 包里（纯 TypeScript，无平台依赖）。

## 2. 代码仓库布局

```text
open-paper-client/
  docs/                     本套文档
  packages/
    opp-core/               协议核心（纯函数，零平台依赖）
    opp-git/                Git 适配层（平台 API / 本地 git / isomorphic-git）
    opp-identity/           密钥、签名器、.oppkey、设备授权
    opp-i18n/               中英文字符串
    opp-local/              四端本机引擎（本地档案、存储、直连抓取、快照）
  apps/
    web/                    网页 SPA（Vite 构建，PWA）
    web-server/             网页后台（Node + TypeScript）
    desktop/                Tauri 2 壳（macOS / Windows）
    mobile/                 Capacitor 壳（iOS / Android）
```

| 包 / 应用 | 职责 | 依赖约束 |
| --- | --- | --- |
| `opp-core` | 规范化、签名与验签、`paper_id`、ORCID 校验、校验清单、TOFU、锚定、别名并集、认领评级、评分归并、排序 | 不依赖 DOM / Node / React；可用在浏览器、Node、Rust 侧（经 JS） |
| `opp-git` | `probeRepo`、`ensureOppRepo`（含空仓库初始化）、`commitFiles`、`fetchRepo`、`getEntryCommitTime` | 依赖 `opp-core`；平台适配器实现统一接口 |
| `opp-identity` | Ed25519 生成与解锁、口令派生（Argon2id）、`.oppkey` 导出导入、设备授权请求与批准、`publisher.json` 维护 | 依赖 `opp-core`；各端密钥后端由壳提供 |
| `opp-i18n` | 文案字典与格式化 | 无依赖 |
| `opp-local` | 四端本机引擎：本地档案（用户名 + 密码）、状态存储（`LocalStore`：`MemoryStore` / `IdbStore`）、Git 直连提交与探测、本机抓取 `localIngest`、快照组装；接口与网页后台 `/api/v1/*` 同形 | 依赖 `opp-core`、`opp-git`（子路径 `github` / `probe` / `url` / `types`，不带 Node 依赖）、`opp-identity` |
| `apps/web` | 路由、页面装配、设计系统组件（`src/components/ui.tsx` 与 `src/styles.css`）、WebCrypto 密钥封装、IndexedDB 存储（`src/lib/db.ts`）、Service Worker、离线队列 | 依赖 packages |
| `apps/web-server` | HTTP API、账号、隔离、抓取调度、Git 代理 | 依赖 `opp-core`（校验） |
| `apps/desktop` / `apps/mobile` | 壳能力（文件系统、安全存储、本地 Git、系统后台任务） | 暴露统一 `NativeBridge` 接口给 SPA |

## 3. 模块边界

### 3.1 协议核心 `opp-core`（详见 03）

纯函数 API：

```ts
canonicalizeJson(value: unknown): Uint8Array
signPayload(payload: object, privateKey: Uint8Array, keyId: string): Sig
verifyFile(file: object, publisher: PublisherFile, opts): { status: 'signed'|'unsigned'|'invalid'; reasons: string[] }
deriveKeyId(publicKey32: Uint8Array): string
makePaperId(entry: Entry): string
validateOrcid(orcid: string): boolean
validatePapersFile(file, ctx): ValidationResult
evaluateClaims(claims, papers, ctx): ClaimView[]
computeAnchors(prev, observations, iface): AnchorState
buildAliasSets(entries): { sets: Map<string, string[]>; conflicts: ...; unverified: ... }
resolveRatings(reviews, aliasSet): EffectiveRating[]
computeScore(p, ctx): { sigma, pi, tau, S, breakdown }
sortPapers(papers, ctx): PaperEntity[]
applyBlocks(papers, blocks): PaperEntity[]
```

### 3.2 Git 适配层 `opp-git`（详见 04）

```ts
interface GitProvider {
  probe(repoUrl: string): Promise<RepoState>
  listRefs(repoUrl: string): Promise<{ branches: string[]; defaultBranch?: string }>
  readFiles(repoUrl: string, ref: string, paths: string[]): Promise<Record<string, Uint8Array>>
  history(repoUrl, path): Promise<CommitInfo[]>          // 新→旧
  commit(repoUrl, { branch, baseSha, files, message, author }): Promise<CommitResult>
  createRef(repoUrl, branch, sha): Promise<void>
}
```

两个实现族：平台 REST（GitHub / GitLab / Gitea / Gogs / 通用）与本地 Git（Tauri Rust 侧 `git2` / 命令行，移动端 isomorphic-git）。各端按能力选择，对外接口一致。

### 3.3 身份 `opp-identity`（详见 05）

- 生成 Ed25519 密钥对；`key_id = "k_" + base64url(sha256(pubkey)).slice(0, 16)`。
- 私钥只经 `SecureKeyStore` 接口拿：iOS/macOS Keychain、Android Keystore、Windows DPAPI、网页 IndexedDB（口令加密密文）。
- `publisher.json` 的构建：首次生成、追加成员、轮换 / 新设备双签、撤销密钥、机构信息。
- `.oppkey` 与设备授权请求文件（`opp.devicerequest/1.0.0`）的读写。

### 3.4 本地存储（详见 10）

- 四端 SQLite：单库文件 `openpaper.db`，表结构见 [10-client-shells.md](10-client-shells.md) §3。
- 网页端 IndexedDB：库名 `openpaper`，对象仓库与 SQLite 表同构；快照按账号隔离，退出登录时清除。
- 所有「写入 → 重排」走同一套内存状态机：`store.query` 出视图模型 → `opp-core` 计算。
- 本地变更（我的评分、评论、认领、条目）先进 `outbox` 表，再按 [04-git-integration.md](04-git-integration.md) §6 提交。

### 3.5 网页后台 `web-server`（详见 06）

- 独立 Node 进程；同一域名下托管 SPA 静态文件与 `/api/v1/*`。
- 每账号一个 SQLite 文件（`data/accounts/<account_id>.sqlite`）；全局库 `data/main.sqlite` 只存账号索引、会话、邮箱令牌、限流。
- 后台负责：会话与账号、抓取与校验缓存、Git API 代理、定时刷新、webhook 入口、发送验证 / 重置邮件。
- 后台**不**持有用户私钥与口令；签名在浏览器完成，后台只做验签与转发提交。

## 4. 核心数据流

### 4.1 拉取 → 视图

```mermaid
flowchart TD
  A[触发: 定时 / 手动 / Hook] --> B[fetch 仓库内容]
  B --> C[读 publisher.json → TOFU 判定]
  C --> D[逐个文件解析 + 校验 + 签名状态]
  D --> E[记录 first_seen F 与条目引入提交时间 G]
  E --> F[anchor = min(D, G, F, 旧 anchor)]
  F --> G[别名并集 union-find]
  G --> H[论文实体: 来源 / 作者 / 认领 / 异议]
  H --> I[评分归并 + 本地屏蔽过滤]
  I --> J[综合分排序（只按评分与发布时间）]
  J --> K[渲染论文流 / 详情 / 作者页]
```

1. **拉取**：按订阅的 `repo_url` 获取当前提交的文件（或增量变化的文件）。
2. **身份**：读 `publisher.json`，与本地 `identity_pins` 比对（§3.5 TOFU），再对每个文件按协议 §3.4 评 `signed / unsigned / invalid`。
3. **解析与校验**：按协议 §8.2 清单；错误逐条记录并展示。
4. **时间**：对首次见到的 `entry_id` 记 `F = now`，并用 Git 历史求 `G`；`anchor = min(D, G, F, anchor_prev)`。
5. **别名**：只对 `signed` 条目的 `identifiers` + `versions[]` 做并集；冲突撤并。
6. **实体**：同一 `paper_id` / 同一别名集合的条目归为一个论文实体，保留全部来源。
7. **评价**：合并订阅来的 `reviews.json` + 本地自己的评分，按 `(id, review_id)` 去重、按 `supersedes / withdraws` 取有效链。
8. **屏蔽**：过滤被屏蔽的发布者、仓库、作者、评分者、论文。
9. **排序**：全库单一列表，`S` 降序 → `anchor` 降序 → `paper_id` 升序（分类不参与排序、不分组）；界面可切纯时间 / 时间正序 / 自定义权重。

### 4.2 本机写入 → 上传

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as 应用服务
  participant C as opp-core
  participant L as 本地库
  participant G as Git 平台
  U->>S: 打分 / 写评论 / 新建条目 / 认领
  S->>C: 组新文件内容 (JSON) + 签名字节
  C-->>S: sig
  S->>L: 写入待上传 outbox，立即更新本地视图（乐观）
  S->>G: 读取最新文件 sha → 合并 → 提交
  G-->>S: commit sha
  S->>L: 回填提交哈希、清 outbox、记快照哈希
  S-->>U: 「已提交」/「已排队，稍后重试」
```

- 提交前**必须**先拉最新版本：把本地变更叠加到远端最新内容上再签名（合并策略见 04 §6）。
- 任何失败进入 `outbox` 重试队列；界面显示「待上传 n 项」。

## 5. 信任边界

| 边界 | 规则 |
| --- | --- |
| 私钥 | 只在本机（或浏览器内口令加密）；不出现在仓库、不上传、不进后台日志 |
| 后台 | 只见：账号（用户名、邮箱若绑定）、会话、每账号的订阅与 Git 令牌（加密存储）、抓取的仓库内容；**不见**私钥、口令、其他账号 |
| 仓库数据 | 一律按不可信输入处理：先校验、验签，再入库；`invalid` 不入库 |
| 网络 | Git 请求只访问用户显式提供的仓库 URL 或平台 API 域名；网页后台抓取时必须过 SSRF 校验（06 §7） |
| 展示 | 区分「已认证作者 / 声明作者 / 有异议 / 未签名 / 已撤销」；不把未签名显示为已签名 |
| 时间 | 排序只用 `anchor`（聚合器本地决定），仓库里的 `published_at` 只展示 |

## 6. 跨端与同步

| 端 | 拉取时机 | 写入路径 |
| --- | --- | --- |
| 桌面端 | 常驻进程按 6 小时定时；切回前台立即检查 | 本地 Git 或平台 API |
| 移动端 | 前台刷新 + 系统后台任务（尽力而为，不保证） | isomorphic-git 或平台 API |
| 网页 SPA | 在线时随请求 / SSE；离线时用缓存，重连后拉增量 | 浏览器签名 → 后台代理提交 |
| 网页后台 | 每账号调度器；webhook 触发即时刷新 | 只做转发与缓存 |

- **同一发布者多设备**：各自持有不同 `key_id` 的密钥（经 `rotations[]` 双签批准），都能签自己仓库的文件；提交用 Git 仓库本身做并发协调（baseSha 冲突 → 重拉合并重签）。
- **网页端离线**：IndexedDB 存快照与 outbox，Service Worker 管缓存与可离线响应（详见 07）。

## 7. 状态与查询模型

- 存储只存**事实**：仓库文件快照（哈希）、条目观测（`F`、`anchor`、`flags`）、评分、认领、订阅、设置、屏蔽。
- 视图全部由 `opp-core` 从事实**派发**（derived）：论文实体、别名集合、作者视图、排序结果。不把排序结果写回库。
- 派生逻辑必须纯函数、确定性：同样输入 + 同样的「现在」→ 同样输出（`τ` 按计算时刻取）。
- 本地时间「现在」由时钟注入（便于测试冻结时间）。

## 8. 错误与可观测性

- 统一错误对象 `{ code, message, details? }`；`code` 用大写点分（如 `GIT.PROBE_FORBIDDEN`、`OPP.INVALID_SIGNATURE`、`SYNC.OFFLINE`）。
- 用户可见文案由 i18n 提供；不把底层堆栈或令牌打到界面。
- 本地日志只记事件（拉取时间、结果、错误码、提交 sha），不记私钥、口令、完整令牌；滚动保留 14 天 / 单库上限 5 MB。
- 页面级错误边界：一个面板崩不拖垮整个应用。

## 9. 性能预算（初版目标）

| 项 | 目标 |
| --- | --- |
| 论文流首屏（缓存有数据） | < 300 ms 可见（中端机 < 600 ms） |
| 1000 篇论文重新排序 | < 50 ms（增量：评分改动只重算受影响论文 + 比较器） |
| 单次拉取 | 6 小时定时 + 手动；对不变仓库只发 `If-None-Match` / 比对提交 sha，不重新解析全部文件 |
| 包体积 | Web 首屏 JS gzip < 300 KB（`opp-core` 不含任何 UI 依赖） |
| 动画 | 仅 `transform` / `opacity` / `backdrop-filter` 少量元素；`prefers-reduced-motion` 下全部停用 |

## 10. 架构决定

| 决定 | 理由 |
| --- | --- |
| 单一 TypeScript 代码库 | 五端共用协议核心与界面，行为一致 |
| 协议计算全部在客户端 | 私钥、本地评分、屏蔽、排序参数只在本机；后台只做转发 |
| 网页端本地计算 + 后台缓存 | 离线也要能排序与评分，所以 SPA 拿数据自己算，不依赖后台算好 |
| 仓库接入用同一流程（含空仓库初始化） | 所有端、所有用户录入的仓库走同一套 `probe → ensureOppRepo → commit`；仓库地址运行时读取，不写死 |
| 走平台 API + 本地 git 双通道 | 网页与移动端无法依赖本机 git；桌面端可用本地 git 更稳；统一接口屏蔽差异 |
| 局域网无服务；不使用 WebSocket 推送 | 桌面 / 移动端不提供公网入口；网页端用 SSE 或轮询即可 |
| 订阅抓取在后台使用独立仓库镜像缓存 | 多个账号订阅同一仓库只抓一次，校验结果按账号重新计算（`F`、`anchor`、屏蔽各自独立） |

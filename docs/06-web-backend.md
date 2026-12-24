# 06 · 网页端后台（OpenPaper Web）

## 1. 职责与非职责

**做**：账号与登录（用户名 + 密码、Google、微信）、会话、每账号独立的数据库、订阅抓取与校验缓存、Git 平台 API 代理（读写文件、提交、探测、初始化）、定时刷新、webhook 入口、重置 / 验证邮件（按邮箱，可选）、离线同步的增量数据。

**不做**：不存用户私钥与签名口令（签名在浏览器里完成）；不存用户明文密码；不抓取与分析用户行为；不设跨账号的管理员页面；不做推荐。

## 2. 进程与部署

- 单个 Node（≥ 24）+ TypeScript 进程，`apps/web-server`：HTTP 服务（Fastify 或等价）、SQLite（`better-sqlite3`）、进程内调度器。
- 同一域名：`/`、`/assets/*`（带内容哈希，长缓存）与 `/vendor/*`（MarkUp 解析器等随包静态文件，无哈希，`no-cache`）是 SPA 静态文件；`/api/v1/*` 是接口；`/api/*` 一律 `Cache-Control: no-store`（除显式允许）。
- 目录：

```text
data/
  main.sqlite                 账号索引、会话、邮箱令牌、限流
  accounts/<account_id>.sqlite  每账号一个独立库
  mirrors/<sha256(repo)>.git    公共仓库镜像缓存（bare）
  tmp/                         下载与工作临时目录
```

- 端口默认 `8781`（`OP_PORT` 可覆盖）；前面放 Caddy / nginx 做 TLS 终结与静态压缩。部署后必须 HTTPS（`Secure` cookie）。
- WAL 模式；每个账号库同一时刻只有一个写事务（better-sqlite3 同步调用，天然串行）。
- 进程可多实例？初版单进程（调度器内置）；横向扩展不在本版范围。

## 3. 数据库结构

### 3.1 `main.sqlite`

```sql
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,                 -- 随机 UUIDv4 / ULID
  username TEXT,                       -- 登录用户名（显示保留原大小写）
  username_norm TEXT,                  -- 唯一性比较键（小写）；唯一索引 idx_accounts_username_norm
  email TEXT UNIQUE,                   -- 可空（用户名账号不收集邮箱；第三方登录可能无邮箱）
  email_verified_at TEXT,
  password_hash TEXT,                  -- Argon2id 编码串；第三方登录可空
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'zh-CN',
  theme TEXT NOT NULL DEFAULT 'system',
  status TEXT NOT NULL DEFAULT 'active',   -- active | suspended | deleted
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE oauth_identities (
  provider TEXT NOT NULL,              -- 'google' | 'wechat'
  provider_uid TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT, profile_json TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (provider, provider_uid)
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, ip_hash TEXT, ua TEXT, revoked_at TEXT
);
CREATE TABLE email_tokens (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL,  -- verify_email | reset_password
  token_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL, expires_at TEXT NOT NULL,
  used_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
```

### 3.2 `accounts/<account_id>.sqlite`（每账号独立库）

```sql
CREATE TABLE git_connections (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, host TEXT, username TEXT,
  token_ciphertext BLOB NOT NULL, token_nonce BLOB NOT NULL, scopes TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE own_repos (
  id TEXT PRIMARY KEY, repo_url TEXT NOT NULL UNIQUE, provider TEXT, branch TEXT,
  git_connection_id TEXT, last_commit_sha TEXT, created_at TEXT NOT NULL
);
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY, repo_url TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('papers','reviews','both')),
  weight REAL NOT NULL DEFAULT 1 CHECK (weight >= 0 AND weight <= 2),
  enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
  last_fetch_at TEXT, last_commit_sha TEXT, last_error TEXT,
  pinned_id TEXT, known_keys_json TEXT, pinned_at TEXT
);
CREATE TABLE entries (
  repo_url TEXT NOT NULL, entry_id TEXT NOT NULL, publisher_id TEXT,
  paper_id TEXT NOT NULL, issued_at TEXT, d TEXT, g TEXT, f TEXT, anchor TEXT NOT NULL,
  flags_json TEXT, status TEXT, json TEXT NOT NULL, first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repo_url, entry_id)
);
CREATE TABLE refs_state (repo_url TEXT PRIMARY KEY, head_sha TEXT, default_branch TEXT, updated_at TEXT);
CREATE TABLE reviews (
  publisher_id TEXT NOT NULL, review_id TEXT NOT NULL, paper_id TEXT NOT NULL,
  rating INTEGER, comment TEXT, created_at TEXT NOT NULL, supersedes TEXT, withdraws TEXT,
  repo_url TEXT NOT NULL, sign_state TEXT NOT NULL, raw_json TEXT NOT NULL,
  PRIMARY KEY (publisher_id, review_id)
);
CREATE TABLE claims (
  publisher_id TEXT NOT NULL, record_id TEXT NOT NULL, kind TEXT NOT NULL, paper_id TEXT,
  json TEXT NOT NULL, sign_state TEXT NOT NULL, repo_url TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (publisher_id, record_id)
);
CREATE TABLE identity_pins (repo_url TEXT PRIMARY KEY, pinned_id TEXT, known_keys_json TEXT, pinned_at TEXT);
CREATE TABLE blocks (id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE snapshots (repo_url TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, captured_at TEXT NOT NULL,
                        PRIMARY KEY (repo_url, path));
CREATE TABLE time_events (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT, kind TEXT, detail_json TEXT, at TEXT NOT NULL);
CREATE TABLE fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_url TEXT, started_at TEXT, finished_at TEXT,
                        ok INTEGER, commit_sha TEXT, error_code TEXT);
CREATE TABLE changelog (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
                        op TEXT NOT NULL, payload_json TEXT, at TEXT NOT NULL);
```

- 视图（论文实体、别名集合、排序）不入库，按 [03-protocol-core.md](03-protocol-core.md) 的纯函数从表里现算；`changelog` 只记「哪个实体的输入变了」，客户端收到后自己用同一套 `opp-core` 重算。
- 网页端自己的本地评分 / 评论也是 `reviews` 表里的行（`repo_url` = 自己的仓库），离线队列同步回来后写入并提交到 Git。

## 4. 接口约定

- 基路径 `/api/v1`；请求与响应都是 `application/json; charset=utf-8`（SSE 除外）。
- 认证：`op_session` cookie（HttpOnly, Secure, SameSite=Lax）；状态改变请求带 `X-CSRF-Token`（与 `op_csrf` cookie 相同并校验 `Origin`）。
- 错误统一：`{ "error": { "code": "AUTH.BAD_CREDENTIALS", "message": "…", "details": {} } }`；`code` 大写点分。
- 状态码：200 / 201 / 202 / 204 / 400 / 401 / 403 / 404 / 409 / 413 / 422 / 429 / 500。
- 幂等：POST 可带 `Idempotency-Key` 头；服务端把键与响应缓存 24 h（按账号），重复请求回放同一结果。
- 分页：`?limit=&cursor=`（游标是上次返回的 `next_cursor`）。
- 限流：429 + `Retry-After`。
- 时间一律 `YYYY-MM-DDTHH:MM:SSZ`。
- 请求体上限：1 MB（`/git/commit` 例外 48 MB：要带 base64 正文附件）。

## 5. 接口清单

### 5.1 认证（对应 [05-auth-and-identity.md](05-auth-and-identity.md) §3–§5）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/auth/register` | `{username, password}` → 201 + Set-Cookie（注册即登录）；重名 409 `AUTH.USERNAME_TAKEN`，用户名不合规 400 `AUTH.BAD_USERNAME` |
| POST | `/auth/verify` | `{token}` → 标记邮箱已验证并可自动登录（绑定邮箱的账号） |
| POST | `/auth/resend-verification` | `{email}` → 202 |
| POST | `/auth/login` | `{username, password}` → 200 + Set-Cookie（用户名不区分大小写） |
| POST | `/auth/logout` | 撤销当前会话 |
| GET | `/auth/session` | 当前账号、已绑定 provider、csrf token |
| POST | `/auth/password/forgot` | `{email}` → 202 |
| POST | `/auth/password/reset` | `{token, password}` |
| POST | `/auth/password/change` | `{current, password}` |
| GET | `/auth/sessions` | 当前账号的会话列表 |
| DELETE | `/auth/sessions/{id}` | 撤销指定会话 |
| POST | `/auth/oauth/google` | `{idToken}` → 登录 / 建号 / 提示绑定 |
| GET | `/auth/oauth/wechat/start` | 302 到微信 `qrconnect` |
| GET | `/auth/oauth/wechat/callback` | 收 code → 换 token → 建号 / 绑定 → 302 回站内 |

### 5.2 账号

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/me` | 账号资料、绑定列表 |
| PATCH | `/me` | `{display_name?, locale?, theme?}` |
| POST | `/me/email` | 给账号绑定 / 修改邮箱（发验证邮件） |
| GET | `/me/export` | 导出账号与数据（不含令牌与哈希） |
| DELETE | `/me` | 注销账号（删除独立库与会话） |

### 5.3 Git 接入

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/git/connections` | 已连接的 Git 账号（不返回令牌） |
| POST | `/git/connections` | `{provider, token}` → 加密保存 |
| DELETE | `/git/connections/{id}` | 断开 |
| POST | `/git/probe` | `{repo_url}` → `RepoState`（[04](04-git-integration.md) §4） |
| POST | `/git/create-repo` | `{provider, name, private?}` → 新建空仓库并返回 `RepoRef` |
| POST | `/git/commit` | `{repo_url, branch?, base_sha?, files:[{path,content,encoding?}], message}` → `{commit_sha, branch}`（`base_sha: null` 即空仓库首次提交，服务端做空仓库初始化提交；正文文件 `papers/<entry_id>/<文件名>` 不走 JSON 签名，二进制带 `encoding: "base64"`、文本走 UTF-8 明文，校验字节 sha256 与同次提交 papers.json 的 `contents[]` 一致；提交成功后立即重新抓取该仓库） |
| GET | `/git/head` | `?repo_url=` → `{head_sha, branch}` |
| GET | `/git/file` | `?repo_url=&path=` → `{content, blob_sha}` |
| GET | `/assets/{sha256}` | 正文文件（五种格式）→ `{sha256, media_type, size, data}`（`data` 为 base64）；按账号库存取，抓取时按 sha256 校验后才入库 |

**初始化没有专属接口**：浏览器用 `opp-git` 的 `probeRepo` → `ensureOppRepo`（生成四个已签名骨架文件）→ 调 `/git/commit`（`base_sha: null`）；服务端在提交前验签（读 `publisher.json`，验证 `id` 与签名一致）、确认目标是空仓库，再执行首次提交。非空仓库上的提交走同一接口，服务端检查 `base_sha` 是否等于当前 head（不等则 409，`details.head_sha` 回给客户端去合并重签）。

### 5.4 订阅与抓取

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/subscriptions` | 列表（含状态、错误、pinned 信息） |
| POST | `/subscriptions` | `{repo_url, scope, weight}` → 探测 + 入队抓取 |
| PATCH | `/subscriptions/{id}` | `{scope?, weight?, enabled?}` |
| DELETE | `/subscriptions/{id}` | 退订（保留本地已抓数据，标 removed） |
| POST | `/subscriptions/{id}/refresh` | 立即刷新 |
| POST | `/subscriptions/refresh` | 全部刷新 |
| POST | `/subscriptions/import/preview` | `{repo_url}` → 读该仓库 `.opp/subscriptions.json`，返回校验状态与条目 |
| POST | `/subscriptions/import/apply` | `{repo_url, items:[…]}` → 逐条加入订阅 |

### 5.5 数据与同步

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/snapshot` | 全量快照（论文实体、reviews、claims、settings、blocks、my ratings、cursor） |
| GET | `/sync?since=<seq>` | 增量：`{cursor, changes:[{entity_type, entity_id, op, payload, at}], full_reload?}` |
| GET | `/papers/{paper_id}` | 单个论文实体及全部来源、认领、异议、版本 |
| GET | `/authors/{author_key}` | 某作者（ORCID 或 `host:username`，URL 编码）的论文与评论 |
| GET | `/reviews?paper_id=` | 某论文的评分与评论 |
| GET | `/events` | SSE：`event: change` `data: {"cursor": N}`；只在数据变化时推；心跳 25 s |
| GET | `/settings` | 设置（权重、`T½`、`m`、语言、主题、排序默认） |
| PATCH | `/settings` | 更新并校验约束（α ≥ β+γ 等） |
| GET | `/blocks` | 屏蔽列表 |
| POST | `/blocks` | `{kind, key, label}` → 屏蔽（`publisher` / `repo` / `author` / `rater` / `paper`） |
| DELETE | `/blocks/{id}` | 解除 |

### 5.6 其它

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/hooks/github/{hook_id}` | GitHub push webhook（校验 `X-Hub-Signature-256`，只触发刷新，不读正文当数据） |
| GET | `/healthz` | `{ok: true}`（不暴露任何账号数据） |

## 6. 关键流程

### 6.1 提交（代理）

```
浏览器（已解锁私钥）
  → 按 04 §6 组文件 → 重新签名 → POST /git/commit {repo_url, base_sha, files, message}
服务端
  1. 从会话拿 account_id → 取该账号的 git_connection（token 解密）
  2. 校验 repo_url 属于该账号的 own_repos
  3. 读取该仓库当前 publisher.json（缓存或现取）→ 按 03 §2 验签 publisher.json → 取 keys
  4. 对 files 里每个 .opp/*.json：自验签（必须 signed；`id` 必须等于 publisher.id）
  5. 读当前 head：若 base_sha 非空且 ≠ head → 409 { head_sha }
  6. 调平台 API 做提交（多文件一次；首次提交 base_sha=null 时按 04 §5.3 建首个引用）
  7. 成功 → 更新缓存（entries / snapshots / refs_state）→ 写 changelog → 返回 commit_sha
```

- 失败回滚：第 4–6 步任一失败，不更新本地缓存。
- 服务端不会改文件内容；校验不过的提交直接 422 `OPP.VERIFY_FAILED`。

### 6.2 抓取作业

1. 调度器每 60 s 扫 `subscriptions`（`enabled=1` 且 `last_fetch_at` 为空或早于 now − 6 h）→ 入队。
2. 消费者（并发 4）：按 `repo_url` 取全局镜像（`mirrors/<sha256(repo_url)>.git`）；若没有则 clone（走 [§7](#7-抓取调度与-ssrf-防护) 校验）。
3. 取 head sha；与 `refs_state.head_sha` 相同 → 只更新 `last_fetch_at`。
4. 变化 → 读文件 → `publisher.json` 验签 + TOFU（写 `subscriptions.pinned_id` 等）→ 逐文件校验 → 更新 `entries`（F / G / anchor / flags）、`reviews`、`claims`、`snapshots`。
5. 写 `changelog`（`entity_type` + `entity_id` + `op`）；更新 `refs_state`。
6. 错误记 `fetch_log` 与 `subscriptions.last_error`；指数退避（1 h → 2 h → 4 h，上限 12 h），成功后重置。

### 6.3 快照与增量

- `GET /snapshot` 返回当前账号库算出的完整视图输入（同一套 `opp-core` 数据结构）。响应头 `ETag`（cursor）。
- `GET /sync?since=<cursor>` 返回 `seq > since` 的 changelog 行；客户端按行内 `entity_id` 重取对应实体（`payload` 带最小字段）。
- `full_reload: true` 表示游标过期（changelog 已清理或结构迁移），客户端应重取 `/snapshot`。

## 7. 抓取调度与 SSRF 防护

任何由用户输入的 `repo_url`（订阅、探测、提交目标）在服务端网络出口前都要过下面这组检查；不过就返回 `GIT.URL_BLOCKED`。

1. 仅 `https`（本地开发可用 `http` 并限 `OP_ALLOW_HTTP_GIT=1`）；端口只允许 443 / 80 与部署配置的白名单端口；URL 中不允许用户名密码。
2. 解析 DNS 得到全部 IP；对每个 IP 检查并**拒绝**：回环（`127.0.0.0/8`、`::1`）、私网（`10/8`、`172.16/12`、`192.168/16`、`fc00::/7`）、链路本地（`169.254/16`、`fe80::/10`）、组播、未指定地址、IPv4 映射的 IPv6；**云元数据地址**（`169.254.169.254`、`fd00:ec2::254` 等）无条件拒绝。
3. 连接时使用已校验的 IP（自定义 `lookup` / DNS pinning）防 DNS 重绑定；重定向逐跳重新校验，最多 5 跳，禁止跳到上列地址。
4. 限流与限额：单次请求超时 30 s；单文件读取 ≤ 4 MB；一次抓取总量 ≤ 16 MB；`Content-Length` 超限即断开。
5. 自建 Git 内网主机的例外：`OP_ALLOW_PRIVATE_GIT_HOSTS=1` 且主机在 `OP_PRIVATE_GIT_HOSTS` 白名单里才放行；默认关闭。
6. 抓取只读：只用 GET 与 git 的 fetch，不接受被访问仓库回传的指令或重定向以外的东西。

## 8. 账号隔离

- `account_id` 只从会话（`sessions` 表）推导，**不**从 URL、查询参数、请求体读取。
- 每账号一个 SQLite 文件，经 `withAccount(accountId)` 打开，查询天然只落该库。
- 对象 ID（订阅、屏蔽、连接）属于某账号：任何按 ID 取对象的接口都在该账号库里查，查不到一律 404（不区分「不属于你」与「不存在」）。
- 文件系统：`data/accounts/<id>.sqlite` 与 `main.sqlite` 权限 0600，目录 0700；镜像目录不存账号信息。
- 运维没有跨账号的后台页面；跨账号的数据只能通过运维命令行（备份 / 迁移）接触，且必须留操作日志。
- 隔离测试：用 A 的会话请求 B 的订阅 / 屏蔽 / 仓库 → 全部 404；`/sync` 的 `since` 只在账号自己的 changelog seq 上有效。

## 9. 邮件

- 通过 SMTP（`OP_SMTP_URL`）或邮件服务商 HTTP API 发送；发信域配置 SPF / DKIM / DMARC。
- 账号注册（用户名 + 密码）不发邮件；只在按邮箱找回密码（`/auth/password/forgot`）或给账号绑定邮箱（`/me/email`）时发：密码重置、邮箱验证。
- 模板中只放一次性链接与有效期，不放用户内容；链接域名用 `OP_PUBLIC_ORIGIN`。
- 邮件发送失败：记录错误并返回 202（不向调用者泄露账号是否存在），用户可稍后重试。

## 10. 运维与配置

| 项 | 做法 |
| --- | --- |
| 迁移 | `migrations/*.sql` 编号文件，启动时在事务里按序执行，`schema_version` 表记录 |
| 备份 | 每日 `VACUUM INTO` 备份 `main.sqlite` 与全部账号库，保留 14 天 |
| 日志 | JSON 行、`request_id`；不记请求体中的密码 / 令牌 / 私钥；认证接口只记结果码 |
| 请求体限制 | 默认 1 MB；提交接口 8 MB；413 明确返回 |
| 头 | CSP（`default-src 'self'`）、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、HSTS |
| 退出 | SIGTERM 优雅停机：停止调度器、等正在进行的提交完成（≤ 10 s） |

配置来源：`config.json` 文件与环境变量，优先级 **环境变量 > `config.json` > 代码默认值**。

- 默认读 `<cwd>/config.json`（即 `apps/web-server/config.json`）；`--config <path>` 或 `OP_CONFIG=<path>` 可指定别的文件。
- 文件不存在不报错（只用环境变量与默认值）；`--config` / `OP_CONFIG` 显式指定的文件不存在、JSON 非法、出现未知键或类型不对，启动直接报错退出。
- 仓库只放模板 `apps/web-server/config.example.json`（全部键与默认值，机密用 `null`）；真实 `apps/web-server/config.json` 已列入 `.gitignore`（可含机密，不入库）。
- `config.json` 的键是 camelCase，与 `ServerConfig` 及下表环境变量一一对应；值为 `null` 视为未设置。
- 路径项 `dataDir` / `webDist` 开头的 `~` 展开为用户主目录（`~/.cypritestudio/opp/data` → `/Users/<你>/.cypritestudio/opp/data`）；`./data`、`../web/dist` 这类相对路径按**启动时的工作目录**（`apps/web-server`）解析。
- 启动日志打印读到的配置文件路径（没有则写「环境变量与默认值」）。

本机常用的 `config.json` 例子：

```json
{
  "port": 8781,
  "dataDir": "~/.cypritestudio/opp/data",
  "publicOrigin": "http://127.0.0.1:8781",
  "webDist": "../web/dist"
}
```

| `config.json` 键 | 环境变量 | 说明 |
| --- | --- | --- |
| `port` | `OP_PORT` | 端口，默认 8781 |
| `dataDir` | `OP_DATA_DIR` | 数据目录，默认 `./data`（相对启动 cwd；开头 `~` 展开为主目录） |
| `publicOrigin` | `OP_PUBLIC_ORIGIN` | 对外 HTTPS 源（链接与 cookie 用），默认 `http://localhost:<port>` |
| `tokenEncKey` | `OP_TOKEN_ENC_KEY` | 32 字节 base64，加密 `git_connections.token`（AES-256-GCM）；**必须固定配置**。不设则进程内随机（启动打印警告），重启后旧令牌解不开，相关操作报 `GIT.TOKEN_UNREADABLE` 并提示到「我的 → 我的仓库」重填令牌 |
| `mailFrom` / `smtpUrl` | `OP_MAIL_FROM` / `OP_SMTP_URL` | 邮件 |
| `googleClientId` / `googleClientSecret` | `OP_GOOGLE_CLIENT_ID` / `OP_GOOGLE_CLIENT_SECRET` | Google Web 客户端 |
| `wechatAppId` / `wechatAppSecret` / `wechatRedirectUri` | `OP_WECHAT_APP_ID` / `OP_WECHAT_APP_SECRET` / `OP_WECHAT_REDIRECT_URI` | 网站应用微信登录 |
| `allowPrivateGitHosts` / `privateGitHosts` | `OP_ALLOW_PRIVATE_GIT_HOSTS`（`1` 或 `true`）/ `OP_PRIVATE_GIT_HOSTS`（逗号分隔） | 内网 Git 例外（默认关）；`config.json` 里 `privateGitHosts` 写数组 |
| `allowHttpGit` | `OP_ALLOW_HTTP_GIT`（`1` 或 `true`） | 允许 http 仓库地址（默认关） |
| `fetchTimeoutMs` / `fetchMaxBytes` | `OP_FETCH_TIMEOUT_MS` / `OP_FETCH_MAX_BYTES` | 抓取限额默认 30000 / 16 MiB |
| `fetchIntervalHours` | `OP_FETCH_INTERVAL_HOURS` | 默认 6 |
| `webDist` | `OP_WEB_DIST` | 网页 SPA 构建产物目录（不给则只出 API、页面 404；相对启动 cwd，开头 `~` 展开为主目录） |
| `logLevel` | `OP_LOG_LEVEL` | 默认 `info` |
| `ipRateLimitPerMinute` | `OP_IP_RATE_LIMIT_PER_MINUTE` | 未认证接口的 IP 限流（次 / 分钟），默认 10 |

启动：`cd apps/web-server && node --import tsx src/index.ts`（读同目录 `config.json`）；或 `node --import tsx src/index.ts --config /path/to/config.json`；在项目根可用 `pnpm -F @opp/web-server start`（`dev` 为 watch 模式）。密钥（`tokenEncKey`、`smtpUrl`、各 OAuth secret）可以放 `config.json`（不入库），也可以走环境变量；生产部署建议走环境变量 / 部署平台的 secret。

## 11. 验收要点

- 账号 A 与账号 B 的订阅、屏蔽、评论、设置互不可见（接口级 404）。
- `/git/commit` 会拒绝：未签名文件、签名与 `publisher.id` 不一致、`base_sha` 落后（409）、白名单外路径；正文文件（`papers/<entry_id>/<文件名>`）必须与同次提交的 papers.json 对得上（未在 `contents[]` 声明、字节 sha256 与记录的 `sha256` 不符、超 32 MB 一律 400）；旧附件路径（`.opp/assets/<sha 前 16 位>/<文件名>`）仍认，必须 `encoding: "base64"` 且 sha 前缀一致。
- `/assets/{sha256}` 只回本账号账库里已抓到的正文文件（抓取 `papers.json` 时按条目 `contents[].sha256` 校验后入库），没抓到的 sha 回 404。
- 订阅一个内网地址 / `http://169.254.169.254` / 重定向到私网 → 被拒（`GIT.URL_BLOCKED`）。
- 同一仓库被两个账号订阅：只抓一次镜像；各账号的 `F` / `anchor` 与屏蔽独立。
- 抓取的仓库里含 4 MB 以上文件 → 拒绝并记错误，不落库。
- 登出后 `op_session` 立即失效；改密后其它会话全部失效。

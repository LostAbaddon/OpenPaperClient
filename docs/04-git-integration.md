# 04 · Git 接入、仓库探测与空仓库初始化

## 0. 两条前提

1. **仓库地址来自用户**：所有端的仓库地址都来自用户在运行时录入（向导、添加订阅、我的仓库）或由部署配置注入（环境变量）。任何代码、界面、测试夹具里都不内置默认仓库，也不把某个具体账号与仓库写死。
2. **空仓库初始化是通用流程**：任何端、任何用户录入的 Git 地址，第一次接入时都先跑 `probeRepo`；`is_empty === true` 就走 `ensureOppRepo` 初始化。该流程由 `opp-git` 提供，四端与网页后台（Git 代理）调用同一个实现，行为一致。

---

## 1. 适配接口

```ts
interface GitProvider {
  parseUrl(repoUrl: string): RepoRef            // { host, owner, repo, webUrl }
  probe(ref, cred): Promise<RepoState>          // 见 §4
  createRepo?(ref, cred, opts): Promise<RepoRef> // 需要时
  listRefs(ref, cred): Promise<{ branches: string[]; defaultBranch: string | null; headSha: string | null }>
  readFile(ref, cred, refName, path): Promise<{ bytes: Uint8Array; blobSha: string } | null>
  readTree(ref, cred, refName, dir): Promise<string[]>   // 目录下列表
  history(ref, cred, refName, paths: string[]): Promise<CommitInfo[]> // 新→旧
  commit(ref, cred, input: CommitInput): Promise<CommitResult>       // 多文件一次提交
  createBranch(ref, cred, branch: string, atSha: string): Promise<void>
}

interface CommitInput {
  branch: string
  baseSha: string | null        // 空仓库首次提交为 null
  files: { path: string; content: string | Uint8Array }[]
  message: string
  author?: { name: string; email: string }
}

interface CommitResult { sha: string; branch: string; filesChanged: string[] }
```

实现族：

| 实现 | 用在 | 说明 |
| --- | --- | --- |
| 平台 REST（GitHub / GitLab / Gitea / Gogs / 通用） | 网页 SPA 经后台代理；移动端 native HTTP | 覆盖多文件提交、读文件、历史；能力差异见 §11 |
| 本地 Git（Tauri Rust 侧 `git2` / 系统 git 子进程） | macOS / Windows 桌面 | 完整 Git：clone、fetch、commit、push；一次提交多文件天然成立 |
| isomorphic-git + CapacitorHttp | iOS / Android | 需要自定义 http 适配与文件系统适配层；只做必要的 clone / fetch / commit |

---

## 2. 仓库 URL 的解析与规范化

接受：`https://host/owner/repo(.git)`、`git@host:owner/repo(.git)`、`ssh://git@host[:port]/owner/repo(.git)`、自建 `http(s)://`。

- 规范化为平台标识形式 `{ host, owner, repo }`；本地去重键 `canonical = "https://" + host.toLowerCase() + "/" + owner + "/" + repo`（去掉 `.git` 与末尾 `/`）。
- 拒绝：URL 含用户名密码、`javascript:` / `file:` / 其他协议、空路径；前后端都做同样校验。
- 自建 Git 的 `host` 可能是内网地址：四端可以读（用户自己输入）；**网页后台必须在 SSRF 防护下放行**（见 06 §7：公网地址先解析 DNS 检查是不是私网；私网地址默认拒绝，可用部署配置 `OP_ALLOW_PRIVATE_GIT_HOSTS=1` 显式放行）。
- 查询参数与片段一律丢弃。

---

## 3. 授权方式

| 平台 | 授权 | 需要的范围 / 权限 | 备注 |
| --- | --- | --- | --- |
| GitHub | **device flow**（无 client_secret，五端可用）或 fine-grained PAT | 读：仓库内容；写：Contents 读写；建库：Administration 写（fine-grained）或 `repo`（classic） | device flow 由客户端发起，拿到 token 后保存在本机安全存储；网页端把 token 交给后台加密保存 |
| GitLab | OAuth 2.0 + PKCE（公共客户端，无 secret） | `api`、`read_repository`、`write_repository` | CORS 官方支持，SPA 可直连；网页端也可走后台 |
| Gitea | OAuth2 授权码 + PKCE S256（稳定版无 device flow）；或 PAT | `read:repository`、`write:repository`、`write:user`（建库） | |
| Gogs | PAT（账号级、无 scope） | 账号令牌 | 无多文件提交 API，退化逐文件（§6） |
| 通用 / 自建 | 用户自备 PAT（有些只支持 basic auth：用户名 + 令牌） | 用户自行配置 | 一律按最差情况：单文件提交 + 本地 git 兜底 |

- 令牌只放在：iOS/macOS Keychain、Android Keystore、Windows DPAPI、网页后台的加密列（AES-256-GCM，密钥来自部署配置）。**不写进仓库、不写进 URL、不进日志**。
- 令牌失效（401）→ `GIT.TOKEN_EXPIRED`，提示重新授权，不清任何本地数据。
- 已存令牌的密文解不开（部署换过 `tokenEncKey`，或密钥曾未配置而随机生成）→ `GIT.TOKEN_UNREADABLE`，提示到「我的 → 我的仓库」重新填写令牌；连接列表带 `usable: false`，该页在令牌不可用时始终显示填写框与提示。不静默当作「没有令牌」去发匿名请求（那会得到 401，被误报成令牌过期）。
- 建库（`createRepo`）仅在平台 API 支持且用户显式点「新建仓库」时调用；建完即为空仓库，进入 §5 初始化。

---

## 4. 仓库探测 `probeRepo`

```ts
interface RepoState {
  ref: RepoRef
  defaultBranch: string | null     // 平台元数据给的默认分支；可能为空
  isEmpty: boolean                 // 无任何提交（所有分支都没有 commit）
  headSha: string | null
  branches: string[]
  hasOpp: boolean                  // 是否存在 .opp/
  oppFiles: Record<string, boolean> // publisher.json / papers.json / reviews.json / claims.json 是否存在
  publisherIds: string[]           // .opp/publisher.json 存在时解析出的 id（可能多个）
  permissions: { read: boolean; write: boolean | 'unknown' }
}
```

探测顺序（以平台 API 为主，通用 git 为辅）：

1. 平台元数据（仓库存在？是否空？默认分支？权限？）。404 → `GIT.NOT_FOUND`（区分「没这个仓库」与「没权限看到」的提示文字）；403 → `GIT.NO_ACCESS`。
2. **空仓库判定**：
   - GitHub：`GET /git/refs/heads` 返回 409 `Git Repository is empty`（或列表为空）即空仓库。**不能**用仓库的 `size === 0` 判空——`size` 每小时才计算一次，刚创建或刚提交过的仓库都会是 0；
   - GitLab：`empty_repo === true`；
   - Gitea：`empty === true`；
   - 通用 git：`git ls-remote --heads <url>` 无任何输出。
   - 任一判定为「空」就设 `isEmpty = true`，**不再尝试读取 `.opp/`**（空仓库读文件会得到 404，要当作正常路径而不是错误）。
3. 非空：读根目录树，查 `.opp/` 是否存在、四个文件各自是否存在；存在 `publisher.json` 就解析出 `publisherIds`（解析失败也保留，交给下一步判断）。
4. 权限：平台元数据给出可写标志；不确定时（`'unknown'`），到真正提交时以 API 的 403 为准。

---

## 5. 空仓库初始化 `ensureOppRepo`

对**任何** `isEmpty === true` 的仓库调用。输入：仓库、用户身份（本地 `publisher.json` 内容 + 签名器）、分支策略、提交者名称与邮箱。

### 5.1 前置检查

1. 有可用的发布人身份（`keys[0]` 私钥在本机可解锁）。向导中身份在生成 / 导入后立刻可用；若没有身份，先走 [05-auth-and-identity.md](05-auth-and-identity.md) 的「生成身份」。
2. `permissions.write !== false`；若平台明确只读 → `GIT.FORBIDDEN_WRITE`，提示「仓库可读但没有写权限」。
3. 分支名解析（**不是**固定 `main` 或 `master`）：
   - 优先取 `defaultBranch`（平台元数据；空仓库时通常是平台的默认分支名，如 `main` 或 `master`）；
   - 若 `defaultBranch` 为空：依次尝试 `main`、`master`（先尝试以其名字创建首个引用，成功即采用，失败换下一个）；
   - 分支名最长 100 字符，按 Git 引用规则校验。
   - 用户可在初始化确认页选择「换一个分支名」（写入一个新建分支，不动平台默认分支的行为由平台决定）。
4. 重新探测一次，确认此刻仍为空（防竞态：别人可能刚推了提交）。若已非空 → 中止初始化，转入 §5.6 的「已有内容」分支。

### 5.2 生成骨架（全部由本机身份签名）

| 路径 | 内容 |
| --- | --- |
| `.opp/publisher.json` | 本机身份的 `publisher.json`：`schema: "opp.publisher/1.0.0"`、`id: keys[0].key_id`、`display_name`、`kind`（个人 / 机构）、`keys[]`、`members`（机构时）、`rotations: []`、`revoked_keys: []`、`issued_at: now`，按 §3.3 签名 |
| `.opp/papers.json` | `{ schema: "opp.papers/1.0.0", id, issued_at, entries: [], sig }` |
| `.opp/reviews.json` | `{ schema: "opp.reviews/1.0.0", id, issued_at, reviews: [], sig }` |
| `.opp/claims.json` | `{ schema: "opp.claims/1.0.0", id, issued_at, records: [], sig }` |

- 四个文件一次写入；GitHub 空仓库例外：Git Data API 在 unborn HEAD 上一律 409，先经 Contents API 写入 `publisher.json` 建出首个提交，其余三个文件随即在其上再提交一次（两次提交，四个文件的内容与签名不变）。`issued_at` 都取本次提交前的同一时刻。
- 可选：若用户勾选「写一份仓库说明」，附带根 `README.md`（固定模板，不是协议文件，无签名）。默认不写，保持仓库干净。
- 空数组的 `entries` / `reviews` / `records` 是合法内容；签名覆盖包括 `sig` 以外的全部字段。
- 正文文件（不是骨架文件，发布时才出现）：`papers/<entry_id>/<原文件名>`，五种格式随 `papers.json` 同一次提交 —— 文本类（Markdown / LaTeX / Lean）走 UTF-8 明文，PDF / Word 走 `encoding: "base64"`，单份上限 32 MB。路径在提交白名单内、不走 JSON 签名校验，但服务端校验字节 sha256 与 `contents[]` 里签过名的 `sha256` 一致（文件须在同一次提交的 papers.json 里声明，未声明或对不上回 400）。条目里只记 `path` + `size` + `sha256`。
- 历史附件路径 `.opp/assets/<sha256 前 16 位>/<文件名>` 仍被白名单接受（只旧条目会用），新发布不再产生。

### 5.3 首次提交

- `CommitInput = { branch: 解析出的分支, baseSha: null, files: 四个文件, message: "chore(opp): initialize OPP repository", author: 用户的 Git 名称与邮箱 }`。
- GitHub：空仓库（unborn HEAD）上 Git Data API（blobs / trees / commits / refs）一律回 409 `Git Repository is empty`，首个提交经 Contents API 建出（`PUT /repos/{o}/{r}/contents/.opp/publisher.json`，带 `branch` 与 `message`）；其余文件再用 Git Data API 追加：blobs → tree（`base_tree` 取首提交的 tree）→ commit（父为首提交）→ `PATCH /git/refs/heads/<branch>`。
- GitLab：空仓库上 `POST /repository/commits`（带 `branch` 与 `actions[]`）建立首个提交。
- Gitea / Gogs / 通用：优先平台「创建或更新文件」接口；不支持多文件则改为逐个文件串行（见 §6 的退化）；本地 Git 直接 `git init && git commit && git push -u origin <branch>`。
- **committer date 必须是当前时间**（不要沿用模板或克隆中的旧日期）：`G` 取该时间，等于 `F`，避免凭空造出 `date_unverified` 之外的异常。
- 提交者名称与邮箱：若用户在向导里没填，用平台账号公开的 name / noreply 邮箱；不编造身份。

### 5.4 初始化后的自检

- 再 `probeRepo` 一次：`isEmpty === false`、`hasOpp === true`、`oppFiles` 四个全为 true、`publisherIds` 含本机 `id`。
- 记录 `headSha`、`branch`、各文件快照哈希；把仓库加入「我的仓库」。
- 若自检不过（读回的文件与提交内容不一致 / publisher id 不一致）→ `GIT.INIT_VERIFY_FAILED`，不把仓库状态标为已就绪。

### 5.5 失败与竞态

| 情形 | 处理 |
| --- | --- |
| 提交时分支已存在（409 / 422 / ref exists） | 重新 `probeRepo`：非空 → 转 §5.6「已有内容」路径；仍空但分支冲突 → 换用解析出的下一个候选分支名重试一次 |
| 403 / 权限不足 | `GIT.FORBIDDEN_WRITE`，界面给「去授权 / 换仓库」两个出口 |
| 网络失败 | `GIT.NETWORK`，可重试；本地已生成的骨架可复用（`issued_at` 重取） |
| 令牌过期 | `GIT.TOKEN_EXPIRED` → 重新授权后回到本流程 |
| 用户在提交前取消 | 什么都不提交；不留半成品（骨架只在内存中） |

### 5.6 非空仓库的处理（探测结果不是空时）

| 情形 | 行为 |
| --- | --- |
| 有内容、无 `.opp/` | **不动已有文件**：在最新 HEAD 之上添加 §5.2 的四个骨架文件并提交。提交说明 `chore(opp): add OPP files`。界面提前告知「将在现有仓库上添加 .opp/，原有文件不变」 |
| 有 `.opp/`、`publisherIds` 含本机 `id` | 直接接管（同一个身份）：拉取、验签、同步；若缺某个文件则补齐缺失文件（不改已有文件） |
| 有 `.opp/`、`publisherIds` 不含本机 `id` | **照样能用**：只要 Git 令牌对仓库有写权限（＝控制权），就用本机身份**接管** —— 读远端 papers / reviews / claims，保留其内容，把 `id` 与 `issued_at` 换成本机身份后重签，连同新的 `publisher.json` 一次提交（说明 `chore(opp): take over with local identity (was <旧 id>)`）；聚合器按 TOFU 记 `identity_changed`，已有条目保留。令牌不可写时给「去授权 / 换仓库」；想沿用原发布人签名，先到「设备与密钥」导入原 `.oppkey` |
| `.opp/` 存在但 `publisher.json` 缺失或校验失败 | 探测不出 publisher id（`publisherIds` 为空）→ 同上「接管」：有写权限即用本机身份重签四个文件（能读到的 papers / reviews / claims 内容保留）；无写权限给「去授权 / 换仓库」 |
| 仓库已被保护分支规则禁止直接推送 | `GIT.PROTECTED_BRANCH`：提示到平台调整或换分支；不绕过保护 |

### 5.7 界面呈现（初始化确认页）

- 标题：「初始化 OPP 仓库」。
- 三行摘要：仓库（`owner/repo`）、分支（解析结果）、将写入 `.opp/` 四个文件（均为本机身份签名）。
- 主按钮「初始化并提交」→ 完成后显示提交短哈希与「四个文件已签名」；次按钮「取消」。
- 用户看到的仓库地址始终是用户自己输入 / 选中的那一个；界面不预填任何示例地址。

---

## 6. 提交（commit）与冲突

### 6.1 提交流程（所有端统一）

```
1. 取 baseSha = 本机记录的该仓库最后提交；重新 fetch 远端 head
2. 若远端 head ≠ baseSha → 读远端最新文件 → 把本地变更按 §6.2 合并进去 → 重新签名 → 以新 head 为父提交
3. 调 provider.commit(branch, baseSha=最新 head, files, message)
4. 若服务端返回非快进 / 409 → 回到第 2 步重试（最多 3 次）
5. 成功 → 回写 headSha、文件快照、清 outbox、更新本地状态
```

- **必须**先做第 2 步的合并再签名；不允许拿旧文件盲目覆盖远端。
- 只有涉事文件重新签名（内容变了的文件）；没变的文件不动。
- 提交只对 `.opp/` 下的协议文件、正文文件（`papers/<entry_id>/…`）、历史附件（`.opp/assets/…`）与用户明确选择的其他文件操作。

### 6.2 合并策略（同一仓库多设备 / 外部提交同时发生）

| 文件 | 合并方式 |
| --- | --- |
| `papers.json` / `papers.d/*.json` | 按 `entry_id` 合并：远端条目保留、本地新增 / 修改的条目按 `entry_id` 覆盖；远端有而本地没有的条目原样保留；`issued_at` 取新 |
| `reviews.json` | 按 `review_id` 合并：把本地新增的记录追加；同一 `review_id` 已存在则本地优先（正常不会撞，ULID 唯一） |
| `claims.json` | 按 `record_id` 合并追加；`revocation` 追加；不动别的记录 |
| `publisher.json` | `keys[]` / `members[]` / `rotations[]` / `revoked_keys[]` 全部按 `key_id` / `old_key_id+new_key_id` 并集合（只增不减）；`display_name` 等用本地新值；`id` 不一致则中止 |
| `subscriptions.json` | 若用户维护它，按 `repo_url` 取并集、`scope` 并集、`weight` 取最大 |
| `papers/<entry_id>/<文件名>` | 只增不改，不做合并；同一次发布里重名文件自动加序号（`-2`、`-3`…） |
| `.opp/assets/<sha 前 16 位>/<文件名>` | 历史附件（旧条目）：内容寻址，同名不同 sha 落在不同目录；只增不改，不做合并 |

### 6.3 提交说明格式

`<type>: <summary>`，例如：

- `papers: add "A Study of Open Paper Aggregation"`
- `papers: retract entry e_01JGF0K2V7`
- `review: rate arxiv:2401.01234 = 8`
- `review: comment on arxiv:2401.01234`
- `claims: claim arxiv:2401.01234 #1`
- `identity: add device key k_7a2b...`
- `identity: revoke key k_7a2b...`

摘要不含用户不必要的隐私信息；长度 ≤ 72 字符。

### 6.4 平台退化

- GitHub / GitLab / Gitea：一次 commit 多文件（各平台的多文件接口不同，见 §11）。
- Gogs 与部分自建：没有多文件接口 → 逐文件串行提交，界面明确提示「此平台仅支持逐文件提交，可能产生多个提交」。
- 任何平台都可用本地 Git 兜底（桌面端直接走本地 Git）。

---

## 7. 拉取（fetch）与快照

| 触发 | 规则 |
| --- | --- |
| 定时 | 默认 6 小时；每端本地调度（系统后台任务 / 常驻进程 / 网页后台定时） |
| 手动 | 下拉刷新 / 刷新按钮，随时可用 |
| Hook | 仅网页后台：用户给自己的仓库配置 push webhook 到 `POST /api/v1/hooks/github/<hook_id>`（校验 `X-Hub-Signature-256`），只触发对应订阅的刷新；四端无公网入口，只靠定时与手动 |
| 回到前台 | 每端在应用回到前台且距上次拉取 > 10 分钟时静默检查一次 |

拉取步骤：

1. 取 head sha；与本地记录的 `last_commit_sha` 相同 → 无事发生（只更新 `last_checked_at`）。
2. 变化 → 拉取变化的文件（平台 API 或 git fetch）；未能列出变化文件时全量读。
3. `publisher.json` → 校验 + TOFU（协议 §3.5，算法见 03 §6）。
4. 其余文件 → 解析 → 校验 → 签名状态（03 §2、§5）。
5. 记录快照哈希（每文件 `sha256`，写 `snapshots`）；首次见到的 `entry_id` 记 `F` 与 `G`，更新 `anchor` 与标志（03 §7）。
6. 构建别名并集、论文实体、作者视图；写 `changelog`（网页后台）或直接重算视图（四端）。
7. 更新订阅状态（最后拉取时间、提交、错误）。

- 并发控制：同一仓库同一时刻只跑一个拉取任务（互斥锁）。
- `invalid` 文件不入库，只保存原文摘要（≤ 64 KB）到 `fetch_errors` 供界面查看。

---

## 8. 外部修改与补齐签名（手工 Git 通道）

用户可直接用 Git 客户端改 `.opp/*.json`（需求 10）：

- 下次拉取发现文件快照哈希变了 → 顶部横幅「检测到外部提交修改了 .opp/ 文件」→ 重读 + 逐文件评签名状态。
- 若外部提交用有效密钥签了名 → 正常 `signed`，直接采用。
- 若是 `unsigned`（手工改后未签）或 `invalid`（签名与内容不符）：
  - 界面显著提示「未签名 / 签名失效」，先展示原文；
  - 提供「补齐签名」：读取当前内容 → 通过校验 → 用本机密钥重新签名（`issued_at = now`）→ 提交一次（提交说明写「重新签名，内容来自外部提交」）；
  - 也可以「忽略此文件」；应用不静默覆盖任何外部改动。
- 外部改动若把 `published_at` 改了：按 03 §7 记 `time_revised` 事件，`anchor` 不受影响（不会前移）。

---

## 9. 各平台能力与接口面

| 能力 | GitHub | GitLab | Gitea | Gogs | 通用 |
| --- | --- | --- | --- | --- | --- |
| 探测 | `GET /repos/{o}/{r}` | `GET /projects/:id` | `GET /repos/{o}/{r}` | `GET /repos/{o}/{r}` | `git ls-remote` |
| 多文件一次提交 | Git Data API（blobs → tree → commit → ref） | `POST /repository/commits` 的 `actions[]` | Contents / Git Data（按服务端版本探测） | 无（逐文件） | 需本地 git |
| 空仓库首次提交 | 先 Contents API `PUT /contents/{path}` 落首个文件，其余文件再走 Git Data API 追加 | commit API 带 `branch` 直接建首提交 | Contents 接口或 Git Data | 逐文件 | 本地 git |
| 读单个文件 | Contents API | Repository files API | Contents API | Contents API | `git show` |
| 历史 | Commits API | Commits API | Commits API | Commits API（可能受限） | `git log` |
| 浏览器直连 | 无 CORS 依据 → 走网页后台代理 | CORS 官方支持 | 取决于部署 | 否 | 否 |
| 建库 | `POST /user/repos` | `POST /projects` | `POST /user/repos` | `POST /user/repos` | 用户自理 |

接口细节以各平台官方文档为准，在 `opp-git` 的适配器里封装；上表是能力面，不是逐字契约。

---

## 10. 错误码

| 错误码 | 触发 | 用户可见提示要点 |
| --- | --- | --- |
| `GIT.URL_INVALID` | URL 解析失败 / 含凭据 / 协议不允许 | 地址格式不对 |
| `GIT.NOT_FOUND` | 仓库不存在或无权限看到 | 检查地址，或授权后再试 |
| `GIT.NO_ACCESS` | 需要登录 / 权限不足（读） | 去授权 |
| `GIT.FORBIDDEN_WRITE` | 没有写权限 | 仓库可读但没有写权限 |
| `GIT.TOKEN_EXPIRED` | 401 / 令牌失效 | 重新授权 |
| `GIT.TOKEN_UNREADABLE` | 已存令牌密文解不开（`tokenEncKey` 换过） | 到「我的 → 我的仓库」重新填写令牌 |
| `GIT.RATE_LIMITED` | 平台限流 | 稍后再试（显示重试时间） |
| `GIT.PROTECTED_BRANCH` | 分支保护禁止直推 | 换分支或到平台调整 |
| `GIT.OPP_MALFORMED` | `.opp/` 文件缺失或校验失败 | 查看错误明细 / 补缺 |
| `GIT.OPP_OTHER_OWNER` | `.opp/` 的 publisher 不是本机身份（库内合并用的错误码，不再阻断流程） | 不阻断：有仓库写权限（控制权）即用本机身份接管（重签 `.opp/` 四个文件）；令牌不可写时去授权 / 换仓库 |
| `GIT.CONFLICT` | 提交冲突（重试 3 次仍失败） | 稍后重试 |
| `GIT.INIT_VERIFY_FAILED` | 初始化后自检不通过 | 重试 / 检查平台状态 |
| `GIT.NETWORK` | 网络错误 / 超时 | 稍后重试 |

---

## 11. 安全

- 以参数数组方式调用本地 git（不经 shell），防命令注入。
- 仓库内容按不可信输入处理：限制单个文件读取 ≤ 4 MB（协议建议单卷 ≤ 1 MB）；解析失败即报错，不执行其中任何文本。
- 网页后台的仓库地址与重定向必须过 SSRF 校验（06 §7）；`localhost`、私网、链路本地、云元数据地址一律拒绝（`OP_ALLOW_PRIVATE_GIT_HOSTS=1` 时例外，且仅对显式配置的主机）。
- 令牌、私钥、口令不出现在日志、错误对象、URL 里。

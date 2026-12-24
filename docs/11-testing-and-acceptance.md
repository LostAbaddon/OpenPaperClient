# 11 · 测试、验收与联调准备

## 1. 测试层级

| 层 | 范围 | 工具 / 方式 | 必过 |
| --- | --- | --- | --- |
| 单元（`opp-core`） | 规范化、签名、`paper_id`、ORCID、校验、TOFU、锚定、别名、认领、评分、排序、屏蔽 | Vitest；03 §12 的黄金向量必须逐条断言 | 是 |
| 单元（工具） | URL 解析、ORCID、日期、i18n 键完整 | Vitest | 是 |
| 集成（`opp-git`） | 临时 bare 仓库 / 本地目录：探测、**空仓库初始化**、提交、合并、冲突、历史取 `G`、改写检测 | Vitest + 本地 git | 是 |
| 集成（`web-server`） | 用户名注册即登录、重名 409、登录与锁定、会话、存量账号补用户名迁移、订阅、抓取、提交代理、SSRF、账号隔离 | Vitest + `supertest` / fetch + 内存或临时 SQLite | 是 |
| 单元（`opp-local`） | 本机档案（注册 / 登录 / 删号）、本机引擎全链路（空仓库初始化 → 探测 → 订阅抓取 → 快照 → 评分 → 认领 → 屏蔽 → 设置） | Vitest + `MemoryStore` + 内存 GitHub API 替身 | 是 |
| 组件 | 设计令牌、响应式、交互态、对比度（axe） | Vitest + Testing Library + Playwright 截图 | 是 |
| 端到端 | 五端关键流程（首启向导 → 初始化 → 订阅 → 评分 → 认领 → 屏蔽） | Playwright（网页）；四端手工 + 冒烟脚本 | 是 |
| 手工专项 | 微信 / Google / Apple 真实登录、各端权限弹窗、手势、深链 | 真机 | 进正式发布前必过 |

- 所有测试夹具里的仓库地址用临时目录或本地 bare 仓库生成；**测试代码里也不写死真实用户的仓库**。
- 真实仓库联调（§7）是单独的手工阶段，不进自动化测试。

## 2. 黄金测试向量

| 项 | 输入 | 期望 |
| --- | --- | --- |
| ORCID | `0000-0001-2345-6789` / `0000-0002-1825-0097` / `0000-0001-2345-6780` | 真 / 真 / 假 |
| `paper_id` 指纹 | `{"a":["zhang"],"t":"a study of open paper aggregation","y":2026}` | `sha256 = 2fa2426cc68458ab9f5cf28c00de4571ae62bf91e2bcb6f0855264e1b63213d9` |
| 排序向量 1 | U 自评 8；三人 7/8/6（ω=1）；τ=1 | σ=0.8，π=0.62，S=0.785 |
| 排序向量 2 | 向量 1 之后 90 天 | τ=0.5，S=0.71 |
| 排序向量 3 | 一人 ω=2 打 10 | π=0.75 |
| 排序向量 4 | 两人 ω=1 打 9、8 | π=0.675 |
| τ | 30 / 90 / 180 / 365 天 | 0.793701 / 0.5 / 0.25 / 0.060139 |
| 作者亲和 | μ=8、n=3 | σ=0.808455 |
| 作者亲和 | μ=3、n=2 | σ=0.310026 |
| 冷启动 | 无评分、无订阅 | σ=π=0.5，S=0.5×0.85+0.15τ |
| 锚定单调 | 旧 anchor=2026-01-01，新观测给 anchor_new=2026-06-01 | anchor 仍是 2026-01-01（只降不升） |
| 锚定保留 | 删掉条目、换新 `entry_id` 重加 | 新条目 anchor 不早于重加时间（旧 anchor 留在同一实体记录里） |
| 别名冲突 | 一条 `versions[]` 含两个不同 `doi:` | 该集合不合并（`alias_conflict`） |
| 认领不符 | claimant.orcid ≠ authors[position-1].orcid 且账号不匹配 | `claim_mismatch` |
| 未签名 claim | `claims.json` 无 sig | `unsigned_claim`，不得 `verified` |

## 3. 需求验收清单

| # | 验收动作 | 通过标准 |
| --- | --- | --- |
| 1 | 新建一篇论文条目并提交 | 仓库 `.opp/papers.json` 出现该条目；`schema` 与签名合法；条目字段齐全 |
| 2 | 添加订阅 → 等定时 / 手动刷新 | 订阅列表出现该仓库，条目入库；手动刷新可触发；网页后台可收 webhook 触发刷新 |
| 3 | 改 `published_at`、伪造 commit 日期、删条目重加 | `anchor` 不前移；`time_revised` / `forward_dated` / `declared_before_history` / `date_unverified` 按条件标注；排序不因声明时间抬高 |
| 4 | 两个仓库同名不同作者、冒名认领、未签名 claim | 不合并；`same_title` 提示；`claim_mismatch` / `unsigned_claim` 不显示为已认证；`dispute(false_claim)` 展示发起者 |
| 5 | 打分与评论 | 写入 `reviews.json`（与 `papers.json` 分开）；改评走 `supersedes`；撤回走 `withdraws`；评分后作者亲和重算，该作者另一篇未评论文的 σ 改变；comment-only 不算分 |
| 6 | 分别订阅 `papers` 与 `reviews` 面 | 两个面各自生效；综合分 = 0.60σ + 0.25π + 0.15τ；α ≥ β+γ 约束在设置里被强制 |
| 7 | 发布人非作者、多作者、认领 | `publisher_role` 三值可填；多名作者按序；认领须匹配作者位；非作者发布显示为代发 |
| 8 | 全站检索「推荐」 | 界面无语义为推荐的功能；协议与文档只有「没有推荐」声明 |
| 9 | 五端登录矩阵 | iOS：微信 / Google / Apple / 本机档案；Android：微信 / Google / 本机档案；macOS：微信 / Google / Apple / 本机档案；Windows：微信 / Google / 本机档案；Web：微信 / Google / 后台用户名密码（注册要用户名 + 密码 + 确认密码）；未配凭据的按钮隐藏 |
| 10 | 首次启动向导 | 向导可随时关闭（关闭后只读浏览，设置入口 `/me/repo`，关闭状态按账号记在本机）；提供 Git 账号与仓库 URL；空仓库被初始化（四个签名文件 + 首提交）；外部 Git 改文件后可「补齐签名」 |
| 11 | 网页后台账号隔离 | A 账号的接口无法读出 B 的任何数据（404）；四端数据全在本机、无账号库 |
| 12 | 发布带多格式正文的论文 | 五格式正文一律作为仓库里的可见文件 `papers/<entry_id>/<原文件名>` 与 `papers.json` 同一次提交（文本类 UTF-8 明文、PDF / Word base64，sha256 与 `contents[]` 对不上、未声明或超 32 MB 回 400），Git 仓库的文件树里直接能看到论文；抓取后条目 `contents[]` 只记 `path` + `size` + `sha256`，`/assets/{sha256}` 可取回；详情页按格式渲染：Markdown（MarkUp 解析器解析、白名单清理后渲染，含表格 / 任务列表 / 代码块；公式由 MathJax 4.1.3 按需加载排版）、LaTeX / Lean 带行号源码、PDF 内嵌、Word 段落表格；正文必选 —— 没有正文文件时发布按钮禁用并红字提示，`publishPaper` 对空正文回 400 |
| 13 | 论文流分页（五端一致） | 一次加载 20 条；滑到列表末尾自动加载后续 20 条（20 → 40 → 45，加载完哨兵消失）；搜索词或排序方式变化后回到第一批 20 条；作者页论文列表同样每批 20 条 |

## 4. UX 与界面验收

| 项 | 检查 |
| --- | --- |
| ≤3 次操作 | 按 [09-ux-flows.md](09-ux-flows.md) §2.1 审计表逐项走一遍：核心任务全部 ≤3 次；不常用项在表里注明 |
| 手势优先 | 卡片左滑出评分 / 屏蔽；订阅项左滑暂停 / 删除；详情左右滑换篇；下拉刷新；底部弹层下滑关闭 |
| 响应式 | 320 / 360 / 375 / 414 / 600 / 768 / 834 / 1024 / 1280 / 1440 / 1728 / 2560 宽无横向溢出、无遮挡、无截断 |
| 分页 | 论文流一次 20 条，滑到末尾自动加载下一批 20 条；加载过程无整页跳动、无控制台错误；1280 / 390 视口均正常 |
| 毛玻璃 | 只在顶栏、底部栏、弹层（含遮罩与轻提示）与全局等待提示；论文流与正文为实底；`@supports` 落回实底正常 |
| 等待提示 | 每个会等待的按钮在等待期间显示转圈 +「处理中…」并禁用；任一接口调用或密钥派生在跑时顶部显示进度条与毛玻璃胶囊（08 §12）；向导「初始化并提交」点下即有提示 |
| 对比度 | 正文 ≥ 4.5:1；本轮取值见 08 §2 的核算 |
| 触控目标 | 所有可点元素 ≥ 44×44（移动）/ 32×32（桌面） |
| 动态字体 | 系统字号 200% 时按钮不重叠、标题不截断 |
| 键盘 | `/` 搜索、`j/k` 移动、`Enter` 打开、`←/→` 详情、`Esc` 关闭；焦点环可见 |
| 无障碍 | 读屏标签齐全；颜色不单独承载信息；axe 扫描无严重项 |
| i18n | 中英文切换即时生效，无硬编码裸字符串；无「推荐」字样 |
| 离线 | 见 §5 |

## 5. 网页离线验收

1. 在线打开，切离线，刷新：壳与已缓存数据可读。
2. 离线打分 + 评论：立刻反映在列表（待同步标记）；关标签页重开仍在。
3. 恢复网络：自动同步到 `reviews.json`（签名 `signed`）；toast 显示条数。
4. 离线改分两次：只有一条有效记录，`created_at` 是离线改分时刻。
5. 同步中断再重试：不重复、不丢失。
6. 未解锁私钥：横幅提示，解锁后才发送。
7. 换账号：看不到上一账号的离线数据。
8. 离线时其它写操作按钮禁用并提示，不产生半截状态。
9. Service Worker 新版本出现提示并能切换。
10. `navigator.storage.persist()` 被拒时只降级不阻塞。

## 6. 安全与负向测试

| 用例 | 期望 |
| --- | --- |
| 篡改文件内容保留旧 `sig` | `invalid`，不入库，界面提供原文 |
| `sig.key_id` 不在 `keys[]` / 已撤销 / 过期 | `invalid`（对应原因） |
| 机构成员密钥未授权 | `member_unauthorized` → `invalid` |
| 换掉 `publisher.json` 的 `id` | `identity_changed` 高亮；不自动当原发布人 |
| 删掉旧公钥 | `key_history_broken` |
| 伪造轮换（缺双签） | `key_history_broken` |
| `publisher.json` 的 `id` ≠ `keys[0].key_id` | 整仓库文件按 `invalid` |
| 订阅 URL：`http://127.0.0.1`、`169.254.169.254`、`10.0.0.1`、`[::1]`、重定向到私网 | `GIT.URL_BLOCKED` |
| 网页 `/git/commit` 提交未签名文件 / 签名与 `id` 不符 / `base_sha` 落后 | 422 / 409，均不改缓存 |
| 账号 A 访问账号 B 的订阅 / 屏蔽 / 仓库 | 404 |
| 会话过期、登出后复用 cookie | 401 |
| 修改密码后旧会话 | 全部失效 |
| CSRF：跨站 POST 无 token | 403 |
| 登录失败 5 次 | 锁定 15 分钟 |
| 仓库内文件 > 4 MB / 抓取总量 > 16 MB | 拒绝并记错误 |
| 请求体溢出 | 413 |
| 日志中搜索令牌 / 私钥 / 口令 | 0 命中 |

## 7. 联调准备（开发期，用户提供）

**原则**：仓库地址、账号、凭据都是运行期数据，不放代码里。下表只用占位值或环境变量名；真实值由开发者在本地 `apps/web-server/config.json`（不入库，模板 `config.example.json`）或设置页里填。

### 7.1 开发者提供的发布仓库（联调数据）

| 项 | 值 |
| --- | --- |
| 托管平台 | GitHub |
| 账号 | `LostAbaddon` |
| 仓库 | `https://github.com/LostAbaddon/MyPapers.git`（联调时为空仓库；分支 `master`） |
| 用途 | 联调「空仓库初始化」与真实发布 / 评论 / 认领提交 |
| 注入方式 | 联调时在设置页手工录入，或 `OPP_DEV_REPO_URL` 环境变量注入；**任何代码与配置模板都不写死** |

- 该仓库为空 → 首次接入必须走 [04-git-integration.md](04-git-integration.md) §5 的初始化：查到的 `defaultBranch = master`，用 `master` 作分支写四个签名文件并提交。
- 联调用 Git 访问令牌不入库：网页后台联调在向导里录入（加密存库），四端联调在设置页录入；机制完成后由开发者填入。

### 7.2 凭据占位表（配置模板与示例里只写占位）

| 变量 | 用途 | 开发占位 | 何时接真 |
| --- | --- | --- | --- |
| `OP_WECHAT_MOBILE_APP_ID` | 微信移动应用（iOS / Android） | `wx_dev_placeholder_mobile` | 阶段二 |
| `OP_WECHAT_MOBILE_APP_SECRET` | 同上 | `PLACEHOLDER_WX_MOBILE_SECRET` | 阶段二 |
| `OP_WECHAT_WEB_APP_ID` | 微信网站应用（Web / 桌面扫码） | `wx_dev_placeholder_web` | 阶段二 |
| `OP_WECHAT_WEB_APP_SECRET` | 同上 | `PLACEHOLDER_WX_WEB_SECRET` | 阶段二 |
| `OP_GOOGLE_WEB_CLIENT_ID` | GIS | `000000000000-dev placeholder.apps.googleusercontent.com` | 阶段二 |
| `OP_GOOGLE_IOS_CLIENT_ID` / `OP_GOOGLE_MACOS_CLIENT_ID` | GoogleSignIn | `placeholder-ios-client` | 阶段二 |
| `OP_GOOGLE_ANDROID_SERVER_CLIENT_ID` | Credential Manager | `placeholder-android-server-client` | 阶段二 |
| `OP_GOOGLE_DESKTOP_CLIENT_ID` | 桌面回环 + PKCE | `placeholder-desktop-client` | 阶段二 |
| `OP_APPLE_TEAM_ID` / `OP_APPLE_KEY_ID` / `OP_APPLE_SERVICE_ID` / `OP_APPLE_BUNDLE_ID` | Sign in with Apple | `PLACEHOLDER_TEAM_ID` / `PLACEHOLDER_KEY_ID` / `com.cyprite.openpaper.service` / `com.cyprite.openpaper` | 阶段二 |
| `OP_APPLE_PRIVATE_KEY` | Apple `.p8` 私钥 | `PLACEHOLDER_P8`（仅本地） | 阶段二 |
| `OP_GITHUB_CLIENT_ID` | GitHub device flow（无 secret） | `PLACEHOLDER_GITHUB_CLIENT_ID` | 阶段二 |
| `OP_GITLAB_CLIENT_ID` | GitLab OAuth PKCE | `PLACEHOLDER_GITLAB_CLIENT_ID` | 阶段二 |
| `OP_GITEA_CLIENT_ID` | Gitea OAuth PKCE | `PLACEHOLDER_GITEA_CLIENT_ID` | 阶段二 |
| `OP_RELAY_URL` | 微信登录中继地址（客户端） | `http://localhost:8790` | 阶段二 |
| `OP_SMTP_URL` / `OP_MAIL_FROM` | 验证 / 重置邮件 | `smtp://localhost:1025` / `no-reply@localhost` | 阶段二 |
| `OP_TOKEN_ENC_KEY` | 后台加密 Git 令牌 | 32 字节 base64 占位 | 首次部署生成 |
| `OP_PUBLIC_ORIGIN` | 对外源 | `http://localhost:8781` | 部署时 |
| `OPP_DEV_REPO_URL` | 联调仓库 | 用户在设置页录入或本地 env | 阶段一末 |
| `OPP_DEV_GIT_TOKEN` | 联调令牌 | 仅本地配置（不入库） | 阶段一末 |

- 「阶段一」= 不依赖真实外部凭据的本地全链路（用本地测试仓库与模拟登录）；「阶段二」= 接入真实账号与 Git 账号。
- 未配置真实凭据时，对应登录按钮**隐藏**；占位值只用于让界面与流程走通（本地模拟登录，不发起真实 OAuth 请求）。
- 占位值统一以 `PLACEHOLDER_` 或 `placeholder` 开头；CI 与提交前检查（`grep`）禁止真实值入库。

## 8. 性能与稳定性

| 项 | 目标 |
| --- | --- |
| 论文流 1000 篇重排 | < 50 ms（中端机 < 100 ms） |
| 首次可交互（网页、有缓存） | < 2 s（中端手机 4G 网络） |
| 单次提交（不含网络） | < 300 ms |
| 内存（四端） | 空闲 < 200 MB；1000 篇论文数据 < 150 MB |
| 崩溃 / 白屏 | 0（错误边界捕获并展示可重试） |
| 离线队列 | 100 条以内同步不阻塞 UI |

## 9. 完成定义（DoD）

1. 所有单元、集成、组件、端到端测试通过；黄金向量全部断言。
2. §3 的 11 条需求逐条验收通过并有截图 / 记录。
3. §4 的 UX 检查与 §5 的离线检查逐条通过。
4. §6 安全负向用例通过。
5. 文档与实现一致：新增字段 / 接口同步更新本目录文档。
6. 构建出的各端包内无占位凭据、无真实令牌，`grep` 检查通过。

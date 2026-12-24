# 07 · 网页端离线（Service Worker 与重连同步）

## 1. 范围

| 离线时可用 | 离线时不可用（按钮置灰并提示「离线不可用」） |
| --- | --- |
| 浏览论文流、论文详情、作者页（缓存内） | 登录 / 注册 / 退出 |
| 本地排序、筛选、搜索（`opp-core` 在本地算） | 添加 / 修改 / 删除订阅 |
| **评分**（离线写入 outbox，重连上传） | 新建 / 编辑 / 撤稿论文条目 |
| **评论**（同上） | 认领、异议、机构成员 |
| 查看自己的待同步数量 | 提交 Git 仓库、初始化、设备授权、导出 `.oppkey` |
| 解除 / 添加屏蔽（仅本地） | 修改设置（权重、`T½`、语言、主题）与账号资料 |

网页端离线**只做三件事**：读、评分、评论；其它操作在离线时直接不可用，不排假队。

## 2. 缓存分层

| 层 | 存什么 | 策略 |
| --- | --- | --- |
| `op-shell-<build>` | `index.html`、构建清单里的入口 JS / CSS、`vendor/markup.js`、图标、字体子集、离线页（MathJax 约 11 MB，不进预缓存） | install 时预缓存；导航请求网络优先（3 s 超时）落回缓存；构建更新换代 |
| `op-static-<build>` | 带内容哈希的静态资源（`/assets/*`）与 MathJax（`/vendor/mathjax/<版本>/*`） | 缓存优先（哈希文件名 / 版本目录，永久）；MathJax 在正文首次出现公式时按需加载并顺手缓存 |
| `op-img` | 头像与图标等少量图片 | stale-while-revalidate，最多 200 条 / 50 MB，LRU |
| IndexedDB `openpaper:<account_id>` | 数据快照（论文实体、reviews、claims、订阅、设置、屏蔽、我的评分）、outbox、cursor | 见 §4 |
| **不缓存** | `/api/v1/auth/*`、`/me`、`/git/*`、`/subscriptions*`、`/my-repo*` 等涉及账号或写入的响应 | 一律 `no-store`，SW 直接放行到网络 |

- `Cache-Control`：`/assets/*` 与 `/vendor/mathjax/*` 为 `public, max-age=31536000, immutable`；`index.html` 为 `no-cache`；API 为 `no-store`。
- 构建产物列表写进 `sw.js` 的 `__WB_MANIFEST`（Workbox 或自写预缓存清单）。**缓存名带构建哈希**；`activate` 时删掉不属于当前的旧缓存。

## 3. Service Worker 生命周期

- 注册：`navigator.serviceWorker.register('/sw.js', { scope: '/' })`；仅在生产构建启用（开发时禁用）。
- `install`：预缓存 shell → `self.skipWaiting()`。
- `activate`：清旧缓存 → `clients.claim()`。
- **更新提示**：检测到新 worker 装好（`updatefound` → `statechange` 到 `installed` 且已有 controller）→ 顶部 banner「有新版本 · 点此更新」。点击时：若 `registration.waiting` 存在，发 `postMessage({type:'SKIP_WAITING'})` 并 `controllerchange` 后 `location.reload()`（3 秒兜底重载）；若 `waiting` 为 null（`install` 里的 `skipWaiting` 已让新 worker 自动接管，`controllerchange` 已经发生过），**直接 `location.reload()`**。不自动静默刷新，避免打断阅读或丢输入。
- 离线检测：**以请求失败与 `navigator.onLine` 双重判断**；不依赖 `Background Sync API`（Safari 支持不齐），改用页面里的 `online` 事件 + 前后台切换 + 手动重试。
- Fetch 分发：
  - `request.mode === 'navigate'` → 壳页（网络优先，4xx/5xx 与网络错误走缓存）。
  - `/assets/` 与 `/vendor/mathjax/` → 缓存优先。
  - `GET /api/v1/snapshot|sync|papers|authors|reviews` → **网络优先**，网络失败返回 `503 {error:{code:"SYNC.OFFLINE"}}`（页面据此改用 IndexedDB，不把 API 响应塞进 Cache Storage）。
  - 其它 `/api/*` → 直通网络，失败即失败。

## 4. IndexedDB 结构（每账号一个库）

```text
openpaper:<account_id>
  meta          { key: 'cursor' | 'schema' | 'last_sync_at' | 'account_id', value }
  papers        key: paper_id       value: 论文实体（含来源、claim、版本、状态、anchor）
  reviews       key: `${publisher_id}|${review_id}`   value: 规范化的 review 记录
  claims        key: `${publisher_id}|${record_id}`   value: claim 记录
  subscriptions key: id             value: 订阅（含状态）
  settings      key: key            value: 设置
  blocks        key: id             value: 屏蔽
  my_ratings    key: paper_id       value: { rating, review_id, created_at, pending }
  outbox        key: op_id          value: 见 §5
  sync_failures key: op_id          value: { op, error, at }
```

- **按账号隔离**：数据库名含 `account_id`；退出登录 / 切换账号时 `indexedDB.deleteDatabase('openpaper:' + oldId)` 并清 `op-*` 缓存。不同账号的数据绝不混用一个库。
- 首次在线进入：`GET /api/v1/snapshot` → 事务写入各 store + `meta.cursor`。
- 之后在线：`GET /api/v1/sync?since=<cursor>` → 按 `entity_type` upsert 对应 store → 写新 `cursor`。
- `full_reload: true` → 丢弃旧数据重取 `/snapshot`（先清 outbox 之外的数据；outbox 不允许被清）。
- 存储配额：启动时 `navigator.storage.persist()` 请求持久化；写失败（`QuotaExceededError`）→ 提示清理并降级为只读离线缓存（不阻止在线使用）。

## 5. Outbox（离线写队列）

```json
{
  "op_id": "o_01JGF9Z6Q7",
  "kind": "review.upsert",
  "payload": {
    "review_id": "r_01JGF9Z6Q8",
    "paper_id": "arxiv:2401.01234",
    "rating": 8,
    "comment": null,
    "created_at": "2026-12-24T10:05:00Z",
    "supersedes": null
  },
  "created_at": "2026-12-24T10:05:00Z",
  "state": "pending",
  "retries": 0,
  "error": null
}
```

- `kind` 只有两种：`review.upsert`（评分、评论、评论 + 评分）与 `review.withdraw`（撤回某条评分 / 评论，`payload` 带 `withdraws: review_id`）。
- **`created_at` 是用户作出评价的时刻**（设备时钟），同步时不改成上传时间；`review_id` 用 ULID 在离线时生成。
- 离线改分：若上一条 `review.upsert` 仍在 outbox 且未同步，直接更新其 `payload`（`rating` / `comment` / `created_at` 更新为最新），不制造多余记录。
- 评分立即反映在本地视图：`my_ratings` 更新 → `opp-core` 重算 `σ` / `S` / 排序（离线也能看到自己评分改变了排序）。
- 评论显示「待同步」的小钟表图标；同步成功后去掉。
- 所有 op 落库即持久：刷新、崩溃、关标签页都不丢。

## 6. 重连同步算法

**触发**：`online` 事件、页面重新可见、应用启动、用户点「重试」。

```
leader = navigator.locks.request('op-sync', ...)   # 多标签页只让一个跑
1. 拉增量：GET /api/v1/sync?since=cursor   （无 cursor 或 401 → 走登录 / 全量）
2. 若 outbox 为空 → 结束（仅更新数据）
3. 若私钥未解锁 → 顶部横幅「有 N 条离线评分 / 评论待同步 —— 解锁私钥后发送」，不丢队列
4. 解锁后，把 outbox 按时间排序，分别合并进自己的仓库文件：
   a. GET /api/v1/git/head?repo_url=<我的仓库>  → head_sha
   b. GET /api/v1/git/file?repo_url=…&path=.opp/reviews.json → 最新内容
   c. 校验最新 reviews.json（signed / unsigned），解析 reviews[]
   d. 按 (id, review_id) 去重，把 outbox 的每条按 §03 §10 的规则并入：
      - review.upsert 且无 supersedes：追加新记录
      - review.upsert 带 supersedes：追加（保持链）
      - review.withdraw：追加 withdraws 记录（不带 rating/comment）
   e. 组新文件：issued_at = now，用本机当前 key 签名
   f. POST /api/v1/git/commit { repo_url, base_sha: head_sha, files:[{path:'.opp/reviews.json', content}], message }
      - 200 → 成功：outbox 标 done 并删；本地 reviews store 更新；cursor 已是最新
      - 409（head 变了）→ 回到 b 重取最新内容 → 重新并入 → 重签 → 再提交（最多 3 次）
      - 422 / 403 / 401 → 标记失败原因（见 §7）
5. 全部处理完：BroadcastChannel('op-sync').postMessage({type:'synced', count, failed}) → 其它标签页刷新本地视图
6. 界面 toast：「已同步 N 条」/「N 条失败 · 查看」
```

- 一次同步把 outbox 里**同一仓库的多个 op 合并为一次提交**（一次 reviews.json 重签）。
- 其它账号的 outbox 在各自的库里，不互相影响。
- **私钥解锁**：口令 → Argon2id → 解密私钥（只在内存）；解锁后一次性完成签名；随后清内存。
- 同步过程中若用户继续打分：新 op 追加到 outbox，下一轮处理（当前循环只处理开始时的快照）。

## 7. 失败处理

| 情形 | 状态 | 处理 |
| --- | --- | --- |
| 网络断 / 超时 | `pending` | 保持队列，下一次触发再试；退避 5 s / 15 s / 60 s |
| 401 会话过期 | 阻塞 | 提示重新登录；outbox 保留；登录同账号后继续；换账号则旧库不动 |
| 403 令牌失效 / 无权 | `failed` | 提示「Git 授权失效，去我的仓库重新连接」；op 保留可重试 |
| 409 提交冲突 | 重试 | 重取文件、重并、重签（最多 3 次）；仍失败标 `failed` |
| 422 校验不过 | `failed` | 展示错误原因；提供「删除这条待同步」 |
| 私钥未解锁 | 不阻塞 | 横幅提示，解锁后继续 |
| 配额不足 | `failed` | 提示清理缓存；outbox 不删 |

- 失败列表在「同步详情」面板（离线横幅点开）里逐条可见：时间、内容摘要、错误、重试 / 丢弃。

## 8. 冲突与一致性规则

- 离线评论 / 评分以 `review_id`（ULID）区分，不同设备的记录不会互相覆盖；同一评分者多条记录按 `created_at` 最新为准（协议 §6.5、§11.1）。
- 远端 `reviews.json` 在离线期间被其它设备或外部提交改过：同步前**总是重读最新内容**再并入，绝不拿旧文件覆盖（04 §6.2 合并策略）。
- 本地 `supersedes` 指向的旧 `review_id` 在最新文件里不存在（极端情况）→ 该条按普通新记录写入，并在同步结果里注明「原记录已不存在」。

## 9. 界面状态

| 状态 | 呈现 |
| --- | --- |
| 在线、无待办 | 正常 |
| 离线 | 顶部细条：「离线 · 可阅读、评分与评论」+ 待同步计数 |
| 有 pending | 卡片评分旁 / 评论旁小钟表；离线条显示「N 条待同步」 |
| 需要解锁才能同步 | 底部 sheet 输入口令（可取消，稍后再同步） |
| 同步中 | 顶部细进度条；不阻断阅读 |
| 同步完成 | toast「已同步 N 条」1.8 s 后消失 |
| 有失败 | 黄色角标 + 「查看」打开同步详情；不静默吞掉 |
| 离线且无缓存 | 空白页 + 「还没有离线的数据；联网后会自动缓存」 |

## 10. 验收测试

1. 在线加载 → DevTools 切 Offline → 刷新页面：壳、论文流、详情、作者页都能打开。
2. 离线给论文打 8 分 + 写评论 → 列表与详情立刻显示（带待同步标记），`S` 重算；关标签页重开仍存在。
3. 恢复网络 → 自动同步：仓库 `.opp/reviews.json` 新增记录且签名状态为 `signed`；提交说明显示对应动作。
4. 离线改分两次（8 → 6）→ 只产生一条有效记录，`created_at` 是第二次改分的离线时刻。
5. 同步时把网络切断：队列保持，重试后成功，无重复记录（按 `(id, review_id)` 去重）。
6. 两个标签页同时在线：只有一个 leader 执行同步（`navigator.locks`），另一个通过 `BroadcastChannel` 更新。
7. 退出登录再以另一个账号登录：看不到上一个账号的缓存数据；旧账号的 IndexedDB 已删。
8. SW 更新：出现「有新版本」提示，点击后刷新到新构建，旧缓存被清。
9. 离线时点「添加订阅」→ 置灰禁用并提示，不产生半截操作。

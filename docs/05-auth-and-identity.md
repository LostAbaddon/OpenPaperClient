# 05 · 登录、账号与跨端身份

## 1. 三个互不相同的概念

| 概念 | 是什么 | 存在哪里 | 作用 |
| --- | --- | --- | --- |
| **应用账号**（登录身份） | 微信 / Google / Apple / 用户名 + 密码的「谁在用什么」 | 四端：本机；网页端：后台账号 | 归属本机设置、订阅、本地评分与屏蔽；网页端还归属后台数据库与抓取任务 |
| **发布人身份** | `publisher.id` + 私钥 | 本机密钥存储 + 仓库 `.opp/publisher.json` | 对 `papers.json` / `reviews.json` / `claims.json` / `publisher.json` 签名 |
| **Git 账号 / 令牌** | 对某个仓库的读写授权 | 本机安全存储；网页端后台加密列 | 拉取与提交 |

三者解绑：换登录方式不影响发布人身份；登录成功不等于能在某设备签名（签名权来自本机私钥，见 §6）；发布人身份也不绑定某个 Git 托管账号。

---

## 2. 五端 × 登录方式

| 端 | 微信 | Google | Apple | 用户名 + 密码 |
| --- | --- | --- | --- | --- |
| iOS | 移动应用 OpenSDK | GoogleSignIn-iOS | Sign in with Apple | 本机档案解锁 |
| Android | 移动应用 OpenSDK | Credential Manager | — | 本机档案解锁 |
| macOS | 网站应用扫码（WebView 内嵌二维码页） | GoogleSignIn macOS | Sign in with Apple | 本机档案解锁 |
| Windows | 网站应用扫码（WebView） | 桌面 OAuth（回环 + PKCE） | — | 本机档案解锁 |
| 网页 SPA | 网站应用扫码 | Google Identity Services | — | 后台账号 |

- 没有配置某登录方式的凭据时，该登录按钮隐藏（不做假按钮）。
- 「四端完全本地」的唯一外部服务例外是微信登录中继（§4），它只换 token，不存用户数据。

---

## 3. 网页端后台账号（用户名 + 密码）

### 3.1 注册

1. 注册表单三个字段：**用户名**、**密码**、**确认密码**；两次密码不一致在界面直接拦下，不发请求。
2. `POST /api/v1/auth/register` `{ username, password }`。
3. 用户名规则（`@opp/core` 的 `parseUsername`，五端共用）：trim → NFKC；2–32 个字符；首字符是字母或数字，其余可为字母、数字、`_`、`-`、`.`（不允许空白与 `@`）。显示保留原大小写，唯一性比较用其小写形式（`username_norm`，唯一索引）。
4. 用户名已被占用 → 409 `AUTH.USERNAME_TAKEN`；格式不合规 → 400 `AUTH.BAD_USERNAME`。
5. 密码规则：≥ 8 字符、≤ 128 字符；界面给强度提示，不强制字符类别。
6. 建 `accounts` 行：`username`、`username_norm`、`display_name = username`，`password_hash` 为 Argon2id 哈希（每账号 16 字节随机盐，`m = 64 MiB, t = 3, p = 1`）；`email` 留空。
7. 注册成功即登录：响应 201，带 `Set-Cookie` 与账号信息，直接进应用（没有邮箱验证这一步）。

### 3.2 登录与退出

- `POST /api/v1/auth/login` `{ username, password }` → 按 `username_norm` 查账号（大小写不敏感）→ 校验 Argon2id → 建会话（§3.4）→ `Set-Cookie`。
- 登录失败一律「用户名或密码不正确」，不透露账号是否存在。
- 限流：同一用户名连续 5 次失败锁 15 分钟；同一 IP 每分钟最多 10 次登录 / 注册请求。计数存 `rate_limits` 表。
- `POST /api/v1/auth/logout` → 撤销当前会话并清 cookie。
- 会话列表可见并可逐个撤销（`GET /api/v1/auth/sessions`、`DELETE /api/v1/auth/sessions/{id}`）。

### 3.3 改密与邮箱重置（按邮箱，可选）

- 注册不再收集邮箱，登录页不设「忘记密码」入口：只用用户名 + 密码的账号忘记密码无法自助找回。
- 接口保留给绑定了邮箱的账号（第三方登录建号、`/me/email` 绑定）：`POST /api/v1/auth/password/forgot` `{ email }` → 无论账号是否存在都回 202；存在则发一次性重置链接（30 分钟，`sha256` 存储）。被撤销的令牌不可再用。
- `POST /api/v1/auth/password/reset` `{ token, password }` → 校验令牌 → 更新 Argon2id 哈希 → **所有旧会话失效** → 可自动登录一次。
- 已登录改密：`POST /api/v1/auth/password/change` `{ current, password }`。

### 3.4 会话

- 会话令牌：32 字节随机数，`Set-Cookie: op_session=<token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`（30 天）。
- 库里只存 `sha256(token)`；每次请求查 `sessions`：未撤销、未过期、`account_id` 取会话表。
- `last_seen_at` 每次更新；`expires_at` 滑动延长（每次请求顺延，最长 30 天）。
- CSRF：状态改变请求要求 `X-CSRF-Token` 头与 `op_csrf` 可读 cookie 双提交一致，并校验 `Origin`（同源）；`SameSite=Lax` 作第二道。
- 安全响应头：`Content-Security-Policy`（默认 `'self'`，禁止内联脚本）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、HSTS（TLS 终结处）。

### 3.5 多登录方式绑定与账号归并

- 一个账号可绑定多种身份：`provider`（`google` / `wechat` / `email`）+ `provider_uid`。
- **归并规则**：
  - 第三方登录返回的可信邮箱（Google 的 `email_verified = true`；Apple 的 `email` 且 `is_private_email = false`）若与某个**已验证邮箱**的账号一致 → 登录后提示「是否绑定到该账号」，用户确认后把该 provider 绑过去；不自动静默合并。
  - 第三方登录没有可用邮箱（多数微信登录）→ 新建账号（无邮箱）。
  - 已登录账号里绑定邮箱（`POST /api/v1/me/email`）：若邮箱已被其他账号验证 → 拒绝并提示「该邮箱已属于另一个账号，请登录那个账号后绑定」；不做跨账号自动合并。
  - 一个 provider 的 `provider_uid` 已属于另一个账号 → 拒绝并提示。
- 账号删除：`DELETE /api/v1/me`（需确认）→ 撤销会话、删该账号的独立库文件、删 `accounts` 与关联行与令牌。不可恢复。
- 数据导出：`GET /api/v1/me/export` → 一个 JSON（账号资料、设置、订阅、屏蔽、本地评分；不含令牌、不含密码哈希）。

### 3.6 后台不保存的东西

- 不保存用户私钥与签名口令（私钥在浏览器 IndexedDB 里口令加密，见 §6.3）。
- 不保存明文密码；Argon2id 哈希只在登录校验时使用。

---

## 4. 微信登录与登录中继

### 4.1 三条路径

| 场景 | 流程 |
| --- | --- |
| iOS / Android | WeChat OpenSDK `sendAuth` → 返回 `code` → 客户端 POST 到登录中继 `/relay/v1/wechat/exchange` → 中继用 appsecret 换 `access_token` → 取 `openid` / `unionid` / 昵称头像 → 回给客户端 |
| macOS / Windows | 应用内 WebView 打开中继的二维码页 `/relay/v1/wechat/qr?state=…`（页面内 `wxLogin.js` / `qrconnect`）→ 扫码确认后中继页通过 `openpaper://oauth/wechat?code=…&state=…` 深链回客户端 → 客户端再调 `/relay/v1/wechat/exchange` |
| 网页 SPA | 跳转 `https://open.weixin.qq.com/connect/qrconnect?appid=…&redirect_uri=<后端 callback>&state=…` → 后端 `/api/v1/auth/oauth/wechat/callback` 收 `code`，在后台用 appsecret 换 token（不经过中继） |

`state` 由客户端 / 后端随机生成并在回调时逐字核对，防 CSRF。

### 4.2 登录中继契约

中继是独立的小服务（默认由项目方部署，也允许自建：设置里填 `relay_url`）。

| 端点 | 输入 | 输出 |
| --- | --- | --- |
| `POST /relay/v1/wechat/exchange` | `{ code, state, platform: "ios"\|"android"\|"macos"\|"windows" }` | `{ openid, unionid?, nickname, avatar_url, state_echo }` |
| `GET /relay/v1/wechat/qr?state=&platform=desktop` | — | 内嵌 `wxLogin.js` 的 HTML 二维码页 |
| `GET /relay/v1/wechat/callback` | 微信回调 `code`、`state` | 返回 HTML，`window.location = openpaper://oauth/wechat?code=…&state=…` |
| `GET /relay/healthz` | — | `{ ok: true }` |

- 中继职责只有一件：持 `appsecret` 调微信接口换 token 并返回身份；**不建库、不写日志到磁盘、不存任何用户数据**。
- `appsecret` 来自中继的环境变量（`WX_APP_SECRET` 等），不通过接口下发；客户端只拿到 `openid` / `unionid` / 昵称 / 头像。
- 中继对 `state` 做 HMAC 签名（`RELAY_STATE_KEY`）校验，防被当作开放代理滥用；`Origin` / `Referer` 白名单只放 `openpaper://` 与自建页面。
- 没有配置微信 `appid` 时，五端都不显示微信登录按钮。

### 4.3 本机账号标识

- 微信登录后得到 `openid`（同应用唯一）与可能有的 `unionid`；本机存 `local_profiles` 行：`provider = 'wechat'`, `uid = openid`（或 `unionid` 优先），昵称与头像作展示。
- 同一个微信号在 iOS 与 Android 的 `openid` 不同（不同移动应用）——所以四端的本机账号按端各自独立，不跨端识别；跨端身份靠「设备授权 / `.oppkey`」（§6），不靠登录账号。

---

## 5. Google 与 Apple

| 端 | 流程要点 | 校验 |
| --- | --- | --- |
| 网页 | Google Identity Services 拿 ID 令牌 → `POST /api/v1/auth/oauth/google { idToken }` | 后台用 Google 公钥集验签：`iss ∈ {accounts.google.com, https://accounts.google.com}`、`aud` = Web client ID、`exp` 未过、`email_verified` 为真；`sub` 作 provider_uid |
| iOS / macOS | GoogleSignIn SDK → `idToken`；本机用 Google JWKS 验签 | `aud` = iOS/macOS client ID；`nonce` 一致 |
| Android | Credential Manager「Sign in with Google」→ ID 令牌 | `aud` = Android client ID（用 `serverClientId` 声明）；`nonce` |
| Windows / 桌面 | 系统浏览器 + 回环 `http://127.0.0.1:<port>` + PKCE（S256）→ code → token → `id_token` | `aud` = 桌面 client ID；`nonce`；state 核对 |

- Google 客户端为公共客户端：不用 client secret，必须 PKCE。
- 公钥集（JWKS）缓存 24 小时，按 `kid` 选键。

**Apple（仅 iOS / macOS）**：

- `ASAuthorizationAppleIDProvider` → `identityToken` + 授权码；`user` 只在首次授权返回。
- 本机用 Apple 公钥（`https://appleid.apple.com/auth/keys`，缓存）验 `identityToken`：`iss = https://appleid.apple.com`、`aud` = Bundle ID、`exp`、`nonce`（若请求带）。
- `email` 可能是中继邮箱（`@privaterelay.appleid.com`），只作显示与「是否可用于归并」的依据。
- 网页端不提供 Apple 登录。

---

## 6. 跨端发布者身份（同一发布者五端继续发布与评论）

### 6.1 首次生成

1. 在设备安全存储生成 Ed25519 密钥对。
2. `key_id = "k_" + base64url(sha256(public_key)).slice(0, 16)`。
3. 组 `publisher.json`：`id = key_id`、`display_name`（用户填）、`kind`（个人 / 机构）、`keys[0] = { key_id, alg: "Ed25519", public_key, valid_from: now, valid_until: null }`、`rotations: []`、`revoked_keys: []`、`issued_at = now`，签名后上传（空仓库时即 [04-git-integration.md](04-git-integration.md) §5 的初始化）。

### 6.2 设备授权（首选路径，私钥不移动）

新设备在**已有同一个发布人身份**的前提下加入：

**新设备生成请求文件**（也编码成二维码显示）：

```json
{
  "schema": "opp.devicerequest/1.0.0",
  "publisher_id": "k_5c1e8a90f3b2d7a4",
  "old_key_id": "k_5c1e8a90f3b2d7a4",
  "new_key_id": "k_7a2b9c4d6e8f1a30",
  "public_key": "<新公钥 base64url>",
  "device_name": "Zhang 的 iPhone",
  "at": "2026-12-24T10:00:00Z",
  "sig_new": { "alg": "Ed25519", "key_id": "k_7a2b9c4d6e8f1a30", "value": "<新钥签名>" }
}
```

- `sig_new` 是**新钥对 `{ old_key_id, new_key_id, at }` 的 JCS 字节**的签名——与 `rotations[]` 里的 `sig_new` 是同一签名，可直接复用。
- `old_key_id` 由新设备从 `publisher.json` 的 `keys[]` 中选一把（默认 `keys[0]`）；`at` = `requested_at`。

**旧设备批准**：

1. 扫二维码或导入请求文件；验 `sig_new`（用请求的公钥）；校验 `key_id(public_key) === new_key_id`；校验 `publisher_id` 属于本机身份；校验 `old_key_id` 在 `publisher.json` 的 `keys[]` 中且未撤销、本机持有其私钥。
2. 展示确认页「把 <device_name>（k_…）加到你的发布人身份？」。
3. 确认后用 `old_key_id` 对同一 `{ old_key_id, new_key_id, at }` 签名得 `sig_old`；在 `publisher.json` 的 `rotations[]` 追加 `{ old_key_id, new_key_id, at, sig_old, sig_new }`；把新公钥追加到 `keys[]`（`valid_from = at`，`valid_until = null`）；`issued_at = now`；重新签名（用旧钥）并提交。
4. 新设备拉取后即可用新钥签 `papers.json` / `reviews.json` / `claims.json`（签名状态 `signed`，TOFU 记为 `key_rotated`）。

**拒绝 / 失败**：旧设备没解锁私钥 → 先解锁；`old_key_id` 被撤销或不在 keys → 拒绝并说明。

### 6.3 加密身份备份 `.oppkey`（换机 / 重装）

```json
{
  "schema": "opp.keybackup/1.0.0",
  "publisher_id": "k_5c1e8a90f3b2d7a4",
  "repo_urls": ["<该身份用到的仓库 URL>"],
  "created_at": "2026-12-24T10:00:00Z",
  "kdf": "argon2id",
  "kdf_params": { "salt": "<16 字节 base64url>", "m_kib": 65536, "t": 3, "p": 1 },
  "cipher": "xchacha20poly1305",
  "nonce": "<24 字节 base64url>",
  "ciphertext": "<密文 + 认证标签的 base64url>"
}
```

- 明文（仅内存）：`{ "keys": [{ "key_id": "k_…", "alg": "Ed25519", "private_key": "<32 字节 base64url>" }] }`。
- 密钥派生：`key = Argon2id(password, salt, 64 MiB, t=3, p=1)` → XChaCha20-Poly1305 加密，AAD = `publisher_id`‖`schema`。
- 口令由用户自设，**不保存、不上传**；导出前再输一遍口令确认；界面显著警告「谁拿到文件并知道口令，谁就能以该身份签名」。
- 导入：校验 `schema` / 解密 / `key_id` 与公钥对应 → 写入本机安全存储；若本机已有同 `publisher_id` 的密钥，弹窗确认覆盖。
- `.oppkey` 不是仓库文件，不进仓库、不进后台。

### 6.4 本机私钥存放

| 端 | 存放 | 约束 |
| --- | --- | --- |
| iOS / macOS | Keychain `kSecClassGenericPassword`，`kSecAttrAccessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly` | 不迁移、不进 iCloud；Secure Enclave 不支持 Ed25519，只能软件密钥 |
| Android | Keystore（API 33+ 支持 Curve25519，TEE，不支持 StrongBox）；低版本用加密文件 + 应用内口令 | 不依赖已弃用的 `security-crypto` |
| Windows | DPAPI（用户范围）或凭据管理器 | 非硬件隔离 |
| 网页 SPA | IndexedDB：口令 → Argon2id（同 `.oppkey` 参数）→ XChaCha20-Poly1305 加密的私钥密文 | 口令只在内存、不落盘、不发后台；刷新页面需重新解锁 |

### 6.5 撤销某台设备

- 在「设备与密钥」页把该设备的 `key_id` 写进 `revoked_keys[]`（含 `revoked_at`、`reason`），用另一把未撤销密钥重签 `publisher.json` 并提交。
- 之后被撤销密钥签出的文件按 `invalid` 处理（协议 §3.4）。

### 6.6 四端「用户名 + 密码」本机档案

- 只作本机档案入口：填用户名 + 密码（注册时多一个确认密码）→ 本机没有该档案时新建身份（生成新 Ed25519 密钥，用该密码加密存入本机安全存储）或「导入 `.oppkey` / 设备授权」；之后打开应用选档案输密码解锁。
- 用户名规则与网页端同一套 `parseUsername`（2–32 个字符、字母或数字开头、可用字母 / 数字 / `_` `-` `.`）；唯一性按小写比较，登录不区分大小写。同一设备重名注册回 409 `AUTH.USERNAME_TAKEN`。
- 参数：`Argon2id(password, salt, m=64 MiB, t=3, p=1)` → 32 字节密钥 → XChaCha20-Poly1305 加密私钥（与 `.oppkey` 同一格式）。
- 本机不存可校验的密码哈希；能否解密判断密码对错。用户名只作档案名，不验证、不发请求。
- 忘记密码无法找回：只能靠 `.oppkey` 或旧设备授权。

---

## 7. 浏览器端私钥与签名（网页 SPA）

- 首次建身份（或导入 `.oppkey`）：选择/设置签名口令 → 派生 → 加密私钥存 IndexedDB（库 `openpaper`，仓库 `keys`）。
- 解锁：口令在内存里用 WebCrypto 派生 / 经 wasm 的 Argon2id，派生完清掉临时缓冲；解锁状态默认 15 分钟无操作自动清除，可设为「关闭页面即锁」。
- 签名在浏览器内完成（Ed25519 可通过 WebCrypto 或 `@noble/ed25519` 实现）；之后把签名后的文件 POST 给后台代理提交。
- 同一浏览器多账号：IndexedDB 按后台 `account_id` 分区（`openpaper:<account_id>`），退出登录清空该区。

---

## 8. 安全核对清单

| 项 | 要求 |
| --- | --- |
| OAuth 授权码流程 | 一律 PKCE（S256）；`state` 随机且逐字核对；Google / Apple 带 `nonce` 并核对 |
| 重定向 URI | 各平台白名单登记；只接受 `http://127.0.0.1` 回环与 `openpaper://` 深链；禁止开放重定向 |
| ID 令牌 | 验签（JWKS，按 kid 选键）、`iss`、`aud`、`exp`、`nonce`；JWKS 缓存 ≤ 24 h |
| 微信 | `appsecret` 只在服务端 / 中继环境变量里；客户端只得 openid / unionid |
| 会话 | HttpOnly + Secure + SameSite=Lax；仅存哈希；改密 / 重置后全部旧会话失效 |
| 限流 | 登录 / 注册按用户名与 IP 双维度限流；重置令牌一次性、有 TTL |
| 密码 | Argon2id（m=64 MiB, t=3, p=1）+ 每账号随机盐；不记录明文 |
| 私钥 | 不进仓库、不进后台、不进日志；导出需再验口令 |
| 本机档案 | 用户名不验证、界面明示；忘密只提示 `.oppkey` / 设备授权 |
| 账号枚举 | 用户名重名明确 409 `AUTH.USERNAME_TAKEN`（注册要能告诉用户被占用）；登录失败文案一致（不区分账号不存在与密码错）；邮箱找回响应一致 |

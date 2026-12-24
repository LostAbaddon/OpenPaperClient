# 10 · 客户端外壳与本地存储

## 1. 工程与工具链

- 单一 TypeScript 代码库（pnpm workspace）；Node 24.3、pnpm 12.3.4、rustc / cargo（Tauri 2.13 要求 ≥ 1.92）、Xcode 26.1.1、Android SDK（compileSdk 37）。
- 端口约定：网页后台 `8781`，Vite 开发服 `5173`；**不使用 8787 / 8788**（被本机其它项目占用）。
- 常用命令：

```bash
pnpm install
pnpm -F @opp/web dev             # 网页 SPA 开发（5173）
pnpm -F @opp/web-server dev      # 网页后台（8781）
pnpm -F @opp/desktop dev         # Tauri 开发
pnpm -F @opp/desktop build       # Tauri 构建（macOS：.app / dmg）
pnpm -F @opp/desktop build:debug # 仅编译调试二进制（不打包）
pnpm -F @opp/desktop build:dmg   # macOS 安装程序：arm64 与 x64 各一个 dmg（build:dmg:arm64 + build:dmg:x64）
pnpm -F @opp/desktop build:win   # Windows 安装程序（NSIS，macOS 上交叉编译）
pnpm -F @opp/desktop dist:collect # 把安装包收进 dist/openpaper_v<版本>_arm64.dmg / _x64.dmg / .exe / .apk
pnpm dist:build                  # 一键构建三端安装程序（macOS arm64 + x64、Windows、Android）并收进 dist/，版本取自 package.json
pnpm -F @opp/mobile sync         # cap sync（资源与插件）
pnpm -F @opp/mobile open:ios     # Xcode 打开
pnpm -F @opp/mobile open:android # Android Studio 打开
pnpm -F @opp/mobile build:android # Android release APK（需 JAVA_HOME=JDK 21）
pnpm -F @opp/mobile build:ios     # iOS 归档 + 导出 ipa（需 Xcode 登录 Apple 账号 + DEVELOPMENT_TEAM）
pnpm test                        # 单元与集成测试（含 opp-core 黄金向量）
```

- 安装程序统一放项目根 `dist/`：`openpaper_v<版本>_arm64.dmg`（macOS Apple Silicon）、`openpaper_v<版本>_x64.dmg`（macOS Intel）、`openpaper_v<版本>.exe`（Windows）、`openpaper_v<版本>.apk`（Android）。一键构建用 `pnpm dist:build`（`scripts/build-installers.mjs`）：依次跑 `build:dmg` → `build:win` → `build:android`，最后调用 `collect-installers.mjs` 收进 `dist/` 并打印大小与 sha256。**版本号唯一来源是根 `package.json` 的 `version`**（`x.y.z`），脚本构建前把它同步到 `apps/web|desktop|mobile/package.json`、`apps/desktop/src-tauri/tauri.conf.json`、Android `build.gradle` 的 `versionName` 与 iOS 的 `MARKETING_VERSION`（不一致才写），并自动补齐本机的交叉编译环境（LLVM 进 PATH、镜像 `CARGO_HOME`（`~/.cache/openpaper-cargo-home` 优先，其次 `/tmp/cargo-home-rsproxy`）、`XWIN_CACHE_DIR`、JDK 21 的 `JAVA_HOME`）；缺工具或缺签名密钥时在构建前直接报错退出。`dist:collect` 只做收集（从 Tauri 的 bundle 目录与 `apps/mobile/android/app/build/outputs/apk/release` 取产物、改名并打印 sha256），也可单独跑。
- Android release APK 用 `app/build.gradle` 的 `signingConfigs.release` 签名：密钥 `apps/mobile/android/openpaper-release.jks`、口令 `apps/mobile/android/keystore.properties`，两者都在 `.gitignore` 内不入库；换机器前先备份这两份，后续升级必须用同一把密钥；`versionName` 与项目版本号一致（1.0.0）。
- Windows 安装程序在 macOS 上交叉编译：`brew install nsis`（`makensis`）、LLVM 的 `llvm-rc` / `clang-cl` / `lld-link` 进 PATH（本机为 `/opt/homebrew/opt/llvm@16/bin`）、`rustup target add x86_64-pc-windows-msvc`、`cargo install --locked cargo-xwin`；首次编译把 MSVC CRT 与 Windows SDK 下到 `XWIN_CACHE_DIR`（约 1.9 GB）。crates.io 直连不通，`CARGO_HOME` 指向带 rsproxy 镜像的目录（`~/.cache/openpaper-cargo-home`）；`pnpm dist:build` 会自动处理这些环境，单独跑 `build:win` 时需自己给 `PATH` / `CARGO_HOME` / `XWIN_CACHE_DIR`。
- macOS 安装程序分 arm64（Apple Silicon）与 x64（Intel）两个架构：`pnpm -F @opp/desktop build:dmg` = `build:dmg:arm64` + `build:dmg:x64`（`tauri build --target aarch64-apple-darwin|--target x86_64-apple-darwin --bundles dmg`）；两个 Rust target 都要装（`rustup target add aarch64-apple-darwin x86_64-apple-darwin`，直连不通时前面加 `RUSTUP_DIST_SERVER=https://rsproxy.cn`）；产物在 `apps/desktop/src-tauri/target/<triple>/release/bundle/dmg/`（`OpenPaper_<版本>_aarch64.dmg` / `OpenPaper_<版本>_x64.dmg`），由 `collect-installers.mjs` 改名成 `dist/openpaper_v<版本>_arm64.dmg` / `_x64.dmg`；两次构建各自重跑一次 web 构建，两包内嵌的前端 JS/CSS 一致，只有 `sw.js` 的 BUILD 号各自不同。
- iOS 打包：`pnpm -F @opp/mobile build:ios`（`cap sync ios` → `xcodebuild archive` → `xcodebuild -exportArchive`，脚本 `apps/mobile/scripts/build-ios.mjs`）需 Xcode 26 及以上（iOS 26 SDK）、Xcode 已登录 Apple 账号并在 App 目标选 Team 或 `DEVELOPMENT_TEAM=<10 位 Team ID>`；`EXPORT_METHOD` 取 `app-store-connect`（默认，TestFlight / App Store）、`release-testing`（Ad Hoc，设备 UDID 先登记）、`debugging`（开发）；产物 `apps/mobile/build/ios/export/*.ipa`。没有 Apple 账号签不了名、出不了包，未进 `dist/`；`MARKETING_VERSION` 1.0.0，`CURRENT_PROJECT_VERSION` 每次上传必须递增。
- 包结构见 [02-architecture.md](02-architecture.md) §2。CI 构建三套：Linux（web / web-server）、macOS（iOS / macOS）、Windows（Windows 桌面）。

---

## 2. 本地存储与四端本机引擎

四端（iOS、Android、macOS、Windows）不连网页后台：壳里 SPA 的 `/api/v1/*` 请求全部交给 `@opp/local` 本机引擎（`apps/web/src/lib/api.ts` 检测到 Tauri（`__TAURI_INTERNALS__`）或 Capacitor（`Capacitor.isNativePlatform()`）即切换；浏览器里没有壳时仍走 HTTP 后台）。

- **存储**：`IdbStore`（IndexedDB 库 `openpaper-local`，仓储 `kv`）按账号保存一份状态文档 `acct:<account_id>`（下面的表是它的字段结构），另有本机档案 `profile:<id>` / `profileByUsername:<username_norm>` 与当前会话 `session`。同一套文档里只存事实与缓存，不写回派生排序。SQLite 原生实现（`openpaper.db`）列为后续性能优化，接口与语义不变。
- **本机引擎接口**与网页后台 `/api/v1/*` 同形：`auth/register|login|logout|session`（本地档案）、`me`、`settings`、`blocks`、`git/connections|probe|head|file|commit`（`GitHubProvider` 直连）、`subscriptions`（增删改 + 刷新 + 导入清单）、`snapshot`。
- **抓取**：`localIngest` 与网页后台 `ingestRepo` 同一套规则（校验、TOFU、锚定、别名所需数据）。
- **本机档案口令**：口令 → Argon2id（m=64 MiB、t=3、p=1）→ 解密 `sealed` 中的随机字节，能解密即口令正确；用户名只作档案名（05 §6.6），规则与网页端同一套 `parseUsername`。
- 私钥**不**在这个库里：四端私钥在系统安全存储（见 §3），网页端在 IndexedDB 口令加密密文（05 §6.4）。

下表是 `acct:<account_id>` 文档里各集合的字段（SQLite 版实现直接照此建表）：

```sql
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);           -- schema_version / device_id / last_sync_at
CREATE TABLE profiles (id TEXT PRIMARY KEY, provider TEXT, uid TEXT, display_name TEXT, avatar_url TEXT, created_at TEXT);
CREATE TABLE identities (publisher_id TEXT PRIMARY KEY, display_name TEXT, kind TEXT, repo_url TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE local_keys (
  key_id TEXT PRIMARY KEY, publisher_id TEXT NOT NULL, alg TEXT NOT NULL DEFAULT 'Ed25519',
  public_key TEXT NOT NULL, secret_ref TEXT NOT NULL, source TEXT,           -- source: ios|android|macos|windows|web
  created_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE repo_connections (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, host TEXT, username TEXT,
  token_ref TEXT NOT NULL, scopes TEXT, created_at TEXT NOT NULL
);
CREATE TABLE own_repos (
  repo_url TEXT PRIMARY KEY, provider TEXT, branch TEXT, publisher_id TEXT,
  last_commit_sha TEXT, last_commit_at TEXT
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
  repo_url TEXT NOT NULL, entry_id TEXT NOT NULL, publisher_id TEXT, paper_id TEXT NOT NULL,
  issued_at TEXT, d TEXT, g TEXT, f TEXT, anchor TEXT NOT NULL, flags_json TEXT, status TEXT,
  json TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repo_url, entry_id)
);
CREATE TABLE claims (publisher_id TEXT, record_id TEXT, kind TEXT, paper_id TEXT, json TEXT,
                     sign_state TEXT, repo_url TEXT, created_at TEXT, PRIMARY KEY (publisher_id, record_id));
CREATE TABLE reviews (publisher_id TEXT, review_id TEXT, paper_id TEXT, rating INTEGER, comment TEXT,
                      created_at TEXT, supersedes TEXT, withdraws TEXT, repo_url TEXT, sign_state TEXT,
                      raw_json TEXT, PRIMARY KEY (publisher_id, review_id));
CREATE TABLE my_ratings (paper_id TEXT PRIMARY KEY, review_id TEXT, rating INTEGER, comment TEXT,
                         created_at TEXT, state TEXT);   -- pending | committed
CREATE TABLE blocks (id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE time_events (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT, kind TEXT, detail_json TEXT, at TEXT NOT NULL);
CREATE TABLE snapshots (repo_url TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, captured_at TEXT NOT NULL,
                        PRIMARY KEY (repo_url, path));
CREATE TABLE fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_url TEXT, started_at TEXT, finished_at TEXT,
                        ok INTEGER, commit_sha TEXT, error_code TEXT);
CREATE TABLE invalid_files (repo_url TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT, content TEXT,
                            error_code TEXT, captured_at TEXT, PRIMARY KEY (repo_url, path));
CREATE TABLE outbox (op_id TEXT PRIMARY KEY, kind TEXT, payload_json TEXT, created_at TEXT,
                     state TEXT NOT NULL DEFAULT 'pending', retries INTEGER NOT NULL DEFAULT 0, error TEXT);
```

- 迁移：`PRAGMA user_version` 递增；每版一个迁移函数，升级前自动 `VACUUM INTO` 备份。
- SQLite 连接使用 WAL；写操作串行化（单写者事务）。
- 只存事实与缓存，不把派生排序写回库（每次由 `opp-core` 现算）。
- 四端的数据在应用数据目录（iOS App 沙盒 / Android 内部存储 / macOS `~/Library/Application Support/com.cyprite.openpaper/` / Windows `%APPDATA%\com.cyprite.openpaper\`）；SQLite 文件权限随系统沙盒。

---

## 3. 密钥与令牌的存放

| 端 | 私钥 | Git 令牌 | 说明 |
| --- | --- | --- | --- |
| iOS | Keychain `kSecClassGenericPassword`，`kSecAttrAccessibleWhenUnlockedThisDeviceOnly` | 同 Keychain | 不使用 iCloud 同步 |
| Android | Keystore（API 33+ Curves 25519 / TEE）；低版本用加密文件 + 应用口令 | Keystore 或加密文件 | 不依赖已弃用的 `security-crypto` |
| macOS | Keychain（登录钥匙串） | 同 | Tauri Rust `keyring` crate |
| Windows | DPAPI（用户范围）或凭据管理器 | 同 | 非硬件隔离 |
| Web | IndexedDB：口令 → Argon2id → XChaCha20-Poly1305 密文 | 后台加密列（AES-256-GCM） | 私钥不进后台 |

- 访问密钥统一经 `NativeBridge`：`secret.put(key, bytes)` / `secret.get(key)` / `secret.delete(key)`；Web 走 IndexedDB 加密实现。
- 任何端都不把私钥 / 令牌写进日志、SQLite、仓库或崩溃报告。

---

## 4. Capacitor 壳（iOS / Android）

| 项 | 配置 |
| --- | --- |
| App ID | `com.cyprite.openpaper`；App Name `OpenPaper` |
| Web 目录 | `apps/web/dist` |
| HTTP | 启用 `CapacitorHttp` 把 `fetch` 补丁为原生 HTTP（绕 CORS）；域名白名单：GitHub / GitLab / Gitea 各自 API 域名、自填的仓库域名、Google / Apple / 微信中继域名 |
| 文件系统 | `@capacitor/filesystem`，包一层 isomorphic-git 需要的最小 `fs` 适配器（readFile / writeFile / mkdir / readdir / stat / unlink） |
| 本地引擎 | `@opp/local` 的 `IdbStore`（IndexedDB `openpaper-local`，与 §2 集合一一对应）；`@capacitor-community/sqlite` 为后续 SQLite 优化 |
| 安全存储 | iOS：自写/社区 Keychain 插件并**显式指定** `WhenUnlockedThisDeviceOnly`（社区插件默认 `AfterFirstUnlock`，必须覆盖）；Android：Keystore 原生桥（只用 TEE 内生成的或导入的 AES / Ed25519 句柄） |
| 微信登录 | iOS / Android 各自接 WeChat OpenSDK 插件，回调 code 交给中继（05 §4） |
| Google 登录 | iOS：GoogleSignIn-iOS；Android：Credential Manager（`play-services-auth` 22.0.0 已移除 Google 登录，不能再用该库） |
| Apple 登录 | iOS：`AuthenticationServices`（Sign in with Apple） |
| 深链 | iOS Universal Links（`/.well-known/apple-app-site-association`）+ `openpaper://`；Android App Links（`assetlinks.json`）+ `openpaper://` |
| 后台任务 | iOS：`BGAppRefreshTask`（短刷新，系统调度不保证）+ `BGProcessingTask`（大批量，插电时）；Android：`WorkManager` 周期任务（最小间隔 15 分钟，**实际排 6 小时**）+ 网络约束；回到前台总是检查一次 |
| 分享 | 系统分享单（导出 `.oppkey`） |

- 后台任务只做拉取 + 校验 + 写库，不弹 UI；**不依赖私钥**（拉取不需要签名）。
- iOS 必须同时提供第三方登录与 Sign in with Apple（App Store 审核指南 4.8 的等价登录要求，05 §5）。
- Android 签名：`applicationId` 与包名一致；上传密钥（keystore）由发布者保管；启用 Play App Signing。

---

## 5. Tauri 2 壳（macOS / Windows）

| 项 | 配置 |
| --- | --- |
| 壳 | Tauri 2.x，Rust 进程 + 系统 WebView（macOS WKWebView / Windows WebView2） |
| Git | Rust 侧 `git2`（libgit2）为默认；必要时用系统 `git` 子进程（参数数组，不经 shell）；二者实现同一个 `GitProvider` |
| 本地引擎 | `@opp/local` 的 `IdbStore`（IndexedDB `openpaper-local`，与 §2 集合一一对应）；Rust 侧 `rusqlite` 为后续 SQLite 优化 |
| 密钥 | Rust `keyring` crate：macOS 走 Keychain、Windows 走凭据管理器（DPAPI 备选） |
| HTTP | Rust `reqwest` 走 `tauri::command`（绕 CORS），域名白名单由 capability 配置；也可直接用 `fetch` 到被允许的域名 |
| 窗口 | 默认 1280×840、最小 960×640；macOS 隐藏标题栏时保留交通灯；Windows 自定义标题栏拖动区 |
| 深链 | `tauri-plugin-deep-link`（macOS 属 partial：不能运行期注册，只能构建期声明；Windows 写注册表） |
| 自动更新 | `tauri-plugin-updater`，签名公钥内嵌，更新包签名校验；只做桌面端 |
| 剪贴板 | 复制链接 / 标题 |
| 权限 | capabilities：仅放行所需命令与 HTTP 域名 |
| 原生命令 | `app_info`（应用名 / 版本 / identifier）、`secret_put` / `secret_get` / `secret_delete`（系统钥匙串，服务名 `com.cyprite.openpaper`） |

**签名与分发**：

- macOS：`bundle.macOS.signingIdentity` 为 `"-"`（ad-hoc 签名，`codesign --verify --deep --strict` 通过、资源封存完整），DMG 分 arm64 与 x64 两个架构（各含对应架构的 .app，即 `dist/openpaper_v<版本>_arm64.dmg` 与 `_x64.dmg`）；取得 Developer ID 证书后换成证书身份 → hardened runtime（`com.apple.security.network.client` 等 entitlements）→ `notarytool` 公证。
- Windows：NSIS 安装程序（`bundle.windows.nsis`：安装程序图标 `icons/icon.ico`、界面语言 SimpChinese + English），在 macOS 上用 cargo-xwin 交叉编译（`build:win`）；未做 Authenticode 签名 —— Tauri 只在 Windows 主机上调用 signtool，跨编译时跳过。
- 更新通道：稳定版一个通道；更新说明只写版本号与通用说明（不引用前版文档）。

---

## 6. 网页 SPA / PWA

- Vite 构建，产物 `apps/web/dist`；由 `web-server` 托管（`/` 与 `/assets/*`）。
- 路由：`/` 论文流、`/paper/:paperId`（深链 `/p/:paperId` 同页）、`/author/:key`、`/subscriptions`、`/me`、`/me/repo`、`/me/ratings`、`/me/keys`、`/me/blocks`、`/settings`。未登录访问任何页 → 登录页（Web 微信 / Google / 邮箱）。
- 登录后：`/api/v1/snapshot` 全量；之后 `/api/v1/sync` 增量 + `/api/v1/events` SSE。
- 离线：Service Worker 与 IndexedDB（07）。
- 浏览器支持：最近两年的 Chrome / Edge / Safari / Firefox；不支持 IE。
- CSP 允许：`script-src 'self' https://accounts.google.com`（GIS）；`frame-src https://accounts.google.com`；`connect-src 'self'`；微信扫码是整页跳转，不走 connect。
- 不用第三方分析、广告、追踪脚本（除登录必需的 Google GIS）。

---

## 7. 平台差异速查

| 能力 | iOS | Android | macOS | Windows | Web |
| --- | --- | --- | --- | --- | --- |
| 毛玻璃 | 支持（WKWebView） | 支持（Android WebView Chromium） | 支持 | 支持（WebView2） | 支持则用，不支持 `@supports` 落回实底 |
| 后台定时抓取 | BGTask（不保证） | WorkManager（6 h 排程） | 常驻定时器 | 常驻定时器 | 服务端调度 |
| 密钥存放 | Keychain | Keystore | Keychain | DPAPI | IndexedDB（口令加密） |
| Git 通道 | `@opp/local` → GitHubProvider（CapacitorHttp） | 同左 | `@opp/local` → GitHubProvider（WebView fetch） | 同左 | 后台代理 |
| 深链 | Universal Links | App Links | partial | 注册表 | URL |
| 登录 | 微信、Google、Apple、本机档案 | 微信、Google、本机档案 | 微信（WebView 扫码）、Google、Apple、本机档案 | 微信（WebView 扫码）、Google、本机档案 | 微信、Google、后台账号（用户名 + 密码） |

---

## 8. 构建与发布清单

| 项 | 要求 |
| --- | --- |
| 版本 | 应用 1.0.0；各端 build 号用 CI 递增（或 `YYYYMMDD.N`） |
| 包名 / Bundle ID | 全部 `com.cyprite.openpaper` |
| iOS | 工程已备好（版本 1.0.0、`pnpm -F @opp/mobile build:ios`）；尚无 Apple 账号签名，未出包、未进 `dist/`；出包需 Apple Developer Program（99 美元/年）→ TestFlight / Ad Hoc / App Store；`ITSAppUsesNonExemptEncryption` 未写（`.oppkey` 用 @noble 的 XChaCha20-Poly1305 + Argon2id，属「行业标准算法、非 OS 提供」一行，豁免判定由账号持有人做） |
| Android | `dist/openpaper_v<版本>.apk`（release，v2 签名，密钥 `openpaper-release.jks`，未上架）；对外发布前换上传密钥 + Play App Signing |
| macOS | `dist/openpaper_v<版本>_arm64.dmg`（Apple Silicon）与 `dist/openpaper_v<版本>_x64.dmg`（Intel），ad-hoc 签名；对外分发前换 Developer ID 签名 + 公证；App Store 外分发优先（与网页端同源内容） |
| Windows | `dist/openpaper_v<版本>.exe`（NSIS，macOS 上交叉编译，未签名）；对外分发前加签名证书 |
| Web | 静态资源带哈希；TLS 由反向代理；`/api` 禁缓存 |
| 检查 | 包内不含任何真实密钥 / 令牌；`grep` 无 `OP_` 生产值；发布前跑 11 的验收清单 |

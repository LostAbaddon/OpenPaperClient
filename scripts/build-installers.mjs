#!/usr/bin/env node
// 一键构建三端安装程序（macOS dmg / Windows exe / Android apk）并收进项目根 dist/。
// 用法：pnpm dist:build（或 node scripts/build-installers.mjs）
//
// 版本号唯一来源：项目根 package.json 的 version（x.y.z）。构建前自动同步进各端配置，
// 让「包文件名 / 应用里显示的版本 / 包内版本」三者一致：
//   apps/web/package.json（设置页 __APP_VERSION__ 的来源）、apps/desktop/package.json、apps/mobile/package.json、
//   apps/desktop/src-tauri/tauri.conf.json、apps/mobile/android/app/build.gradle 的 versionName、
//   apps/mobile/ios/App/App.xcodeproj/project.pbxproj 的 MARKETING_VERSION（iOS 暂不构建，版本一并同步）。
// 产出：dist/openpaper_v<版本>_arm64.dmg、openpaper_v<版本>_x64.dmg、openpaper_v<版本>.exe、openpaper_v<版本>.apk
// （收集与 sha256 由 apps/desktop/scripts/collect-installers.mjs 完成）。
// macOS 两个架构都要：分别 --target aarch64-apple-darwin 与 x86_64-apple-darwin 各打一个 dmg。
//
// 前置（macOS 主机）：
//   macOS 端：Xcode 命令行工具、Rust 工具链、@tauri-apps/cli；
//   Windows 端（交叉编译）：makensis、LLVM 的 llvm-rc / clang-cl / lld-link / llvm-lib、
//     rustup target x86_64-pc-windows-msvc、cargo-xwin、XWIN_CACHE_DIR 下的 MSVC CRT 与 Windows SDK；
//   Android 端：JDK 21、Android SDK（local.properties 的 sdk.dir 或 ANDROID_HOME）、release 签名密钥（keystore.properties）。
// 脚本会自动补齐本机的交叉编译环境：LLVM 目录、~/.cargo/bin、JDK 21 的 JAVA_HOME 进 PATH；
// CARGO_HOME 换成带 rsproxy 镜像的目录（crates.io 直连不通）；XWIN_CACHE_DIR 指向 ~/.cache/xwin。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = process.env.HOME ?? '';

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

// ── 版本号：唯一来源是根 package.json ────────────────────────────────────────
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
  fail(`根 package.json 的 version 须是 x.y.z，当前是 ${JSON.stringify(version)}`);
}

// 只在当前值与 version 不一致时改这一处；没差异不写文件。
function syncVersion(rel, pattern, replacement, label) {
  const file = join(root, rel);
  if (!existsSync(file)) return;
  const before = readFileSync(file, 'utf8');
  const after = before.replace(pattern, replacement);
  if (after === before) return;
  writeFileSync(file, after);
  console.log(`  同步版本 ${version} → ${label}`);
}

console.log(`版本 ${version}（取自 package.json）`);
syncVersion('apps/web/package.json', /"version"\s*:\s*"[^"]*"/, `"version": "${version}"`, 'apps/web/package.json');
syncVersion('apps/desktop/package.json', /"version"\s*:\s*"[^"]*"/, `"version": "${version}"`, 'apps/desktop/package.json');
syncVersion('apps/mobile/package.json', /"version"\s*:\s*"[^"]*"/, `"version": "${version}"`, 'apps/mobile/package.json');
syncVersion('apps/desktop/src-tauri/tauri.conf.json', /"version"\s*:\s*"[^"]*"/, `"version": "${version}"`, 'apps/desktop/src-tauri/tauri.conf.json');
syncVersion('apps/mobile/android/app/build.gradle', /versionName\s+"[^"]*"/, `versionName "${version}"`, 'apps/mobile/android/app/build.gradle（versionName）');
syncVersion('apps/mobile/ios/App/App.xcodeproj/project.pbxproj', /MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`, 'project.pbxproj（MARKETING_VERSION）');

// ── 构建环境：补齐交叉编译要用的工具与路径 ──────────────────────────────────
const env = { ...process.env };
const pathParts = [];

function find(name) {
  for (const dir of (env.PATH ?? '').split(':')) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  return null;
}

function javaMajor(javaHome) {
  const r = spawnSync(join(javaHome, 'bin', 'java'), ['-version'], { encoding: 'utf8' });
  const m = /version "(\d+)/.exec(`${r.stderr ?? ''}${r.stdout ?? ''}`);
  return m ? Number(m[1]) : null;
}

// JDK 21：Android 的 Gradle 构建要它（本机默认 java 是 24，不能用）。
let javaHome = env.JAVA_HOME && existsSync(join(env.JAVA_HOME, 'bin', 'java')) ? env.JAVA_HOME : null;
if (!javaHome || javaMajor(javaHome) !== 21) {
  const candidates = [];
  const sdkman = join(home, '.sdkman', 'candidates', 'java');
  if (existsSync(sdkman)) {
    for (const name of readdirSync(sdkman)) {
      if (!name.startsWith('21')) continue;
      candidates.push(join(sdkman, name, 'Contents', 'Home'), join(sdkman, name));
    }
  }
  const fromJavaHome = spawnSync('/usr/libexec/java_home', ['-v', '21'], { encoding: 'utf8' });
  if (fromJavaHome.status === 0 && fromJavaHome.stdout.trim()) candidates.push(fromJavaHome.stdout.trim());
  javaHome = candidates.find((d) => existsSync(join(d, 'bin', 'java')) && javaMajor(d) === 21) ?? null;
}
if (!javaHome) fail('找不到 JDK 21（Android release 构建需要 JDK 21）：装 JDK 21 或把 JAVA_HOME 指向它后重跑');
env.JAVA_HOME = javaHome;
pathParts.push(join(javaHome, 'bin'));

// LLVM：Windows 交叉编译要 llvm-rc / clang-cl / lld-link / llvm-lib。
const llvmDir = ['/opt/homebrew/opt/llvm@16/bin', '/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm@16/bin', '/usr/local/opt/llvm/bin'].find((d) => existsSync(join(d, 'llvm-rc')));
if (llvmDir) pathParts.push(llvmDir);

// cargo / cargo-xwin 装在 ~/.cargo/bin。
if (!(env.PATH ?? '').split(':').includes(join(home, '.cargo', 'bin'))) pathParts.push(join(home, '.cargo', 'bin'));

// CARGO_HOME：crates.io 直连不通，换成带 rsproxy 镜像的目录（已存在就用，没有就建一个）。
if (!env.CARGO_HOME) {
  const cached = join(home, '.cache', 'openpaper-cargo-home');
  const mirror = [cached, '/tmp/cargo-home-rsproxy'].find((d) => existsSync(join(d, 'config.toml')));
  if (mirror) env.CARGO_HOME = mirror;
  else {
    mkdirSync(cached, { recursive: true });
    writeFileSync(
      join(cached, 'config.toml'),
      '[source.crates-io]\nreplace-with = "rsproxy-sparse"\n\n[source.rsproxy-sparse]\nregistry = "sparse+https://rsproxy.cn/index/"\n',
    );
    env.CARGO_HOME = cached;
    console.log(`  CARGO_HOME → ${cached}（新建，crates 源用 rsproxy 镜像）`);
  }
}

// XWIN_CACHE_DIR：cargo-xwin 下载的 MSVC CRT 与 Windows SDK。
if (!env.XWIN_CACHE_DIR && existsSync(join(home, '.cache', 'xwin'))) env.XWIN_CACHE_DIR = join(home, '.cache', 'xwin');

pathParts.push(env.PATH ?? '');
env.PATH = pathParts.filter(Boolean).join(':');

// ── 前置检查：缺什么一次说清，不等到构建到一半才失败 ────────────────────────
const required = [
  ['pnpm', 'pnpm（Node 包管理器）'],
  ['cargo', 'cargo（Rust 工具链）'],
  ['rustup', 'rustup（Rust 工具链）'],
  ['makensis', 'makensis：brew install nsis'],
  ['cargo-xwin', 'cargo-xwin：cargo install --locked cargo-xwin'],
  ['llvm-rc', 'llvm-rc：brew install llvm（llvm@16 亦可）'],
  ['clang-cl', 'clang-cl：brew install llvm'],
  ['lld-link', 'lld-link：brew install llvm'],
  ['llvm-lib', 'llvm-lib：brew install llvm'],
];
for (const [name, hint] of required) if (!find(name)) fail(`缺 ${hint}`);

const installedTargets = spawnSync(find('rustup'), ['target', 'list', '--installed'], { encoding: 'utf8' });
for (const [triple, who] of [
  ['aarch64-apple-darwin', 'macOS arm64（Apple Silicon）'],
  ['x86_64-apple-darwin', 'macOS x64（Intel）'],
  ['x86_64-pc-windows-msvc', 'Windows x64'],
]) {
  if (installedTargets.status !== 0 || !String(installedTargets.stdout).includes(triple)) {
    fail(`缺 Rust target ${triple}（${who}）：rustup target add ${triple}（直连不通时前面加 RUSTUP_DIST_SERVER=https://rsproxy.cn）`);
  }
}

const localProps = join(root, 'apps/mobile/android/local.properties');
const localPropsText = existsSync(localProps) ? readFileSync(localProps, 'utf8') : '';
const sdkDir = (/^sdk\.dir=(.+)$/m.exec(localPropsText)?.[1] ?? env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT ?? '').trim();
if (!sdkDir || !existsSync(sdkDir)) fail('找不到 Android SDK：在 apps/mobile/android/local.properties 写 sdk.dir=<Android SDK 路径> 或设 ANDROID_HOME 后重跑');
if (!env.ANDROID_HOME) env.ANDROID_HOME = sdkDir;

const androidDir = join(root, 'apps/mobile/android');
const keystoreProps = join(androidDir, 'keystore.properties');
if (!existsSync(keystoreProps)) fail('缺 apps/mobile/android/keystore.properties：Android release APK 必须带签名（密钥约定见 docs/10-client-shells.md）');
const props = Object.fromEntries(
  readFileSync(keystoreProps, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]),
);
if (!props.storeFile || !existsSync(join(androidDir, props.storeFile))) fail(`keystore.properties 的 storeFile 指向的密钥不存在：${props.storeFile}`);

// ── 构建：macOS → Windows → Android（Android 最后做，cap copy 拿到最终的前端 dist） ──
function run(label, name, args) {
  const exe = name === 'node' ? process.execPath : find(name);
  if (!exe) fail(`缺命令 ${name}`);
  console.log(`\n▶ ${label}\n  $ ${name} ${args.join(' ')}`);
  const t0 = Date.now();
  const r = spawnSync(exe, args, { cwd: root, env, stdio: 'inherit' });
  if (r.error) fail(`${label} 失败：${r.error.message}`);
  if (r.status !== 0) fail(`${label} 失败（退出码 ${r.status}）`);
  console.log(`✓ ${label} 完成（${Math.round((Date.now() - t0) / 1000)} 秒）`);
}

run('macOS 安装程序（arm64 + x64 各一个 dmg）', 'pnpm', ['-F', '@opp/desktop', 'build:dmg']);
run('Windows 安装程序（NSIS，cargo-xwin 交叉编译）', 'pnpm', ['-F', '@opp/desktop', 'build:win']);
run('Android release APK', 'pnpm', ['-F', '@opp/mobile', 'build:android']);
run('收集安装包到 dist/', 'node', ['apps/desktop/scripts/collect-installers.mjs']);

console.log(`\n完成：三端安装程序已生成到 dist/（版本 ${version}）`);

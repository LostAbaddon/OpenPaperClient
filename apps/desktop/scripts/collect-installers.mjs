#!/usr/bin/env node
// 把打好的安装包收集到项目根的 dist/，统一命名：
//   openpaper_v<版本>_arm64.dmg（apple silicon）、openpaper_v<版本>_x64.dmg（intel）、openpaper_v<版本>.exe、openpaper_v<版本>.apk。
// 版本号取自项目根 package.json（唯一来源）；目录里有多份候选时优先文件名带当前版本号的，其次取最新修改的。
// 用法：node apps/desktop/scripts/collect-installers.mjs（pnpm -F @opp/desktop dist:collect）
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');
const desktop = join(root, 'apps', 'desktop');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });

function pick(dir, ext) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith(ext));
  if (files.length === 0) return null;
  const tagged = files.filter((f) => f.includes(`_${version}_`) || f.includes(`_${version}.`) || f.includes(`-${version}.`));
  const pool = tagged.length > 0 ? tagged : files;
  return pool.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs)[0];
}

const targets = [
  { dir: join(desktop, 'src-tauri', 'target', 'aarch64-apple-darwin', 'release', 'bundle', 'dmg'), ext: '.dmg', out: `openpaper_v${version}_arm64.dmg` },
  { dir: join(desktop, 'src-tauri', 'target', 'x86_64-apple-darwin', 'release', 'bundle', 'dmg'), ext: '.dmg', out: `openpaper_v${version}_x64.dmg` },
  { dir: join(desktop, 'src-tauri', 'target', 'x86_64-pc-windows-msvc', 'release', 'bundle', 'nsis'), ext: '.exe', out: `openpaper_v${version}.exe` },
  { dir: join(root, 'apps', 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'release'), ext: '.apk', out: `openpaper_v${version}.apk` },
];

let missing = 0;
for (const t of targets) {
  const found = pick(t.dir, t.ext);
  if (!found) {
    console.error(`未找到 ${t.out} 的构建产物：${t.dir}`);
    missing += 1;
    continue;
  }
  const dst = join(dist, t.out);
  copyFileSync(join(t.dir, found), dst);
  const buf = readFileSync(dst);
  const sha = createHash('sha256').update(buf).digest('hex');
  console.log(`${t.out}  ${statSync(dst).size} 字节  sha256 ${sha}  ← ${found}`);
}
process.exit(missing ? 1 : 0);

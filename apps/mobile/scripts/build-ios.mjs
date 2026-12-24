#!/usr/bin/env node
// iOS 归档与导出（pnpm -F @opp/mobile build:ios 在 cap sync ios 之后调用）。
// 前置：macOS + Xcode 26 及以上（iOS 26 SDK）；Xcode 已登录 Apple 开发者账号并在 App 目标选好 Team，
// 或设 DEVELOPMENT_TEAM=<10 位 Team ID>。账号需 Apple Developer Program 会员（99 美元/年）才能导出可分发的包。
// EXPORT_METHOD：app-store-connect（默认，TestFlight / App Store）| release-testing（Ad Hoc）| debugging（开发）| enterprise
// 产物：apps/mobile/build/ios/App.xcarchive 与 apps/mobile/build/ios/export/App.ipa
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const project = join(root, 'ios/App/App.xcodeproj');
const out = join(root, 'build/ios');
const archivePath = join(out, 'App.xcarchive');
const exportPath = join(out, 'export');
const team = process.env.DEVELOPMENT_TEAM ?? '';
const method = process.env.EXPORT_METHOD ?? 'app-store-connect';
const methods = ['app-store-connect', 'release-testing', 'debugging', 'enterprise'];

if (!methods.includes(method)) {
  console.error(`EXPORT_METHOD 只能是 ${methods.join(' / ')}，当前是 ${method}`);
  process.exit(1);
}
if (!team) {
  console.error('缺 DEVELOPMENT_TEAM：在 Xcode 打开 ios/App/App.xcodeproj，登录 Apple 账号并在 App 目标选 Team，或设 DEVELOPMENT_TEAM=<10 位 Team ID>');
  process.exit(1);
}

function run(cmd, args) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run('xcodebuild', [
  'archive',
  '-project', project,
  '-scheme', 'App',
  '-configuration', 'Release',
  '-destination', 'generic/platform=iOS',
  '-archivePath', archivePath,
  `DEVELOPMENT_TEAM=${team}`,
  '-allowProvisioningUpdates',
]);

mkdirSync(exportPath, { recursive: true });
const plist = join(out, 'ExportOptions.plist');
writeFileSync(plist, [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  '<dict>',
  '  <key>method</key>',
  `  <string>${method}</string>`,
  '  <key>teamID</key>',
  `  <string>${team}</string>`,
  '  <key>signingStyle</key>',
  '  <string>automatic</string>',
  '</dict>',
  '</plist>',
  '',
].join('\n'));

run('xcodebuild', [
  '-exportArchive',
  '-archivePath', archivePath,
  '-exportOptionsPlist', plist,
  '-exportPath', exportPath,
  '-allowProvisioningUpdates',
]);

console.log(`已导出：${exportPath}（method=${method}）`);

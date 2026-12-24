import { existsSync, readdirSync } from 'node:fs';
import { loadConfig, loadConfigFile, resolveConfigPath, type ServerConfig } from './config';
import { buildApp } from './app';
import { ingestRepo } from './ingest';

function fail(e: unknown): never {
  console.error(`配置错误：${(e as Error).message}`);
  process.exit(1);
}

let configPath: string | null;
let cfg: ServerConfig;
try {
  configPath = resolveConfigPath();
  cfg = loadConfig();
} catch (e) {
  fail(e);
}
// 没配固定密钥时用的是进程内随机密钥：重启即换钥匙，之前保存的 GitHub 令牌全部解不开
if (!process.env.OP_TOKEN_ENC_KEY && !(configPath ? loadConfigFile(configPath).tokenEncKey : undefined)) {
  console.warn('警告：未配置 tokenEncKey（config.json 的 tokenEncKey 或环境变量 OP_TOKEN_ENC_KEY），本次使用随机密钥，重启后已保存的 GitHub 令牌需要重新填写。');
}
const { app, ctx } = buildApp(cfg);
const pool = ctx.pool;

app
  .listen({ port: cfg.port, host: '127.0.0.1' })
  .then(() => {
    // 进程内调度器：每 60 s 扫一遍各账号订阅，超过抓取间隔（默认 6 小时）的入队刷新
    const intervalMs = cfg.fetchIntervalHours * 3600_000;
    const timer = setInterval(async () => {
      try {
        const dir = `${cfg.dataDir}/accounts`;
        if (!existsSync(dir)) return;
        for (const f of readdirSync(dir)) {
          if (!f.endsWith('.sqlite')) continue;
          const accountId = f.replace(/\.sqlite$/, '');
          const db = pool.get(accountId);
          const rows = db.prepare('SELECT * FROM subscriptions WHERE enabled = 1').all() as Record<string, unknown>[];
          const nowMs = cfg.now().getTime();
          for (const r of rows) {
            const last = r.last_fetch_at ? Date.parse(r.last_fetch_at as string) : 0;
            if (nowMs - last < intervalMs) continue;
            await ingestRepo({ cfg, db, repoUrl: r.repo_url as string, scope: r.scope as never });
          }
        }
      } catch {
        /* 调度失败不影响服务 */
      }
    }, 60_000);
    timer.unref?.();
    console.log(`OpenPaper Web 后台已启动：http://127.0.0.1:${cfg.port}（配置：${configPath ?? '环境变量与默认值'}）`);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

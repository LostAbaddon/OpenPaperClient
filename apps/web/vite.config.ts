import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const today = new Date();
const pad2 = (n: number) => String(n).padStart(2, '0');
/** 构建日期（系统本地时区的 YYYY/MM/DD），设置页页脚显示用。 */
const buildDate = `${today.getFullYear()}/${pad2(today.getMonth() + 1)}/${pad2(today.getDate())}`;

/**
 * 构建后把产物清单写进 dist/sw.js 的 __OP_MANIFEST__ 占位符（07 §2：缓存名带构建哈希）。
 * 开发模式不生成 SW。
 */
function swManifest(): Plugin {
  let outDir = 'dist';
  return {
    name: 'opp-sw-manifest',
    apply: 'build',
    configResolved(cfg) {
      outDir = cfg.build.outDir;
    },
    closeBundle() {
      const root = outDir;
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, e.name);
          if (e.isDirectory()) walk(full);
          else files.push('/' + relative(root, full).replaceAll('\\', '/'));
        }
      };
      walk(root);
      const swPath = join(root, 'sw.js');
      let sw: string;
      try {
        sw = readFileSync(swPath, 'utf8');
      } catch {
        return;
      }
      // MathJax（约 11 MB）不进预缓存：正文里有公式时才按需加载，由 sw.js 的缓存优先分支缓存起来
      const assets = files.filter((f) => f !== '/sw.js' && !f.startsWith('/vendor/mathjax/'));
      const buildId = Date.now().toString(36);
      sw = sw.replace('__OP_MANIFEST__', JSON.stringify(assets)).replace('__OP_BUILD__', buildId);
      writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  plugins: [react(), swManifest()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(buildDate),
    __OPP_PROTOCOL__: JSON.stringify('1.0.0'),
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8781', changeOrigin: false },
    },
  },
  test: {
    environment: 'node',
    // threads 池：不开 Node 子进程（默认 forks 池在沙箱里 kill 掉 worker 会被拒，留下孤儿进程）
    pool: 'threads',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});

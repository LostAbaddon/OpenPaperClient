import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { expandHome, loadConfig, resolveConfigPath } from '../src/config';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'opp-config-test-'));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('config.json 支持', () => {
  it('没有 config.json 时退回环境变量与默认值', () => {
    const dir = tmp();
    expect(resolveConfigPath({ env: {}, cwd: dir, argv: [] })).toBeNull();
    const cfg = loadConfig({ env: {}, cwd: dir, argv: [] });
    expect(cfg.port).toBe(8781);
    expect(cfg.dataDir).toBe('./data');
    expect(cfg.publicOrigin).toBe('http://localhost:8781');
    expect(cfg.fetchIntervalHours).toBe(6);
  });

  it('读取 cwd 下的 config.json，且环境变量优先', () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({ port: 9001, dataDir: '/tmp/x', webDist: '/w' }),
    );
    const cfg = loadConfig({ env: {}, cwd: dir, argv: [] });
    expect(cfg.port).toBe(9001);
    expect(cfg.dataDir).toBe('/tmp/x');
    expect(cfg.webDist).toBe('/w');

    expect(cfg.publicOrigin).toBe('http://localhost:9001');

    const over = loadConfig({ env: { OP_PORT: '9100', OP_DATA_DIR: '/tmp/env' }, cwd: dir, argv: [] });
    expect(over.port).toBe(9100);
    expect(over.dataDir).toBe('/tmp/env');
  });

  it('--config 与 OP_CONFIG 可指定其它路径，显式指定不存在时报错', () => {
    const dir = tmp();
    const custom = path.join(dir, 'my.json');
    writeFileSync(custom, JSON.stringify({ port: 9200 }));
    expect(loadConfig({ env: {}, cwd: dir, argv: ['--config', custom] }).port).toBe(9200);
    expect(loadConfig({ env: {}, cwd: dir, argv: [`--config=${custom}`] }).port).toBe(9200);
    expect(loadConfig({ env: { OP_CONFIG: custom }, cwd: dir, argv: [] }).port).toBe(9200);
    expect(() => resolveConfigPath({ env: {}, cwd: dir, argv: ['--config', path.join(dir, 'nope.json')] })).toThrow(/不存在/);
    expect(() => resolveConfigPath({ env: { OP_CONFIG: path.join(dir, 'nope.json') }, cwd: dir, argv: [] })).toThrow(/不存在/);
  });

  it('tokenEncKey 与 privateGitHosts 从文件读取', () => {
    const dir = tmp();
    const key = randomBytes(32).toString('base64');
    writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({ tokenEncKey: key, privateGitHosts: ['Internal.Local', 'git.corp'], allowHttpGit: true }),
    );
    const cfg = loadConfig({ env: {}, cwd: dir, argv: [] });
    expect(cfg.tokenEncKey.equals(Buffer.from(key, 'base64'))).toBe(true);
    expect(cfg.privateGitHosts).toEqual(['internal.local', 'git.corp']);
    expect(cfg.allowHttpGit).toBe(true);
  });

  it('未知键、类型错误、非法 JSON、tokenEncKey 长度不对都报错', () => {
    const dir = tmp();
    const write = (s: string): void => writeFileSync(path.join(dir, 'config.json'), s);
    write('{"prot": 1}');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/未知键 "prot"/);
    write('{"port": "8781"}');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/应为 number/);
    write('{"privateGitHosts": "a,b"}');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/应为 string\[\]/);
    write('{');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/不是合法 JSON/);
    write(JSON.stringify({ tokenEncKey: Buffer.from('short').toString('base64') }));
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/tokenEncKey/);
    write('null');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/顶层必须是 JSON 对象/);
    write('[1]');
    expect(() => loadConfig({ env: {}, cwd: dir, argv: [] })).toThrow(/顶层必须是 JSON 对象/);
  });

  it('null 视为未设置', () => {
    const dir = tmp();
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ smtpUrl: null, port: 9300 }));
    const cfg = loadConfig({ env: {}, cwd: dir, argv: [] });
    expect(cfg.port).toBe(9300);
    expect(cfg.smtpUrl).toBeUndefined();
  });

  it('config.example.json 自身合法且能被完整解析', () => {
    const dir = tmp();
    const example = path.resolve(__dirname, '../config.example.json');
    const cfg = loadConfig({ env: {}, cwd: dir, argv: ['--config', example] });
    expect(cfg.port).toBe(8781);
    expect(cfg.webDist).toBe('../web/dist');
    expect(cfg.port).toBe(8781);
  });

  it('dataDir / webDist 开头的 ~ 展开为主目录，相对与绝对路径原样保留', () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({ dataDir: '~/.cypritestudio/opp/data', webDist: '~/dist' }),
    );
    const cfg = loadConfig({ env: {}, cwd: dir, argv: [] });
    expect(cfg.dataDir).toBe(path.join(homedir(), '.cypritestudio/opp/data'));
    expect(cfg.webDist).toBe(path.join(homedir(), 'dist'));

    const viaEnv = loadConfig({ env: { OP_DATA_DIR: '~/env-data', OP_WEB_DIST: '~' }, cwd: dir, argv: [] });
    expect(viaEnv.dataDir).toBe(path.join(homedir(), 'env-data'));
    expect(viaEnv.webDist).toBe(homedir());

    expect(expandHome('./data')).toBe('./data');
    expect(expandHome('/abs/x')).toBe('/abs/x');
    expect(expandHome('~user/x')).toBe('~user/x');
  });
});

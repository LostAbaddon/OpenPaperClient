import { describe, expect, it } from 'vitest';
import { parseUsername } from '../src/index';

describe('parseUsername', () => {
  it('trim + NFKC，保留大小写作显示名，norm 为小写比较键', () => {
    expect(parseUsername('  Alice ')).toEqual({ username: 'Alice', norm: 'alice' });
    expect(parseUsername('ＡＬＩＣＥ')).toEqual({ username: 'ALICE', norm: 'alice' });
    expect(parseUsername('张三')).toEqual({ username: '张三', norm: '张三' });
    expect(parseUsername('alice_01.x-9')).toEqual({ username: 'alice_01.x-9', norm: 'alice_01.x-9' });
  });

  it('拒绝：过短 / 过长 / 空白 / 不合法字符 / 非字符串', () => {
    expect(parseUsername('a')).toBeNull();
    expect(parseUsername('x'.repeat(33))).toBeNull();
    expect(parseUsername('has space')).toBeNull();
    expect(parseUsername('a@b.com')).toBeNull();
    expect(parseUsername('-leading')).toBeNull();
    expect(parseUsername('.leading')).toBeNull();
    expect(parseUsername('a/b')).toBeNull();
    expect(parseUsername('')).toBeNull();
    expect(parseUsername(undefined)).toBeNull();
    expect(parseUsername(123)).toBeNull();
  });

  it('边界：2 个与 32 个字符都合法', () => {
    expect(parseUsername('ab')).not.toBeNull();
    expect(parseUsername('x'.repeat(32))).not.toBeNull();
    expect(parseUsername('x'.repeat(33))).toBeNull();
  });
});

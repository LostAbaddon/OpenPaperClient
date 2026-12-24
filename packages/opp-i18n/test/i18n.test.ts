import { describe, expect, it } from 'vitest';
import { missingKeys, translate, zh, en } from '../src/index';

describe('i18n', () => {
  it('中英文字典键完全一致，无缺失', () => {
    expect(missingKeys()).toEqual([]);
  });
  it('占位符替换', () => {
    expect(translate('zh-CN', 'sync.done', { n: 3 })).toBe('已同步 3 条');
    expect(translate('en', 'sync.done', { n: 3 })).toBe('Synced 3');
  });
  it('缺失键回退到中文，再回退到键名', () => {
    expect(translate('en', 'not.a.key')).toBe('not.a.key');
    expect(typeof zh['feed.title']).toBe('string');
    expect(typeof en['feed.title']).toBe('string');
  });
  it('整套文案没有「推荐」语义的键或值', () => {
    for (const [k, v] of [...Object.entries(zh), ...Object.entries(en)]) {
      expect(k.toLowerCase()).not.toContain('recommend');
      expect(v.toLowerCase()).not.toContain('recommend');
      expect(v).not.toContain('推荐');
    }
  });
});

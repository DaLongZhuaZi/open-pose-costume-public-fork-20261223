import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('深色模式：跟随系统/手动/持久化/首帧脚本', () => {
  const theme = readFileSync(new URL('../src/theme.ts', import.meta.url), 'utf8');
  assert.match(theme, /prefers-color-scheme: dark/);
  assert.match(theme, /opc-theme-mode/);
  assert.match(theme, /addEventListener\('change'/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /dataset\.theme/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /:root\[data-theme='dark'\]/);
  // 无浅色背景残留：background 不再写死近白 hex
  assert.doesNotMatch(css, /background:\s*#(?:fff|ffffff|f[0-9a-f]{5})\b/i);
});

test('图库页：分类筛选/懒加载/大图下载删除/未登录提示', () => {
  const ui = readFileSync(new URL('../src/gallery-ui.tsx', import.meta.url), 'utf8');
  for (const cat of ['studio','analyze','costume-extract','pose-extract','costume-decompose','costume-fusion','pose-tweak','character-sheet','character-sheet-nsfw','mcp'])
    assert.match(ui, new RegExp(cat));
  assert.match(ui, /IntersectionObserver/);
  assert.match(ui, /ImageLightbox/);
  assert.match(ui, /deleteServerHistory/);
  assert.match(ui, /loginRequired/);
});

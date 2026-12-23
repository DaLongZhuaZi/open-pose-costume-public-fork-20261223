import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('通知系统：http 非安全上下文降级，安全上下文才用系统通知', () => {
  const src = read('../src/notifications.ts');
  assert.match(src, /isSecureContext/);
  assert.match(src, /unsupported-insecure/);
  assert.match(src, /new Notification\(/);
  assert.match(src, /navigator\.vibrate/);
  assert.match(src, /AudioContext/);
  // 权限只在用户手势函数里请求，不进站自动弹
  assert.match(src, /requestSystemNotificationPermission/);
  assert.doesNotMatch(src, /requestPermission\(\)[\s\S]{0,40}notifyTaskFinished/);
});

test('通知覆盖全部出图工作流：统一入口完成/失败通知，取消不通知', () => {
  const gen = read('../src/generation.ts');
  assert.match(gen, /notifyTaskFinished\(\{ status: 'success'/);
  assert.match(gen, /notifyTaskFinished\(\{\s*status: 'failed'/);
  assert.match(gen, /code !== 'cancelled'/);
  const src = read('../src/notifications.ts');
  for (const cat of ['studio', 'analyze', 'costume-extract', 'pose-extract', 'costume-decompose', 'costume-fusion', 'pose-tweak', 'character-sheet', 'character-sheet-nsfw'])
    assert.match(src, new RegExp(cat));
});

test('通知中心 UI：铃铛未读、标题闪烁、设置开关、http 边界说明', () => {
  const app = read('../src/App.tsx');
  assert.match(app, /notification-bell/);
  assert.match(app, /document\.title = flagged/);
  assert.match(app, /document\.hidden/);
  assert.match(app, /markAllNotificationsRead/);
  assert.match(app, /HTTP 地址，浏览器不允许系统通知/);
  assert.match(app, /开启系统通知/);
  const css = read('../src/styles.css');
  assert.match(css, /\.notification-item\.failed/);
});

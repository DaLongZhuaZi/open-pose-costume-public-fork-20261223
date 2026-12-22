import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createViteServer } from 'vite';

const vite = await createViteServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const analysis = await vite.ssrLoadModule('/src/image-analysis.ts');
const { analyzeCopy } = await vite.ssrLoadModule('/src/image-analysis-ui.tsx');
after(() => vite.close());

test('analysis lanes run independently: one failure does not block others', () => {
  let lanes = analysis.initialAnalysisLanes();
  for (const key of analysis.ANALYSIS_LANE_KEYS) lanes = analysis.laneStarted(lanes, key, 1000);
  assert.equal(analysis.anyLaneRunning(lanes), true);
  lanes = analysis.laneSucceeded(lanes, 'costume', 61000);
  lanes = analysis.laneFailed(lanes, 'pose', 'flow2api 上游错误 HTTP 500：boom', 19000);
  // 姿势失败不影响服装成功与描述进行中
  assert.equal(lanes.costume.status, 'success');
  assert.equal(lanes.pose.status, 'error');
  assert.match(lanes.pose.error, /HTTP 500/);
  assert.equal(lanes.description.status, 'running');
  assert.equal(analysis.laneElapsedSeconds(lanes.costume), 60);
  assert.equal(analysis.laneElapsedSeconds(lanes.pose), 18);
  // 单独重试姿势：只重置该路
  lanes = analysis.laneStarted(lanes, 'pose', 70000);
  assert.equal(lanes.pose.status, 'running');
  assert.equal(lanes.pose.error, '');
  assert.equal(lanes.costume.status, 'success');
  lanes = analysis.laneSucceeded(lanes, 'pose', 130000);
  lanes = analysis.laneSucceeded(lanes, 'description', 8000);
  assert.equal(analysis.anyLaneRunning(lanes), false);
});

test('save mapping and save-all only covers unsaved successes', () => {
  assert.deepEqual(analysis.ANALYSIS_SAVE_TARGET.costume, { kind: 'costume', library: 'asset' });
  assert.deepEqual(analysis.ANALYSIS_SAVE_TARGET.pose, { kind: 'pose', library: 'asset' });
  assert.deepEqual(analysis.ANALYSIS_SAVE_TARGET.description, { kind: null, library: 'description' });
  let lanes = analysis.initialAnalysisLanes();
  lanes = analysis.laneSucceeded(analysis.laneStarted(lanes, 'costume', 0), 'costume', 1);
  lanes = analysis.laneFailed(analysis.laneStarted(lanes, 'pose', 0), 'pose', 'x', 1);
  lanes = analysis.laneSucceeded(analysis.laneStarted(lanes, 'description', 0), 'description', 1);
  assert.deepEqual(analysis.unsavedSuccessLanes(lanes), ['costume', 'description']);
  lanes = analysis.laneSaved(lanes, 'costume', 'mcp-1');
  assert.deepEqual(analysis.unsavedSuccessLanes(lanes), ['description']);
  lanes = analysis.laneSaving(lanes, 'description', true);
  assert.deepEqual(analysis.unsavedSuccessLanes(lanes), []);
});

test('analyze page copy covers quota, lanes and actions in zh/en', () => {
  for (const lang of ['zh', 'en']) {
    const t = analyzeCopy[lang];
    assert.ok(t.title && t.start && t.saveAll && t.apply && t.retry);
    assert.match(t.quota(3), /3/);
    assert.match(t.quota(1), /1/);
    assert.ok(t.selectLabel && t.selectAtLeastOne && t.notSelected && t.reanalyze);
    for (const key of analysis.ANALYSIS_LANE_KEYS) {
      assert.ok(t.lanes[key], `${lang} lane ${key}`);
      assert.ok(t.laneHints[key], `${lang} hint ${key}`);
    }
  }
  assert.equal(analyzeCopy.zh.title, '一图解析');
});

test('lane selection: default all, single/multi, pending skips successes, quota counts pending', () => {
  let selection = analysis.initialAnalysisSelection();
  assert.deepEqual(analysis.selectedLaneKeys(selection), ['costume', 'pose', 'description']);
  let lanes = analysis.initialAnalysisLanes();
  assert.deepEqual(analysis.pendingAnalysisLanes(selection, lanes), ['costume', 'pose', 'description']);
  assert.equal(analysis.analysisRunCost(selection, lanes), 3);
  // 只解析一项
  selection = analysis.toggleAnalysisSelection(selection, 'pose');
  selection = analysis.toggleAnalysisSelection(selection, 'description');
  assert.deepEqual(analysis.selectedLaneKeys(selection), ['costume']);
  assert.equal(analysis.analysisRunCost(selection, lanes), 1);
  // 服装成功后改选补解析：只跑新选的姿势，不重复服装
  lanes = analysis.laneSucceeded(analysis.laneStarted(lanes, 'costume', 0), 'costume', 1);
  selection = analysis.toggleAnalysisSelection(selection, 'pose');
  assert.deepEqual(analysis.pendingAnalysisLanes(selection, lanes), ['pose']);
  assert.equal(analysis.analysisRunCost(selection, lanes), 1);
  // 失败项仍算待跑（开始解析可重试），运行中不重复计
  lanes = analysis.laneFailed(analysis.laneStarted(lanes, 'pose', 0), 'pose', 'x', 1);
  assert.deepEqual(analysis.pendingAnalysisLanes(selection, lanes), ['pose']);
  lanes = analysis.laneStarted(lanes, 'pose', 2);
  assert.deepEqual(analysis.pendingAnalysisLanes(selection, lanes), []);
  // 全不选：无待跑、额度 0
  const none = { costume: false, pose: false, description: false };
  assert.deepEqual(analysis.selectedLaneKeys(none), []);
  assert.equal(analysis.analysisRunCost(none, analysis.initialAnalysisLanes()), 0);
  // 一键保存只作用于选中且已成功的项
  lanes = analysis.laneSucceeded(lanes, 'pose', 3);
  assert.deepEqual(analysis.unsavedSuccessLanes(lanes, selection), ['costume', 'pose']);
  assert.deepEqual(
    analysis.unsavedSuccessLanes(lanes, { costume: true, pose: false, description: false }),
    ['costume'],
  );
});

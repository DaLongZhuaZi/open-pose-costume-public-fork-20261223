// 一图解析：三路（服装/姿势/身材描述）独立状态机纯逻辑，供 UI 与单测共用。
export type AnalysisLaneKey = 'costume' | 'pose' | 'description';
export type AnalysisLaneStatus = 'idle' | 'running' | 'success' | 'error';
// 本站提取串行执行：queued=排队中，generating/preparing=执行中，retrying=自动重试中。
export type AnalysisLanePhase = '' | 'queued' | 'preparing' | 'generating' | 'retrying';

export interface AnalysisLane {
  status: AnalysisLaneStatus;
  phase: AnalysisLanePhase;
  queuePosition: number;
  error: string;
  savedId: string;
  saving: boolean;
  startedAt: number;
  finishedAt: number;
}

export type AnalysisLanes = Record<AnalysisLaneKey, AnalysisLane>;

export const ANALYSIS_LANE_KEYS: AnalysisLaneKey[] = ['costume', 'pose', 'description'];

// 每路保存目标：服装→服饰库、姿势→姿势库、描述→描述库。
export const ANALYSIS_SAVE_TARGET: Record<
  AnalysisLaneKey,
  { kind: 'costume' | 'pose' | null; library: 'asset' | 'description' }
> = {
  costume: { kind: 'costume', library: 'asset' },
  pose: { kind: 'pose', library: 'asset' },
  description: { kind: null, library: 'description' },
};

const idleLane = (): AnalysisLane => ({
  status: 'idle',
  phase: '',
  queuePosition: 0,
  error: '',
  savedId: '',
  saving: false,
  startedAt: 0,
  finishedAt: 0,
});

export function initialAnalysisLanes(): AnalysisLanes {
  return { costume: idleLane(), pose: idleLane(), description: idleLane() };
}

function patch(lanes: AnalysisLanes, key: AnalysisLaneKey, next: Partial<AnalysisLane>): AnalysisLanes {
  return { ...lanes, [key]: { ...lanes[key], ...next } };
}

export function laneStarted(lanes: AnalysisLanes, key: AnalysisLaneKey, now = Date.now()): AnalysisLanes {
  return patch(lanes, key, {
    status: 'running',
    phase: '',
    queuePosition: 0,
    error: '',
    savedId: '',
    saving: false,
    startedAt: now,
    finishedAt: 0,
  });
}

export function lanePhase(
  lanes: AnalysisLanes,
  key: AnalysisLaneKey,
  phase: string,
  queuePosition = 0,
): AnalysisLanes {
  if (!['queued', 'preparing', 'generating', 'retrying'].includes(phase)) return lanes;
  return patch(lanes, key, { phase: phase as AnalysisLanePhase, queuePosition });
}

export function laneSucceeded(lanes: AnalysisLanes, key: AnalysisLaneKey, now = Date.now()): AnalysisLanes {
  return patch(lanes, key, { status: 'success', phase: '', queuePosition: 0, error: '', finishedAt: now });
}

export function laneFailed(
  lanes: AnalysisLanes,
  key: AnalysisLaneKey,
  error: string,
  now = Date.now(),
): AnalysisLanes {
  return patch(lanes, key, { status: 'error', phase: '', queuePosition: 0, error, finishedAt: now });
}

export function laneSaving(lanes: AnalysisLanes, key: AnalysisLaneKey, saving: boolean): AnalysisLanes {
  return patch(lanes, key, { saving });
}

export function laneSaved(lanes: AnalysisLanes, key: AnalysisLaneKey, savedId: string): AnalysisLanes {
  return patch(lanes, key, { savedId, saving: false });
}

// 解析项选择：三项各有开关，默认全选，可只解析一项也可多项。
export type AnalysisSelection = Record<AnalysisLaneKey, boolean>;

export function initialAnalysisSelection(): AnalysisSelection {
  return { costume: true, pose: true, description: true };
}

export function toggleAnalysisSelection(
  selection: AnalysisSelection,
  key: AnalysisLaneKey,
): AnalysisSelection {
  return { ...selection, [key]: !selection[key] };
}

export function selectedLaneKeys(selection: AnalysisSelection): AnalysisLaneKey[] {
  return ANALYSIS_LANE_KEYS.filter((key) => selection[key]);
}

// 本次开始解析实际要跑的路：已选中且尚未成功（idle/error）的路。
// 已成功项不重复跑、不重复耗额度；补选新项只跑新项；重新解析走单项按钮。
export function pendingAnalysisLanes(
  selection: AnalysisSelection,
  lanes: AnalysisLanes,
): AnalysisLaneKey[] {
  return selectedLaneKeys(selection).filter(
    (key) => lanes[key].status === 'idle' || lanes[key].status === 'error',
  );
}

// 本次解析额度消耗：每项 1 次，只计实际要跑的路。
export function analysisRunCost(selection: AnalysisSelection, lanes: AnalysisLanes): number {
  return pendingAnalysisLanes(selection, lanes).length;
}

// 一键全部保存只处理已成功且未保存的路；传 selection 时只作用于当前选中项。
export function unsavedSuccessLanes(
  lanes: AnalysisLanes,
  selection?: AnalysisSelection,
): AnalysisLaneKey[] {
  return ANALYSIS_LANE_KEYS.filter(
    (key) =>
      (!selection || selection[key]) &&
      lanes[key].status === 'success' &&
      !lanes[key].savedId &&
      !lanes[key].saving,
  );
}

export function anyLaneRunning(lanes: AnalysisLanes): boolean {
  return ANALYSIS_LANE_KEYS.some((key) => lanes[key].status === 'running');
}

export function laneElapsedSeconds(lane: AnalysisLane, now = Date.now()): number {
  if (!lane.startedAt) return 0;
  const end = lane.finishedAt || now;
  return Math.max(0, Math.round((end - lane.startedAt) / 1000));
}

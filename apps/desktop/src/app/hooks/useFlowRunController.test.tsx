import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PipelineEvent,
  SceneApprovalStatus,
  StoryPlan,
} from '../lib/pipeline-types';
import { useFlowRunController } from './useFlowRunController';

function plan(status: SceneApprovalStatus): StoryPlan {
  return {
    version: 1,
    prompt: 'test',
    synopsis: '',
    memory: { worldbook: '', glossary: {} },
    chapters: [],
    characters: [],
    scenes: [],
    sceneDrafts: [],
    assetPlan: [],
    pipelineRuns: [],
    scenePlans: [
      {
        id: 'opening',
        file: 'start.txt',
        chapterId: 'c1',
        title: 'Opening',
        summary: '',
        characterIds: [],
        approvalStatus: status,
      },
    ],
    branches: { entryScene: 'opening', edges: [] },
    variables: [],
  };
}

describe('scene review races', () => {
  it.each(['approveScene', 'unlockScene'] as const)(
    'keeps %s results when an older plan refresh finishes last',
    async (action) => {
      let resolveRefresh: (value: StoryPlan) => void = () => {};
      const stale = new Promise<StoryPlan>((resolve) => {
        resolveRefresh = resolve;
      });
      let delayRefresh = false;
      const updated = plan(action === 'approveScene' ? 'approved' : 'drafted');
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'pipeline_list_runs') return [];
        if (command === 'pipeline_get_plan')
          return delayRefresh ? stale : plan('pending');
        if (
          command === 'pipeline_approve_scene' ||
          command === 'pipeline_unlock_scene'
        )
          return updated;
        return null;
      });
      const { result } = renderHook(() =>
        useFlowRunController('/tmp/scene-review'),
      );
      await waitFor(() => expect(result.current.loading).toBe(false));
      delayRefresh = true;
      act(() => {
        void result.current.refreshPlan();
      });
      await act(async () => {
        await result.current[action]('opening');
      });
      await act(async () => {
        resolveRefresh(plan('pending'));
      });
      expect(result.current.plan).toEqual(updated);
    },
  );
});

function textDemoPlan(): StoryPlan {
  return {
    ...plan('pending'),
    scenes: ['drafted.txt'],
    scenePlans: [
      {
        id: 'opening',
        file: 'start.txt',
        chapterId: 'c1',
        title: '开场',
        summary: '',
        characterIds: [],
        approvalStatus: 'pending',
      },
      {
        id: 'locked',
        file: 'locked.txt',
        chapterId: 'c1',
        title: '已锁定场',
        summary: '',
        characterIds: [],
        approvalStatus: 'approved',
      },
      {
        id: 'drafted',
        file: 'drafted.txt',
        chapterId: 'c1',
        title: '已有剧本场',
        summary: '',
        characterIds: [],
        approvalStatus: 'drafted',
      },
    ],
  };
}

describe('text demo batch', () => {
  const handlers = new Map<
    string,
    (event: { payload: PipelineEvent }) => void
  >();
  let terminalEvent: (sceneId: string) => PipelineEvent;
  let stateFor: (sceneId: string) => unknown;

  beforeEach(() => {
    handlers.clear();
    vi.mocked(invoke).mockReset();
    vi.mocked(listen).mockReset();
    terminalEvent = (sceneId) => ({
      type: 'runCompleted',
      runId: `run_${sceneId}`,
    });
    stateFor = () => null;
    vi.mocked(listen).mockImplementation(async (channel, handler) => {
      handlers.set(
        channel,
        handler as (event: { payload: PipelineEvent }) => void,
      );
      return () => {};
    });
    vi.mocked(invoke).mockImplementation(async (command: string, args) => {
      if (command === 'pipeline_list_runs') return [];
      if (command === 'pipeline_get_plan') return textDemoPlan();
      if (command === 'pipeline_run_text_scene') {
        const sceneId = (args as { sceneId: string }).sceneId;
        const runId = `run_${sceneId}`;
        const timer = window.setInterval(() => {
          const handler = handlers.get(`pipeline:${runId}`);
          if (!handler) return;
          window.clearInterval(timer);
          handler({ payload: terminalEvent(sceneId) });
        }, 0);
        return runId;
      }
      if (command === 'pipeline_get_state') {
        const runId = (args as { runId: string }).runId;
        return stateFor(runId.replace('run_', ''));
      }
      return null;
    });
  });

  it('writes only the scenes a text demo still needs, one run at a time', async () => {
    const { result } = renderHook(() => useFlowRunController('/tmp/text-demo'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      expect(await result.current.runTextDemo()).toBe(true);
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith('pipeline_run_text_scene', {
      projectPath: '/tmp/text-demo',
      sceneId: 'opening',
      allowLocalFallback: false,
    });
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'pipeline_run_text_scene',
      expect.objectContaining({ sceneId: 'locked' }),
    );
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'pipeline_run_text_scene',
      expect.objectContaining({ sceneId: 'drafted' }),
    );
    expect(result.current.error).toBeNull();
    expect(result.current.textDemo).toBeNull();
  });

  it('keeps the local template opt-in on every scene run', async () => {
    const { result } = renderHook(() => useFlowRunController('/tmp/text-demo'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.runTextDemo(true);
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith('pipeline_run_text_scene', {
      projectPath: '/tmp/text-demo',
      sceneId: 'opening',
      allowLocalFallback: true,
    });
  });

  it('stops at the first scene that fails', async () => {
    terminalEvent = (sceneId) => ({
      type: 'runFailed',
      runId: `run_${sceneId}`,
      error: '模型超时',
    });
    stateFor = (sceneId) => ({
      runId: `run_${sceneId}`,
      status: 'failed',
      steps: [{ def: { id: 'scene' }, status: 'failed', error: '模型超时' }],
    });
    const { result } = renderHook(() => useFlowRunController('/tmp/text-demo'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      expect(await result.current.runTextDemo()).toBe(false);
    });

    expect(result.current.error).toContain('文字 Demo 停在《开场》');
    expect(result.current.error).toContain('模型超时');
  });

  it('refuses to start when every scene already has a script or is locked', async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === 'pipeline_list_runs') return [];
      if (command === 'pipeline_get_plan') {
        const done = textDemoPlan();
        return { ...done, scenes: done.scenePlans.map((scene) => scene.file) };
      }
      return null;
    });
    const { result } = renderHook(() => useFlowRunController('/tmp/text-demo'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      expect(await result.current.runTextDemo()).toBe(false);
    });

    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'pipeline_run_text_scene',
      expect.anything(),
    );
    expect(result.current.error).toContain('没有需要补写的场次');
  });
});

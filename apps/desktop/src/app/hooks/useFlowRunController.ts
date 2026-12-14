import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  initialFlowState,
  recordsFromSnapshot,
  reduceFlowEvent,
} from "../lib/flow-state";
import { listAssets } from "../lib/assets-ipc";
import { runLabel, type AssetInventory } from "../lib/production-status";
import {
  assetQueueBindImportedAudio,
  assetQueueDeleteArtifact,
  assetQueueGet,
  assetQueuePreviewArtifact,
  listenPipelineEvents,
  pipelineApproveScene,
  pipelineClearRunHistory,
  pipelineExportRunHistory,
  pipelineGetPlan,
  pipelineGetState,
  pipelineListRuns,
  pipelinePause,
  pipelineResume,
  pipelineResumeRun,
  pipelineRetryStep,
  pipelineRunScene,
  pipelineRunSetup,
  pipelineRunTextScene,
  pipelineSetRunPinned,
  pipelineSkipStep,
  pipelineStart,
  pipelineStepOnce,
  pipelineStop,
  pipelineUnlockScene,
  pipelineUpdateDependencies,
  pipelineUpdateStepPrompt,
} from "../lib/pipeline-ipc";
import { isAssetQueueStep } from "../lib/pipeline-types";
import type {
  AssetQueueState,
  PipelineEventRecord,
  PipelineEvent,
  RunState,
  RunStatus,
} from "../lib/pipeline-types";

/** Run states that end a text demo batch, including a pause the author asked for. */
const TERMINAL_RUN_STATUSES: ReadonlySet<RunStatus> = new Set([
  "completed",
  "failed",
  "cancelled",
  "timeout",
  "persistenceFailed",
  "paused",
]);

const TERMINAL_EVENT_STATUS: Partial<Record<PipelineEvent["type"], RunStatus>> =
  {
    runCompleted: "completed",
    runFailed: "failed",
    runStopped: "cancelled",
    runTimedOut: "timeout",
    runPersistenceFailed: "persistenceFailed",
    runPaused: "paused",
  };

/** Progress of the text demo batch: which scene is being written right now. */
export interface TextDemoProgress {
  total: number;
  done: number;
  sceneTitle: string;
}

interface TerminalWaiter {
  runId: string;
  finish: (status: RunStatus) => void;
}

function describeStoppedDemo(
  sceneTitle: string,
  status: RunStatus,
  snapshot: RunState | null,
): string {
  const steps = snapshot?.steps ?? [];
  const reason = steps.find((step) => step.error)?.error;
  const state = runLabel(status, steps);
  return reason
    ? `文字 Demo 停在《${sceneTitle}》（${state}）：${reason}`
    : `文字 Demo 停在《${sceneTitle}》（${state}）。`;
}

export function useFlowRunController(projectPath: string) {
  const [state, dispatch] = useReducer(
    reduceFlowEvent,
    undefined,
    initialFlowState,
  );
  const [prompt, setPrompt] = useState("");
  const [allowLocalFallback, setAllowLocalFallback] = useState(false);
  const [plan, setPlan] =
    useState<Awaited<ReturnType<typeof pipelineGetPlan>>>(null);
  const [assetQueue, setAssetQueue] = useState<AssetQueueState | null>(null);
  const [importedAudioByDir, setImportedAudioByDir] = useState<
    Record<string, string[]>
  >({});
  const [assetInventory, setAssetInventory] = useState<AssetInventory>({});
  const [events, setEvents] = useState<PipelineEventRecord[]>([]);
  const [textDemo, setTextDemo] = useState<TextDemoProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detached, setDetached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);
  const runIdRef = useRef<string | null>(null);
  const loadRequestRef = useRef(0);
  const planRequestRef = useRef(0);
  const assetQueueRequestRef = useRef(0);
  const subscriptionRef = useRef(0);
  const assetQueueStepIdsRef = useRef<Set<string>>(new Set());
  const terminalWaitersRef = useRef<Set<TerminalWaiter>>(new Set());
  const assetQueueStep = state.steps.find(isAssetQueueStep) ?? null;
  assetQueueStepIdsRef.current = new Set(
    state.steps.filter(isAssetQueueStep).map((step) => step.id),
  );

  const refreshPlan = useCallback(async () => {
    const request = ++planRequestRef.current;
    const storyPlan = await pipelineGetPlan(projectPath);
    if (request === planRequestRef.current) setPlan(storyPlan);
  }, [projectPath]);

  const refreshAssetQueue = useCallback(async () => {
    const request = ++assetQueueRequestRef.current;
    try {
      const queue = await assetQueueGet(projectPath);
      if (request === assetQueueRequestRef.current) {
        setAssetQueue(queue?.runId === runIdRef.current ? queue : null);
      }
    } catch {
      // Queue state is supplementary; Agent Flow controls must remain usable.
    }
  }, [projectPath]);

  const refreshImportedAudio = useCallback(async () => {
    try {
      const [bgm, vocal] = await Promise.all([
        listAssets(projectPath, "bgm"),
        listAssets(projectPath, "vocal"),
      ]);
      setImportedAudioByDir({
        bgm: bgm.map((asset) => asset.name),
        vocal: vocal.map((asset) => asset.name),
      });
    } catch {
      // Asset library availability is supplementary to Flow controls.
    }
  }, [projectPath]);

  const refreshAssetInventory = useCallback(async () => {
    try {
      const [background, figure, bgm, vocal] = await Promise.all([
        listAssets(projectPath, "background"),
        listAssets(projectPath, "figure"),
        listAssets(projectPath, "bgm"),
        listAssets(projectPath, "vocal"),
      ]);
      setAssetInventory({
        background: background.map((asset) => asset.name),
        figure: figure.map((asset) => asset.name),
        bgm: bgm.map((asset) => asset.name),
        vocal: vocal.map((asset) => asset.name),
      });
    } catch {
      // Asset library availability is supplementary to Flow controls.
    }
  }, [projectPath]);

  const previewAssetArtifact = useCallback(
    (taskId: string, attempt: number) =>
      assetQueuePreviewArtifact(projectPath, taskId, attempt),
    [projectPath],
  );

  const updateAssetArtifact = useCallback(
    async (
      action: typeof assetQueueDeleteArtifact,
      taskId: string,
      attempt: number,
    ) => {
      const queue = await action(projectPath, taskId, attempt);
      if (queue.runId === runIdRef.current) setAssetQueue(queue);
    },
    [projectPath],
  );

  const bindImportedAudio = useCallback(
    async (taskId: string, filename: string) => {
      const queue = await assetQueueBindImportedAudio(
        projectPath,
        taskId,
        filename,
      );
      if (queue.runId === runIdRef.current) setAssetQueue(queue);
    },
    [projectPath],
  );

  const subscribe = useCallback(
    async (runId: string) => {
      const subscription = ++subscriptionRef.current;
      unlistenRef.current?.();
      unlistenRef.current = null;
      runIdRef.current = runId;
      const unlisten = await listenPipelineEvents(runId, (event) => {
        if (
          event.runId !== runId ||
          runIdRef.current !== runId ||
          subscriptionRef.current !== subscription
        )
          return;
        dispatch(event);
        setEvents((current) => [...current, { event, receivedAt: Date.now() }]);
        if (event.type === "runPersistenceFailed") setError(event.error);
        const terminalStatus = TERMINAL_EVENT_STATUS[event.type];
        if (terminalStatus) {
          for (const waiter of terminalWaitersRef.current) {
            if (waiter.runId === runId) waiter.finish(terminalStatus);
          }
        }
        if (event.type === "stepSucceeded" || event.type === "runCompleted")
          void Promise.all([refreshPlan(), refreshAssetInventory()]);
        if ("stepId" in event && assetQueueStepIdsRef.current.has(event.stepId))
          void refreshAssetQueue();
      });
      if (
        subscriptionRef.current !== subscription ||
        runIdRef.current !== runId
      ) {
        unlisten();
        return;
      }
      unlistenRef.current = unlisten;
    },
    [refreshAssetInventory, refreshAssetQueue, refreshPlan],
  );

  const refresh = useCallback(
    async (runId: string) => {
      const snapshot = await pipelineGetState(runId, projectPath);
      if (!snapshot) return;
      dispatch({ type: "stateHydrated", state: snapshot });
      setEvents((current) =>
        current.length ? current : recordsFromSnapshot(snapshot),
      );
    },
    [projectPath],
  );

  /**
   * Resolve when a run leaves the running state. Events answer first; the poll
   * covers a run that finished before the subscription was attached.
   */
  const waitForTerminal = useCallback(
    (runId: string) =>
      new Promise<RunStatus>((resolve) => {
        let settled = false;
        let waiter: TerminalWaiter;
        const timer = window.setInterval(() => {
          void pipelineGetState(runId, projectPath)
            .then((snapshot) => {
              if (snapshot && TERMINAL_RUN_STATUSES.has(snapshot.status)) {
                waiter.finish(snapshot.status);
              }
            })
            .catch(() => {
              // A failed snapshot read is not terminal; the next poll retries.
            });
        }, 1000);
        waiter = {
          runId,
          finish: (status) => {
            if (settled) return;
            settled = true;
            window.clearInterval(timer);
            terminalWaitersRef.current.delete(waiter);
            resolve(status);
          },
        };
        terminalWaitersRef.current.add(waiter);
      }),
    [projectPath],
  );

  const loadLatest = useCallback(async () => {
    const request = ++loadRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const [runs, storyPlan] = await Promise.all([
        pipelineListRuns(projectPath),
        pipelineGetPlan(projectPath),
      ]);
      if (request !== loadRequestRef.current) return;
      setPlan(storyPlan);
      void refreshAssetInventory();
      const latest = runs[0];
      if (!latest) {
        setPrompt("");
        setAllowLocalFallback(false);
        dispatch({ type: "reset" });
        setEvents([]);
        setAssetQueue(null);
        setDetached(false);
        runIdRef.current = null;
        return;
      }
      let snapshot = latest;
      let live = false;
      if (latest.status === "running" || latest.status === "paused") {
        try {
          const current = await pipelineGetState(latest.runId, projectPath);
          if (request !== loadRequestRef.current) return;
          if (current) {
            snapshot = current;
            live = true;
          }
        } catch {
          // Missing in-memory state means this is a true restart recovery.
        }
        if (request !== loadRequestRef.current) return;
      }
      dispatch({ type: "stateHydrated", state: snapshot });
      setPrompt(snapshot.prompt);
      setAllowLocalFallback(snapshot.allowLocalFallback ?? false);
      setEvents(recordsFromSnapshot(snapshot));
      runIdRef.current = snapshot.runId;
      setDetached(!live);
      if (snapshot.status === "running" || snapshot.status === "paused")
        await subscribe(snapshot.runId);
    } catch (err) {
      if (request === loadRequestRef.current) setError(String(err));
    } finally {
      if (request === loadRequestRef.current) setLoading(false);
    }
  }, [projectPath, refreshAssetInventory, subscribe]);

  useEffect(() => {
    setAssetQueue(null);
    void loadLatest();
    const terminalWaiters = terminalWaitersRef.current;
    return () => {
      loadRequestRef.current += 1;
      planRequestRef.current += 1;
      assetQueueRequestRef.current += 1;
      subscriptionRef.current += 1;
      runIdRef.current = null;
      unlistenRef.current?.();
      unlistenRef.current = null;
      for (const waiter of terminalWaiters) {
        waiter.finish("cancelled");
      }
      terminalWaiters.clear();
    };
  }, [loadLatest]);

  useEffect(() => {
    if (!assetQueueStep) {
      setAssetQueue(null);
      return;
    }
    void refreshAssetQueue();
    void refreshImportedAudio();
    if (assetQueueStep.status !== "running") return;
    const timer = window.setInterval(() => void refreshAssetQueue(), 1000);
    return () => window.clearInterval(timer);
  }, [assetQueueStep, refreshAssetQueue, refreshImportedAudio]);

  const runCommand = useCallback(
    async (command: () => Promise<void>) => {
      if (busy) return false;
      setBusy(true);
      setError(null);
      try {
        await command();
        return true;
      } catch (err) {
        setError(String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  const start = useCallback(
    async (selectedStepIds: string[]) => {
      if (!prompt.trim()) return;
      return runCommand(async () => {
        const runId = await pipelineStart(
          projectPath,
          prompt.trim(),
          allowLocalFallback,
          selectedStepIds,
        );
        setEvents([]);
        planRequestRef.current += 1;
        runIdRef.current = null;
        subscriptionRef.current += 1;
        unlistenRef.current?.();
        unlistenRef.current = null;
        dispatch({ type: "reset" });
        setAssetQueue(null);
        await subscribe(runId);
        setDetached(false);
        await Promise.all([refresh(runId), refreshPlan()]);
      });
    },
    [
      allowLocalFallback,
      projectPath,
      prompt,
      refresh,
      refreshPlan,
      runCommand,
      subscribe,
    ],
  );

  const runSetup = useCallback(
    async (customPrompt?: string) => {
      const brief = (customPrompt ?? prompt).trim();
      if (!brief) return;
      return runCommand(async () => {
        const runId = await pipelineRunSetup(
          projectPath,
          brief,
          allowLocalFallback,
        );
        setEvents([]);
        planRequestRef.current += 1;
        runIdRef.current = null;
        subscriptionRef.current += 1;
        unlistenRef.current?.();
        unlistenRef.current = null;
        dispatch({ type: "reset" });
        setAssetQueue(null);
        await subscribe(runId);
        setDetached(false);
        await Promise.all([refresh(runId), refreshPlan()]);
      });
    },
    [
      allowLocalFallback,
      projectPath,
      prompt,
      refresh,
      refreshPlan,
      runCommand,
      subscribe,
    ],
  );

  const runScene = useCallback(
    async (sceneId: string) => {
      return runCommand(async () => {
        const runId = await pipelineRunScene(
          projectPath,
          sceneId,
          allowLocalFallback,
        );
        setEvents([]);
        planRequestRef.current += 1;
        runIdRef.current = null;
        subscriptionRef.current += 1;
        unlistenRef.current?.();
        unlistenRef.current = null;
        dispatch({ type: "reset" });
        setAssetQueue(null);
        await subscribe(runId);
        setDetached(false);
        await Promise.all([refresh(runId), refreshPlan()]);
      });
    },
    [
      allowLocalFallback,
      projectPath,
      refresh,
      refreshPlan,
      runCommand,
      subscribe,
    ],
  );

  const approveScene = useCallback(
    async (sceneId: string) => {
      if (busy) return null;
      setBusy(true);
      setError(null);
      try {
        const updatedPlan = await pipelineApproveScene(projectPath, sceneId);
        planRequestRef.current += 1;
        setPlan(updatedPlan);
        return updatedPlan;
      } catch (err) {
        setError(String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [busy, projectPath],
  );

  /**
   * Write the scripts a playable text demo needs, one scene at a time: no asset
   * requests, and never over a locked scene or a scene that already has a file.
   */
  const runTextDemo = useCallback(
    async (useLocalFallback = allowLocalFallback) => {
      if (busy) return false;
      setBusy(true);
      setError(null);
      try {
        const storyPlan = await pipelineGetPlan(projectPath);
        planRequestRef.current += 1;
        setPlan(storyPlan);
        const written = new Set(storyPlan?.scenes ?? []);
        const targets = (storyPlan?.scenePlans ?? []).filter(
          (scene) =>
            scene.approvalStatus !== "approved" && !written.has(scene.file),
        );
        if (targets.length === 0) {
          setError("每一场都已有剧本或已锁定，没有需要补写的场次。");
          return false;
        }
        for (const [index, scene] of targets.entries()) {
          setTextDemo({
            total: targets.length,
            done: index,
            sceneTitle: scene.title,
          });
          const runId = await pipelineRunTextScene(
            projectPath,
            scene.id,
            useLocalFallback,
          );
          setEvents([]);
          runIdRef.current = null;
          subscriptionRef.current += 1;
          unlistenRef.current?.();
          unlistenRef.current = null;
          dispatch({ type: "reset" });
          setAssetQueue(null);
          setDetached(false);
          await subscribe(runId);
          const status = await waitForTerminal(runId);
          await Promise.all([
            refresh(runId),
            refreshPlan(),
            refreshAssetInventory(),
          ]);
          if (status !== "completed") {
            setError(
              describeStoppedDemo(
                scene.title,
                status,
                await pipelineGetState(runId, projectPath),
              ),
            );
            return false;
          }
        }
        return true;
      } catch (err) {
        setError(String(err));
        return false;
      } finally {
        setTextDemo(null);
        setBusy(false);
      }
    },
    [
      allowLocalFallback,
      busy,
      projectPath,
      refresh,
      refreshAssetInventory,
      refreshPlan,
      subscribe,
      waitForTerminal,
    ],
  );

  const unlockScene = useCallback(
    async (sceneId: string) => {
      if (busy) return null;
      setBusy(true);
      setError(null);
      try {
        const updatedPlan = await pipelineUnlockScene(projectPath, sceneId);
        planRequestRef.current += 1;
        setPlan(updatedPlan);
        return updatedPlan;
      } catch (err) {
        setError(String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [busy, projectPath],
  );

  const pause = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      await pipelinePause(runId, projectPath);
      await refresh(runId);
    });
  }, [projectPath, refresh, runCommand]);

  const resume = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      if (detached) {
        await pipelineResumeRun(projectPath, runId);
        setDetached(false);
      } else {
        await pipelineResume(runId, projectPath);
      }
      await subscribe(runId);
      await refresh(runId);
    });
  }, [detached, projectPath, refresh, runCommand, subscribe]);

  const stepOnce = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      await subscribe(runId);
      await pipelineStepOnce(runId, projectPath);
      setDetached(false);
      await refresh(runId);
    });
  }, [projectPath, refresh, runCommand, subscribe]);

  const stop = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      await pipelineStop(runId, projectPath);
      await refresh(runId);
    });
  }, [projectPath, refresh, runCommand]);

  const togglePinned = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      await pipelineSetRunPinned(runId, !state.pinned, projectPath);
      await refresh(runId);
    });
  }, [projectPath, refresh, runCommand, state.pinned]);

  const clearHistory = useCallback(async () => {
    const runId = runIdRef.current;
    if (
      !runId ||
      !window.confirm("清除这个 run 的全部步骤尝试记录？当前输出不会删除。")
    )
      return;
    await runCommand(async () => {
      await pipelineClearRunHistory(runId, projectPath);
      await refresh(runId);
    });
  }, [projectPath, refresh, runCommand]);

  const exportHistory = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await runCommand(async () => {
      const content = await pipelineExportRunHistory(runId, projectPath);
      const url = URL.createObjectURL(
        new Blob([content], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${runId}-history.json`;
      link.click();
      URL.revokeObjectURL(url);
    });
  }, [projectPath, runCommand]);

  const retryStep = useCallback(
    async (stepId: string) => {
      const runId = runIdRef.current;
      if (!runId) return;
      await runCommand(async () => {
        await subscribe(runId);
        await pipelineRetryStep(runId, stepId, projectPath);
        setDetached(false);
        await refresh(runId);
      });
    },
    [projectPath, refresh, runCommand, subscribe],
  );

  const updatePromptAndRetry = useCallback(
    async (stepId: string, stepPrompt: string) => {
      const runId = runIdRef.current;
      if (!runId) return;
      await runCommand(async () => {
        await subscribe(runId);
        await pipelineUpdateStepPrompt(runId, stepId, stepPrompt, projectPath);
        await pipelineRetryStep(runId, stepId, projectPath);
        setDetached(false);
        await refresh(runId);
      });
    },
    [projectPath, refresh, runCommand, subscribe],
  );

  const skipStep = useCallback(
    async (stepId: string) => {
      const runId = runIdRef.current;
      if (!runId) return;
      await runCommand(async () => {
        await pipelineSkipStep(runId, stepId, projectPath);
        await refresh(runId);
      });
    },
    [projectPath, refresh, runCommand],
  );

  const updateDependencies = useCallback(
    async (stepId: string, dependsOn: string[]) => {
      const runId = runIdRef.current;
      if (!runId) return;
      await runCommand(async () => {
        await pipelineUpdateDependencies(runId, stepId, dependsOn, projectPath);
        await refresh(runId);
      });
    },
    [projectPath, refresh, runCommand],
  );

  return {
    state,
    prompt,
    setPrompt,
    allowLocalFallback,
    setAllowLocalFallback,
    plan,
    assetQueue,
    importedAudioByDir,
    assetInventory,
    events,
    textDemo,
    busy,
    loading,
    detached,
    error,
    loadLatest,
    start,
    runSetup,
    runScene,
    runTextDemo,
    approveScene,
    unlockScene,
    refreshPlan,
    pause,
    resume,
    stepOnce,
    stop,
    togglePinned,
    clearHistory,
    exportHistory,
    retryStep,
    updatePromptAndRetry,
    skipStep,
    updateDependencies,
    previewAssetArtifact,
    updateAssetArtifact,
    bindImportedAudio,
  };
}

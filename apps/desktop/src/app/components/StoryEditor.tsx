import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { Loader2 } from 'lucide-react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { AiSettingsDialog } from './AiSettingsDialog';
import { useConfirmDialog } from '../hooks/useConfirmDialog';
import { describeError, toast } from '../lib/toast';
import { AppSettingsDialog, loadAppSettings } from './AppSettingsDialog';
import { ProjectMetadataDialog } from './ProjectMetadataDialog';
import { SnapshotManagerDialog } from './SnapshotManagerDialog';
import { SceneManagerPanel } from './SceneManagerPanel';
import type { WebGalNode } from '../lib/webgal-types';
import {
  parseScene, serializeScene, saveScene, loadScene,
  openProject, getScenePath, createScene,
  setRuntimeTemplateDir,
  writeFileText, deleteScene, renameScene,
  readFileText,
  type ProjectInfo,
} from '../lib/webgal-ipc';
import { rememberHandSavedScene } from '../lib/scene-hand-edits';
import { readLastPosition, restoreNodeIndex, writeLastPosition } from '../lib/last-position';
import { listCharacters, listCharacterNames } from '../lib/character-ipc';
import type { Character } from '../lib/character-types';
import { characterColor } from '../lib/character-editing';
import { useAiAgent } from '../hooks/useAiAgent';
import { useAgentDock } from '../hooks/useAgentDock';
import { listAssets, syncSceneVoiceCards } from '../lib/assets-ipc';
import {
  ensureSceneCard,
  extractSceneBackgroundAssets,
  loadAssetMetadata,
  saveAssetMetadata,
  syncSceneCardsFromBackgrounds,
} from '../lib/asset-metadata';
import { computeFullNodeDiff } from '../lib/node-diff';
import type { SceneEdit } from '../lib/change-set';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { OllaicTopBar } from './OllaicChrome';
import { FlowBoardView } from './FlowBoard';
import { useFlowRunController } from '../hooks/useFlowRunController';
import { useRuntimePreview } from '../hooks/useRuntimePreview';
import { RuntimePreviewPanel, type PreviewLayout } from './story-editor/RuntimePreviewPanel';
import { AiAssistantPanel } from './story-editor/AiAssistantPanel';
import { FullScreenWorldline } from './story-editor/SceneWorldline';
import { ScriptCommandStream } from './story-editor/ScriptCommandStream';
import { SceneNavigationPane } from './story-editor/SceneNavigationPane';
import { WorkspaceRightPane } from './story-editor/WorkspaceRightPane';
import { NewSceneDialog } from './story-editor/NewSceneDialog';
import { useSceneDocument } from './story-editor/useSceneDocument';
import { useSceneGraphIndex } from './story-editor/useSceneGraphIndex';
import { useProjectSnapshots } from './story-editor/useProjectSnapshots';
import { useProjectExport } from './story-editor/useProjectExport';
import { getProjectEditorCommitCoordinator } from './story-editor/editor-commit-coordinator';
import { editSceneLineInProject } from './story-editor/edit-scene-line';
import { buildDraftPreviewNodes } from './story-editor/script-denoise';

// Fixed auto-save cadence (ms). Auto-save is toggled on/off from the top-bar
// switch; there is no user-configurable interval.
const AUTO_SAVE_INTERVAL_MS = 3_000;

export function StoryEditor() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedScene = searchParams.get('scene');
  const requestedSceneName = requestedScene || 'start.txt';
  const viewMode = searchParams.get('view');
  const [previewLayout, setPreviewLayout] = useState<PreviewLayout>('docked');
  const [preferredDockLayout, setPreferredDockLayout] = useState<'docked' | 'split' | 'float'>('docked');
  const [previewStarted, setPreviewStarted] = useState(true);
  const changePreviewLayout = useCallback((layout: PreviewLayout) => {
    setPreviewLayout(layout);
    if (layout === 'docked' || layout === 'split' || layout === 'float') {
      setPreferredDockLayout(layout);
    }
    if (layout !== 'hidden') setPreviewStarted(true);
  }, []);

  const DEFAULT_BOTTOM_DOCK_HEIGHT = 350;
  const DOCK_HEIGHT_STORAGE_KEY = 'ollaic_webgal_preview_dock_height';
  const [bottomDockHeight, setBottomDockHeight] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_BOTTOM_DOCK_HEIGHT;
    try {
      const raw = localStorage.getItem(DOCK_HEIGHT_STORAGE_KEY);
      if (raw) {
        const parsed = Number(raw);
        // Layout caps the displayed height; larger saved sizes remain valid on tall windows.
        if (Number.isFinite(parsed) && parsed >= 180) return parsed;
      }
    } catch {}
    return DEFAULT_BOTTOM_DOCK_HEIGHT;
  });
  const [isResizingDock, setIsResizingDock] = useState(false);
  const [dockDragMoved, setDockDragMoved] = useState(false);
  const dockResizeRef = useRef<{ startY: number; startHeight: number; maxHeight: number } | null>(null);

  const handleDockResizeStart = (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    const stage = event.currentTarget.parentElement;
    const panel = stage?.querySelector<HTMLElement>(':scope > .editor-preview-pane');
    if (!stage || !panel) return;
    const panelStyle = window.getComputedStyle(panel);
    const cssMaxHeight = Number.parseFloat(panelStyle.maxHeight);
    const stageHeight = stage.clientHeight;
    const maxHeight = Number.isFinite(cssMaxHeight)
      ? (panelStyle.maxHeight.endsWith('%') ? stageHeight * cssMaxHeight / 100 : cssMaxHeight)
      : stageHeight;
    event.preventDefault();
    setIsResizingDock(true);
    setDockDragMoved(false);
    dockResizeRef.current = {
      startY: event.clientY,
      startHeight: panel.getBoundingClientRect().height,
      // Use the same bounds as the rendered panel, including CSS's minimum winning over its maximum.
      maxHeight: Math.max(180, maxHeight),
    };
  };

  useEffect(() => {
    if (!isResizingDock) return;
    let latestHeight = bottomDockHeight;
    let moved = dockDragMoved;
    const finishResize = () => {
      if (!dockResizeRef.current) return;
      dockResizeRef.current = null;
      setIsResizingDock(false);
      setDockDragMoved(false);
      if (moved) {
        try {
          localStorage.setItem(DOCK_HEIGHT_STORAGE_KEY, String(latestHeight));
        } catch {}
      }
    };
    const handleMouseMove = (event: MouseEvent) => {
      if ((event.buttons & 1) === 0) {
        finishResize();
        return;
      }
      if (!dockResizeRef.current) return;
      const dy = event.clientY - dockResizeRef.current.startY;
      // Arm the drag on press, but keep clicks available until the pointer moves.
      if (!moved && Math.abs(dy) < 3) return;
      moved = true;
      setDockDragMoved(true);
      const nextHeight = Math.max(180, Math.min(dockResizeRef.current.maxHeight, dockResizeRef.current.startHeight - dy));
      latestHeight = nextHeight;
      setBottomDockHeight(nextHeight);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', finishResize);
    window.addEventListener('blur', finishResize);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', finishResize);
      window.removeEventListener('blur', finishResize);
    };
  }, [isResizingDock, bottomDockHeight, dockDragMoved]);
  const toggleWorkflowBoard = () => {
    const next = new URLSearchParams(searchParams);
    if (viewMode === 'workflow') next.delete('view');
    else {
      next.set('view', 'workflow');
      if (previewLayout === 'large') setPreviewLayout(preferredDockLayout);
    }
    setSearchParams(next, { replace: true });
  };
  const openWorkflowBoard = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.set('view', 'workflow');
    if (previewLayout === 'large') setPreviewLayout(preferredDockLayout);
    setSearchParams(next, { replace: true });
  }, [preferredDockLayout, previewLayout, searchParams, setSearchParams]);
  const toggleSceneGraph = () => {
    const next = new URLSearchParams(searchParams);
    if (viewMode === 'worldline') next.delete('view');
    else {
      next.set('view', 'worldline');
      if (previewLayout === 'large') setPreviewLayout(preferredDockLayout);
    }
    setSearchParams(next, { replace: true });
  };

  // Project state
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null);
  const flow = useFlowRunController(projectPath ?? '');
  const [workflowPreparing, setWorkflowPreparing] = useState(false);
  const [workflowRefreshing, setWorkflowRefreshing] = useState(false);
  const [workflowSyncRequired, setWorkflowSyncRequired] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const workflowOwnsProject = workflowSyncRequired || flow.loading || flow.busy || workflowPreparing || workflowRefreshing
    || flow.state.runStatus === 'running' || flow.state.runStatus === 'paused';
  const workflowOwnsProjectRef = useRef(workflowOwnsProject);
  workflowOwnsProjectRef.current = workflowOwnsProject;
  const editAgentBusyRef = useRef(false);
  const [currentSceneName, setCurrentSceneName] = useState('start.txt');

  // Editor state
  const documentKey = `${projectPath ?? ''}:${currentSceneName}`;
  const documentKeyRef = useRef(documentKey);
  documentKeyRef.current = documentKey;
  const applyScriptTokenRef = useRef(0);
  const {
    nodes, setNodes, nodesRef,
    selectedNode, setSelectedNode,
    scriptSource, setScriptSource,
    dirty, setDirty, dirtyRef,
    saveStatus, setSaveStatus,
    clipboardNode,
    markDirty,
    pushHistory,
    undo, redo,
    commitEditedNodes, applySnippet, applyNodeSource,
    insertNode, createUnlockNode, updateSelectedNode,
    deleteSelectedNode, deleteNode, copyNode, cutNode, reorderNodes, pasteNode,
  } = useSceneDocument(documentKey);
  const {
    headers: sceneHeaders,
    links: sceneLinkMap,
    refresh: refreshSceneGraph,
    updateHeader: handleHeaderUpdated,
    updateCurrentLinks: updateSceneLinks,
  } = useSceneGraphIndex(currentSceneName, nodes);
  const [scriptMode, setScriptMode] = useState<'compact' | 'stream' | 'script'>('compact');
  const showScript = scriptMode === 'script';
  const scriptSourceEditedRef = useRef(false);
  const setShowScript = useCallback((show: boolean) => {
    setScriptMode((prev) => (show ? 'script' : prev === 'script' ? 'compact' : prev));
  }, []);
  const [commandSearchQuery, setCommandSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [sceneDocumentReady, setSceneDocumentReady] = useState(true);
  // The workflow inspector shares the right sidebar with the agent on narrow windows.
  const [flowInspectorOpen, setFlowInspectorOpen] = useState(false);
  const agentDock = useAgentDock({
    sidePanelOpen: flowInspectorOpen,
  });

  const selectedNodeIndex = useMemo(() => {
    if (!selectedNode) return -1;
    return nodes.findIndex((n) => n.id === selectedNode.id);
  }, [nodes, selectedNode]);

  // When the scene has unsaved edits and a line is selected, build an in-memory
  // preview slice aligned to that line so TEMP_SCENE reflects the draft instead
  // of restarting at line 1 or jumping to stale disk line numbers.
  const [draftPreviewSource, setDraftPreviewSource] = useState<string | null>(null);
  const draftPreviewTokenRef = useRef(0);
  useEffect(() => {
    const token = ++draftPreviewTokenRef.current;
    if (!dirty || selectedNodeIndex < 0 || showScript) {
      setDraftPreviewSource(null);
      return;
    }
    const startDocumentKey = documentKeyRef.current;
    const previewNodes = buildDraftPreviewNodes(nodes, selectedNodeIndex);
    void serializeScene(previewNodes)
      .then((text) => {
        if (
          draftPreviewTokenRef.current === token
          && documentKeyRef.current === startDocumentKey
        ) {
          setDraftPreviewSource(text);
        }
      })
      .catch(() => {
        if (
          draftPreviewTokenRef.current === token
          && documentKeyRef.current === startDocumentKey
        ) {
          setDraftPreviewSource(null);
        }
      });
  }, [dirty, documentKey, nodes, selectedNodeIndex, showScript]);

  const effectivePreviewSource = dirty && draftPreviewSource !== null ? draftPreviewSource : scriptSource;
  const runtimePreview = useRuntimePreview(projectPath, effectivePreviewSource, previewStarted);

  // One-shot request that scrolls a restored command into view.
  const [revealRequest, setRevealRequest] = useState<{ nodeId: string; token: number } | null>(
    null,
  );
  const revealTokenRef = useRef(0);

  // The home screen reads this record to say where the author stopped.
  const recordPosition = useCallback(
    (sceneFile: string, nodeIndex: number) => {
      if (!projectId) return;
      const node = sceneFile === currentSceneName ? nodesRef.current[nodeIndex] : undefined;
      writeLastPosition(projectId, {
        sceneFile,
        nodeIndex,
        text: node?.content ?? '',
        character: node?.character,
      });
    },
    [currentSceneName, nodesRef, projectId],
  );

  useEffect(() => {
    if (!projectId || loading || !selectedNode) return;
    const nodeIndex = nodes.findIndex((node) => node.id === selectedNode.id);
    if (nodeIndex < 0) return;
    recordPosition(currentSceneName, nodeIndex);
  }, [currentSceneName, loading, nodes, projectId, recordPosition, selectedNode]);

  const sourceStateRef = useRef({ showScript, scriptSource });
  sourceStateRef.current = { showScript, scriptSource };

  const handleAiSnippet = useCallback(
    async (snippet: string, replace: boolean) => {
      if (!snippet.trim() || workflowOwnsProjectRef.current || editAgentBusyRef.current) return;
      if (showScript) {
        toast.info('请先应用源码更改并返回剧本视图，再插入 AI 片段');
        return;
      }
      if (replace && !selectedNode) {
        toast.info('请先选中要替换的剧本节点');
        return;
      }
      const original = nodesRef.current;
      const originalSource = sourceStateRef.current.scriptSource;
      try {
        const parsed = await parseScene(snippet);
        if (
          nodesRef.current !== original ||
          sourceStateRef.current.showScript ||
          sourceStateRef.current.scriptSource !== originalSource ||
          workflowOwnsProjectRef.current ||
          editAgentBusyRef.current
        )
          return;
        applySnippet(parsed, selectedNode?.id, replace);
        toast.success(replace ? '已替换当前节点' : '已插入 AI 脚本块');
      } catch (err) {
        toast.error('无法应用 AI 片段', { description: describeError(err) });
      }
    },
    [applySnippet, nodesRef, selectedNode, showScript],
  );
  const handleInsertAiSnippet = (snippet: string) => {
    void handleAiSnippet(snippet, false);
  };
  const handleDiffAiSnippet = (snippet: string) => {
    void handleAiSnippet(snippet, true);
  };

  // AI state
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [aiUploadsRevision, setAiUploadsRevision] = useState(0);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  // Transient success toast for single-scene export, rendered by React so its
  // dismissal timer is cleaned up on unmount (no stray DOM nodes).
  const { confirm: confirmAction, confirmDialog } = useConfirmDialog();
  const [sceneManagerOpen, setSceneManagerOpen] = useState(false);
  const [newSceneOpen, setNewSceneOpen] = useState(false);
  const [charactersForAi, setCharactersForAi] = useState<Character[]>([]);
  const [characterColors, setCharacterColors] = useState<Record<string, string>>({});


  const loadCharacterColors = useCallback(async (projectPath: string) => {
    try {
      const refs = await listCharacterNames(projectPath);
      const map: Record<string, string> = {};
      refs.forEach((ref, idx) => {
        map[ref.name] = characterColor(idx);
      });
      setCharacterColors(map);
    } catch {
      setCharacterColors({});
    }
  }, []);

  const refreshCharactersForAi = useCallback(async () => {
    if (!projectPath) return;
    try {
      const chars = await listCharacters(projectPath);
      setCharactersForAi(chars);
    } catch {
      setCharactersForAi([]);
    }
    void loadCharacterColors(projectPath);
  }, [loadCharacterColors, projectPath]);


  const chooseInitialScene = useCallback((scenes: string[], requested: string | null): string => {
    if (requested && scenes.includes(requested)) return requested;
    if (scenes.includes('start.txt')) return 'start.txt';
    return scenes[0] ?? 'start.txt';
  }, []);

  const refreshProjectInfo = useCallback(async () => {
    if (!projectPath) return;
    try {
      const info = await openProject(projectPath);
      setProjectInfo(info);
      void refreshSceneGraph(projectPath, info.scenes);
    } catch {}
  }, [projectPath, refreshSceneGraph]);

  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);

  // Synchronous ownership gate shared by autosave, cached drafts, and the AI
  // commit path. Ownership must also survive leaving and reopening this page.
  const editorCommitCoordinator = getProjectEditorCommitCoordinator(projectId ?? projectPath ?? 'demo');

  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const autoSaveRef = useRef<ReturnType<typeof setInterval>>();
  // Monotonic token guarding async scene loads (switch/open) against out-of-order
  // completion — only the most recent load is allowed to commit to state.
  const sceneLoadTokenRef = useRef(0);

  // Auto-save wiring. The cadence is fixed; users toggle it on/off from the
  // top-bar switch (autoSaveEnabled). There is no separate interval setting.
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);

  useEffect(() => {
    const settings = loadAppSettings();
    if (settings.runtimeTemplateDir) {
      setRuntimeTemplateDir(settings.runtimeTemplateDir).catch((e) => {
        console.warn('[runtime] failed to set template dir from app settings:', e);
      });
    }
  }, []);

  // ---------------------------------------------------------------------------
  // Initialization: try to load project from localStorage or URL params
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const init = async () => {
      // Try to restore project path from localStorage
      const storedPath = localStorage.getItem(`project-path-${projectId}`);
      const storedPosition = projectId ? readLastPosition(projectId) : null;
      const sceneName = requestedSceneName;
      setCurrentSceneName(sceneName);

      if (storedPath) {
        try {
          const info = await openProject(storedPath);
          setProjectPath(storedPath);
          setProjectInfo(info);
          const initialSceneName = chooseInitialScene(
            info.scenes,
            requestedScene ?? storedPosition?.sceneFile ?? null,
          );
          const sceneCandidates = Array.from(new Set([
            initialSceneName,
            ...info.scenes,
          ])).filter(Boolean);

          let loadedInitialScene = false;
          for (const sceneName of sceneCandidates) {
            const scenePath = await getScenePath(storedPath, sceneName);
            try {
              await editorCommitCoordinator.waitForCommit(sceneName);
              const loaded = await loadScene(scenePath);
              setCurrentSceneName(sceneName);
              let restoredNodes = loaded;
            // Restore sessionStorage draft left by assets-page navigation
            const draftKey = `scene-draft-${projectId}-${sceneName}`;
            const draftJson = sessionStorage.getItem(draftKey);
            if (draftJson) {
              try {
                const draft = JSON.parse(draftJson) as WebGalNode[];
                restoredNodes = draft;
                setNodes(draft);
                const text = await serializeScene(draft);
                setScriptSource(text);
                setDirty(true);
              } catch {
                setNodes(loaded);
                const text = await serializeScene(loaded);
                setScriptSource(text);
              }
              sessionStorage.removeItem(draftKey);
            } else {
              setNodes(loaded);
              const text = await serializeScene(loaded);
              setScriptSource(text);
            }
              const restoreIndex = restoreNodeIndex(storedPosition, sceneName, restoredNodes.length);
              if (restoreIndex !== null) {
                const target = restoredNodes[restoreIndex];
                setSelectedNode(target);
                revealTokenRef.current += 1;
                setRevealRequest({ nodeId: target.id, token: revealTokenRef.current });
              }
              loadedInitialScene = true;
              break;
            } catch (e) {
              console.warn(`[project] failed to load scene ${sceneName}:`, e);
            }
          }

          if (!loadedInitialScene) {
            const sceneName = initialSceneName || info.scenes[0] || 'start.txt';
            setCurrentSceneName(sceneName);
            setNodes([]);
            setScriptSource('');
            setDirty(false);
          }
        } catch (e) {
          // Keep the stored path visible so a transient project-load failure does
          // not make the editor forget the project and render a blank workspace.
          console.error('Restore project failed:', e);
          setProjectPath(storedPath);
          setProjectInfo(null);
          setNodes([]);
          setScriptSource('');
          setDirty(false);
        }

        // Load character names for autocomplete
        try {
          const chars = await listCharacters(storedPath);
          setCharactersForAi(chars);
        } catch {
          setCharactersForAi([]);
        }
        void loadCharacterColors(storedPath);

        // Load scene header comments + outgoing scene-jump map for the graph view
        const info = await openProject(storedPath).catch(() => null);
        if (info) {
          setProjectInfo(info);
          void refreshSceneGraph(storedPath, info.scenes);
        }
      } else {
        // No project path yet; keep the editor empty until a project is opened.
        setCurrentSceneName(requestedScene || 'start.txt');
        setNodes([]);
        setScriptSource('');
        setDirty(false);
      }

      setLoading(false);
    };
    init();
  }, [projectId, requestedSceneName, requestedScene, chooseInitialScene, editorCommitCoordinator, loadCharacterColors, refreshSceneGraph, setDirty, setNodes, setScriptSource, setSelectedNode]);

  // ---------------------------------------------------------------------------
  // 同步节点到脚本文本
  // ---------------------------------------------------------------------------
  const syncSceneBackgroundCard = useCallback(async (sceneFile: string, sceneNodes: WebGalNode[]) => {
    if (!projectPath) return;
    try {
      const backgroundAssets = await listAssets(projectPath, 'background');
      const availableBackgrounds = new Set(backgroundAssets.map((asset) => asset.name));
      const backgroundFilenames = extractSceneBackgroundAssets(sceneNodes);
      if (backgroundFilenames.length === 0) return;
      const metadata = await loadAssetMetadata(projectPath, projectId);
      const next = syncSceneCardsFromBackgrounds(
        metadata,
        sceneFile,
        backgroundFilenames,
        availableBackgrounds,
      );
      if (next !== metadata) await saveAssetMetadata(projectPath, next);
    } catch (e) {
      console.warn('[asset] sync scene background card failed:', e);
    }
  }, [projectId, projectPath]);

  // 场景背景卡片同步只在保存时进行（见 handleSave），避免用户逐字输入文件名
  // 时把 t / te / tes 等中间状态都建成卡片。

  // Record that a scene file on disk is exactly what the author saved, so a
  // production rerun asks before overwriting it.
  const markHandSaved = useCallback(async (sceneFile: string) => {
    if (!projectPath) return;
    try {
      const text = await readFileText(await getScenePath(projectPath, sceneFile));
      rememberHandSavedScene(projectPath, sceneFile, text);
    } catch (error) {
      console.warn('[scene] could not record hand-saved scene:', error);
    }
  }, [projectPath]);

  // ---------------------------------------------------------------------------
  // Save
  // ---------------------------------------------------------------------------
  const handleSave = useCallback(async (forWorkflow = false): Promise<boolean> => {
    if (loading) return false;
    if (workflowOwnsProjectRef.current && !forWorkflow) return false;
    const finishSave = editorCommitCoordinator.startSave(currentSceneName);
    if (!finishSave) return false;
    setSaveStatus('saving');
    try {
      let nodesToSave = nodesRef.current.length > 0 ? nodesRef.current : nodes;
      if (showScript) {
        nodesToSave = await parseScene(scriptSource);
        nodesRef.current = nodesToSave;
        setNodes(nodesToSave);
        setSelectedNode(null);
        scriptSourceEditedRef.current = false;
      }
      if (projectPath) {
        // Save to project's game/scene/ directory
        const scenePath = await getScenePath(projectPath, currentSceneName);
        await saveScene(scenePath, nodesToSave);
        await markHandSaved(currentSceneName);
        await syncSceneBackgroundCard(currentSceneName, nodesToSave);
      } else {
        // No project open, prompt user to pick a save location.
        const selected = await saveDialog({
          title: '保存场景文件',
          defaultPath: currentSceneName,
          filters: [{ name: 'WebGAL Scene', extensions: ['txt'] }],
        });
        if (!selected) {
          setSaveStatus('idle');
          return false;
        }
        await saveScene(selected, nodesToSave);
      }
      setDirty(false);
      editorCommitCoordinator.deleteDraft(currentSceneName);
      // Refresh header + scene-graph link entry for the saved scene
      if (projectPath) void refreshSceneGraph(projectPath, projectInfo?.scenes ?? [currentSceneName]);
      // Sync voice cards from the dialogue lines
      if (projectPath) {
        syncSceneVoiceCards(projectPath, currentSceneName).catch((e) =>
          console.warn('[voice] sync voice cards failed:', e),
        );
      }
      updateSceneLinks(currentSceneName, nodesToSave);
      setSaveStatus('saved');
      // Reset status after 2s
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2000);
      return true;
    } catch (e) {
      console.error('Save failed:', e);
      setSaveStatus('error');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setSaveStatus('idle'), 3000);
      return false;
    } finally {
      finishSave();
    }
  }, [
    currentSceneName,
    editorCommitCoordinator,
    loading,
    markHandSaved,
    refreshSceneGraph,
    updateSceneLinks,
    nodes,
    projectInfo?.scenes,
    projectPath,
    scriptSource,
    showScript,
    syncSceneBackgroundCard, nodesRef, setDirty, setNodes, setSaveStatus, setSelectedNode,
  ]);

  const syncPreviewToDraftLine = useCallback(async (nodeIndex: number) => {
    const token = ++draftPreviewTokenRef.current;
    const startDocumentKey = documentKeyRef.current;
    const previewNodes = buildDraftPreviewNodes(nodesRef.current, nodeIndex);
    try {
      const serialized = await serializeScene(previewNodes);
      if (
        draftPreviewTokenRef.current !== token
        || documentKeyRef.current !== startDocumentKey
      ) {
        return;
      }
      setDraftPreviewSource(serialized);
      runtimePreview.previewDraft(serialized);
    } catch {
      // Keep the last valid preview frame if serialization fails.
    }
  }, [nodesRef, runtimePreview]);

  const jumpToNode = useCallback(async (index: number) => {
    recordPosition(currentSceneName, index);
    setPreviewLayout((prev) => (prev === 'hidden' ? preferredDockLayout : prev));
    setPreviewStarted(true);
    if (dirtyRef.current && !autoSaveEnabled) {
      await syncPreviewToDraftLine(index);
      return;
    }
    const scriptChanging = dirtyRef.current;
    if (scriptChanging && !await handleSave()) return;
    runtimePreview.jump(currentSceneName, index + 1, { scriptChanging });
  }, [
    autoSaveEnabled,
    currentSceneName,
    dirtyRef,
    handleSave,
    preferredDockLayout,
    recordPosition,
    runtimePreview,
    syncPreviewToDraftLine,
  ]);

  // Selecting any dialogue or staging row in the center stream updates the
  // right-pane 16:9 live game preview to match that line's runtime state.
  const handleSelectScriptNode = useCallback(
    (node: WebGalNode) => {
      setSelectedNode(node);
      if (!projectPath || workflowOwnsProjectRef.current) return;
      const nodeIndex = nodesRef.current.findIndex((candidate) => candidate.id === node.id);
      if (nodeIndex < 0) return;
      setPreviewStarted(true);
      void (async () => {
        if (dirtyRef.current && !autoSaveEnabled) {
          await syncPreviewToDraftLine(nodeIndex);
          return;
        }
        const needsSave = dirtyRef.current && autoSaveEnabled;
        if (needsSave && !(await handleSave())) return;
        runtimePreview.jump(currentSceneName, nodeIndex + 1, { scriptChanging: needsSave });
      })();
    },
    [
      autoSaveEnabled,
      currentSceneName,
      dirtyRef,
      handleSave,
      nodesRef,
      projectPath,
      runtimePreview,
      setSelectedNode,
      syncPreviewToDraftLine,
    ],
  );

  // Guard navigation that would discard unsaved changes (back to home, window close)
  const guardedNavigate = useCallback((action: () => void) => {
    if (dirty) {
      pendingActionRef.current = action;
      setUnsavedConfirmOpen(true);
    } else {
      action();
    }
  }, [dirty]);

  const handleUnsavedSaveAndLeave = useCallback(async () => {
    const action = pendingActionRef.current;
    if (await handleSave()) {
      pendingActionRef.current = null;
      setUnsavedConfirmOpen(false);
      action?.();
    }
  }, [handleSave]);

  const handleUnsavedDiscard = useCallback(() => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setDirty(false);
    setUnsavedConfirmOpen(false);
    action?.();
  }, [setDirty]);

  const handleUnsavedCancel = useCallback(() => {
    setUnsavedConfirmOpen(false);
    pendingActionRef.current = null;
  }, []);

  // Warn on window/tab close when dirty (web fallback)
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // Intercept Tauri native window close when dirty
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let appWindow: ReturnType<typeof getCurrentWindow>;
    try {
      appWindow = getCurrentWindow();
    } catch {
      return undefined;
    }
    appWindow.onCloseRequested((event) => {
      if (dirtyRef.current) {
        event.preventDefault();
        pendingActionRef.current = () => void appWindow.destroy();
        setUnsavedConfirmOpen(true);
      }
    }).then((fn) => { unlisten = fn; });
    return () => { unlisten?.(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  // Cmd+K / Ctrl+K shortcut for Global Search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const searchInput = document.querySelector<HTMLInputElement>('input[aria-label="全局搜索"]');
        searchInput?.focus();
        searchInput?.select();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Undo/Redo shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (workflowOwnsProjectRef.current) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo]);

  // Clipboard shortcuts (Ctrl+C/X/V)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (workflowOwnsProjectRef.current) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === 'c' && selectedNode) {
          e.preventDefault();
          copyNode(selectedNode.id);
        } else if (key === 'x' && selectedNode) {
          e.preventDefault();
          cutNode(selectedNode.id);
        } else if (key === 'v' && clipboardNode) {
          e.preventDefault();
          const currentIndex = nodes.findIndex((n) => n.id === selectedNode?.id);
          pasteNode(currentIndex >= 0 ? currentIndex : nodes.length);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedNode, clipboardNode, nodes, copyNode, cutNode, pasteNode]);

  // Auto-save: periodic save when dirty.
  // Use refs to avoid recreating the interval on every dirty/handleSave change.
  const handleSaveRef = useRef(handleSave);
  useEffect(() => { handleSaveRef.current = handleSave; }, [handleSave]);

  useEffect(() => {
    if (!autoSaveEnabled || !projectPath) return;
    if (autoSaveRef.current) clearInterval(autoSaveRef.current);
    autoSaveRef.current = setInterval(() => {
      if (dirtyRef.current) {
        handleSaveRef.current();
      }
    }, AUTO_SAVE_INTERVAL_MS);
    return () => {
      if (autoSaveRef.current) clearInterval(autoSaveRef.current);
    };
  }, [autoSaveEnabled, projectPath, dirtyRef]);


  // ---------------------------------------------------------------------------
  // Open project folder
  // ---------------------------------------------------------------------------
  const handleOpenProject = useCallback(async () => {
    const selected = await openDialog({
      title: '选择 WebGAL 项目文件夹',
      directory: true,
    });
    if (!selected) return;

    try {
      const info = await openProject(selected);
      setProjectPath(selected);
      setProjectInfo(info);
      localStorage.setItem(`project-path-${projectId}`, selected);

      // Load start.txt or first available scene
      const sceneName = chooseInitialScene(info.scenes, null);
      const myToken = sceneLoadTokenRef.current + 1;
      sceneLoadTokenRef.current = myToken;
      setCurrentSceneName(sceneName);

      const scenePath = await getScenePath(selected, sceneName);
      try {
        await editorCommitCoordinator.waitForCommit(sceneName);
        const loaded = await loadScene(scenePath);
        const text = await serializeScene(loaded);
        if (sceneLoadTokenRef.current !== myToken) return;
        setNodes(loaded);
        setScriptSource(text);
        setDirty(false);
      } catch {
        // empty scene
        if (sceneLoadTokenRef.current !== myToken) return;
        setNodes([]);
        setScriptSource('');
      }

      // Load character names for autocomplete
      try {
        const chars = await listCharacters(selected);
        setCharactersForAi(chars);
      } catch {
        setCharactersForAi([]);
      }
      void loadCharacterColors(selected);

      void refreshSceneGraph(selected, info.scenes);
    } catch (e) {
      console.error('Open project failed:', e);
    }
  }, [projectId, editorCommitCoordinator, refreshSceneGraph, chooseInitialScene, loadCharacterColors, setDirty, setNodes, setScriptSource]);

  // ---------------------------------------------------------------------------
  // Switch scene within project
  // ---------------------------------------------------------------------------
  const handleSwitchScene = useCallback(async (sceneName: string) => {
    if (!projectPath) return;

    // Stash current unsaved nodes in the in-memory draft cache. A pending AI
    // preview no longer lives in `nodes`, so `dirty` means real user edits.
    if (dirty) {
      editorCommitCoordinator.cacheDraft(currentSceneName, nodes);
    }

    // Guard against out-of-order async results: a fast A→B→A switch must not
    // let B's (slower) load overwrite A's. Only the latest token may commit.
    const myToken = sceneLoadTokenRef.current + 1;
    sceneLoadTokenRef.current = myToken;
    draftPreviewTokenRef.current += 1;
    applyScriptTokenRef.current += 1;
    setDraftPreviewSource(null);
    scriptSourceEditedRef.current = false;
    setCurrentSceneName(sceneName);
    setSceneDocumentReady(false);
    try {
      const scenePath = await getScenePath(projectPath, sceneName);
      await editorCommitCoordinator.waitForCommit(sceneName);
      // Prefer a cached draft over the saved file
      const draft = editorCommitCoordinator.getDraft<WebGalNode[]>(sceneName);
      if (draft) {
        const text = await serializeScene(draft);
        if (sceneLoadTokenRef.current !== myToken) return;
        setNodes(draft);
        setScriptSource(text);
        setSelectedNode(null);
        setDirty(true);
      } else {
        const loaded = await loadScene(scenePath);
        const text = await serializeScene(loaded);
        if (sceneLoadTokenRef.current !== myToken) return;
        setNodes(loaded);
        setScriptSource(text);
        setSelectedNode(null);
        setDirty(false);
      }
    } catch {
      if (sceneLoadTokenRef.current !== myToken) return;
      setNodes([]);
      setScriptSource('');
    } finally {
      if (sceneLoadTokenRef.current === myToken) setSceneDocumentReady(true);
    }
  }, [projectPath, currentSceneName, dirty, editorCommitCoordinator, nodes, setDirty, setNodes, setScriptSource, setSelectedNode]);

  // Stable wrapper for child components (SceneGraph) so they can be memoized —
  // the underlying handleSwitchScene closes over `nodes`/`dirty` and changes
  // on every edit, but the click target only needs the latest implementation.
  const handleSwitchSceneRef = useRef(handleSwitchScene);
  handleSwitchSceneRef.current = handleSwitchScene;
  const stableSwitchScene = useCallback((name: string) => {
    void handleSwitchSceneRef.current(name);
  }, []);

  // Open a scene and start the preview at one node, after saving pending edits.
  const playFromNode = useCallback(async (sceneFile: string, nodeIndex: number) => {
    const scriptChanging = dirtyRef.current || sceneFile !== currentSceneName;
    if (dirtyRef.current && !(await handleSave())) return;
    if (sceneFile !== currentSceneName) await handleSwitchSceneRef.current(sceneFile);
    if (viewMode) {
      const next = new URLSearchParams(searchParams);
      next.delete('view');
      setSearchParams(next, { replace: true });
    }
    recordPosition(sceneFile, nodeIndex);
    setPreviewLayout((prev) => (prev === 'hidden' ? preferredDockLayout : prev));
    setPreviewStarted(true);
    runtimePreview.jump(sceneFile, nodeIndex + 1, { scriptChanging });
  }, [
    currentSceneName,
    dirtyRef,
    handleSave,
    preferredDockLayout,
    recordPosition,
    runtimePreview,
    searchParams,
    setSearchParams,
    viewMode,
  ]);

  // Edit one line of a scene file from the workflow node review.
  const editSceneLine = useCallback(
    async (sceneFile: string, nodeIndex: number, text: string) => {
      await editSceneLineInProject(
        {
          projectPath,
          currentSceneName,
          isCurrentSceneDirty: () => dirtyRef.current,
          saveCurrentScene: handleSave,
          getScenePath,
          loadScene,
          saveScene,
          markHandSaved,
          serializeScene,
          onCurrentSceneUpdated: (next, serialized) => {
            setNodes(next);
            setScriptSource(serialized);
            setDirty(false);
          },
        },
        sceneFile,
        nodeIndex,
        text,
      );
    },
    [
      currentSceneName,
      dirtyRef,
      handleSave,
      markHandSaved,
      projectPath,
      setDirty,
      setNodes,
      setScriptSource,
    ],
  );

  const playTextDemo = useCallback(() => {
    const storyPlan = flow.plan;
    const entryFile = storyPlan?.scenePlans.find(
      (scene) => scene.id === storyPlan.branches.entryScene,
    )?.file ?? storyPlan?.scenes[0];
    if (!entryFile) return;
    const next = new URLSearchParams(searchParams);
    next.delete('view');
    setSearchParams(next, { replace: true });
    void playFromNode(entryFile, 0);
  }, [flow.plan, playFromNode, searchParams, setSearchParams]);

  // ---------------------------------------------------------------------------
  // Create new scene
  // ---------------------------------------------------------------------------
  const handleNewScene = useCallback(async () => {
    if (!projectPath) return;
    setNewSceneOpen(true);
  }, [projectPath]);

  const handleCreateScene = useCallback(async (sceneName: string) => {
    if (!projectPath) throw new Error('项目路径不可用');
    const baseName = sceneName.replace(/\.txt$/i, '');
    await createScene(projectPath, baseName);
    const info = await openProject(projectPath);
    setProjectInfo(info);
    try {
      const metadata = await loadAssetMetadata(projectPath, projectId);
      const index = Object.keys(metadata.sceneCards ?? {}).length + 1;
      const next = ensureSceneCard(metadata, sceneName, index);
      if (next !== metadata) await saveAssetMetadata(projectPath, next);
    } catch (error) {
      console.error('Create scene card failed:', error);
    }
    await handleSwitchScene(sceneName);
  }, [handleSwitchScene, projectId, projectPath]);

  const handleDeleteScene = useCallback(async (sceneName: string) => {
    if (!projectPath) return;
    const ok = await confirmAction({
      title: '删除场景？',
      description: `「${sceneName}」将被删除，此操作不可恢复。`,
      confirmLabel: '删除',
      destructive: true,
    });
    if (!ok) return;
    try {
      const path = await getScenePath(projectPath, sceneName);
      await deleteScene(path);
      // If deleting the current scene, switch to another
      if (sceneName === currentSceneName) {
        const info = await openProject(projectPath);
        const remaining = info.scenes.filter((s) => s !== sceneName);
        if (remaining.length > 0) {
          await handleSwitchScene(remaining[0]);
        }
      }
      void refreshProjectInfo();
    } catch (e) {
      console.error('Delete scene failed:', e);
      toast.error('删除场景失败', { description: describeError(e) });
    }
  }, [projectPath, currentSceneName, handleSwitchScene, refreshProjectInfo, confirmAction]);

  const handleRenameScene = useCallback(async (oldName: string) => {
    if (!projectPath) return;
    const newName = prompt(`重命名 "${oldName}" 为:`, oldName.replace(/\.txt$/, ''));
    if (!newName || newName === oldName) return;
    const finalName = newName.endsWith('.txt') ? newName : `${newName}.txt`;
    try {
      const path = await getScenePath(projectPath, oldName);
      await renameScene(path, finalName);
      void refreshProjectInfo();
      if (oldName === currentSceneName) {
        setCurrentSceneName(finalName);
      }
    } catch (e) {
      console.error('Rename scene failed:', e);
      toast.error('重命名场景失败', { description: describeError(e) });
    }
  }, [projectPath, currentSceneName, refreshProjectInfo]);

  // ---------------------------------------------------------------------------
  // Import / Export / Apply script
  // ---------------------------------------------------------------------------
  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.txt';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const text = await file.text();
      setScriptSource(text);
      const parsed = await parseScene(text);
      setNodes(parsed);
      setSelectedNode(null);
      markDirty();
    };
    input.click();
  }, [markDirty, setNodes, setScriptSource, setSelectedNode]);

  const handleExport = useCallback(async () => {
    try {
      console.log('开始导出场景:', currentSceneName, '节点数:', nodes.length);

      // Ensure filename has .txt extension
      const filename = currentSceneName.endsWith('.txt') ? currentSceneName : `${currentSceneName}.txt`;

      // Let user choose where to save
      const savePath = await saveDialog({
        title: '导出场景',
        defaultPath: filename,
        filters: [{
          name: 'WebGAL 场景文件',
          extensions: ['txt']
        }]
      });

      if (!savePath) {
        console.log('用户取消了导出');
        return;
      }

      console.log('用户选择保存到:', savePath);

      const text = await serializeScene(nodes);
      console.log('序列化完成，文本长度:', text.length);

      // Write to file using Tauri
      await writeFileText(savePath, text);

      console.log('导出成功:', savePath);

      toast.success(`已导出：${filename}`);
    } catch (e) {
      console.error('导出场景失败:', e);
      toast.error('导出场景失败', { description: describeError(e) });
    }
  }, [nodes, currentSceneName]);

  // Apply full-scene WebGAL source edits before returning to the script stream
  // so subsequent saves can never overwrite unapplied source edits.
  const handleApplyScript = useCallback(async (targetMode: 'compact' | 'stream' = 'compact'): Promise<boolean> => {
    const startDocumentKey = documentKeyRef.current;
    const startSource = scriptSource;
    const token = ++applyScriptTokenRef.current;
    try {
      const parsed = await parseScene(startSource);
      if (
        applyScriptTokenRef.current !== token
        || documentKeyRef.current !== startDocumentKey
        || !sourceStateRef.current.showScript
        || sourceStateRef.current.scriptSource !== startSource
      ) {
        return false;
      }
      nodesRef.current = parsed;
      setNodes(parsed);
      setSelectedNode(null);
      scriptSourceEditedRef.current = false;
      setScriptMode(targetMode);
      markDirty();
      return true;
    } catch (error) {
      if (
        applyScriptTokenRef.current === token
        && documentKeyRef.current === startDocumentKey
      ) {
        toast.error('无法应用源码更改', { description: describeError(error) });
      }
      return false;
    }
  }, [scriptSource, markDirty, nodesRef, setNodes, setSelectedNode]);

  const handleReturnFromScriptSource = useCallback(async (targetMode: 'compact' | 'stream' = 'compact') => {
    if (scriptSourceEditedRef.current) {
      await handleApplyScript(targetMode);
      return;
    }
    setScriptMode(targetMode);
  }, [handleApplyScript]);

  const projectName = projectInfo?.config.Game_name || projectPath?.split(/[/\\]/).filter(Boolean).pop() || '未命名项目';

  const reloadAfterSnapshot = useCallback(async () => {
    if (!projectPath) return;
    const token = ++sceneLoadTokenRef.current;
    setSceneDocumentReady(false);
    try {
      const info = await openProject(projectPath);
      const restoredSceneName = info.scenes.includes(currentSceneName)
        ? currentSceneName : (info.scenes[0] ?? 'start.txt');
      const scenePath = await getScenePath(projectPath, restoredSceneName);
      const loaded = await loadScene(scenePath);
      const source = await serializeScene(loaded);
      if (sceneLoadTokenRef.current !== token) return;
      setProjectInfo(info);
      setCurrentSceneName(restoredSceneName);
      nodesRef.current = loaded;
      setNodes(loaded);
      setScriptSource(source);
      editorCommitCoordinator.clearDrafts();
      setDirty(false);
      setSelectedNode(null);
      setAiUploadsRevision((revision) => revision + 1);
      await Promise.all([refreshSceneGraph(projectPath, info.scenes), refreshCharactersForAi()]);
    } finally {
      if (sceneLoadTokenRef.current === token) setSceneDocumentReady(true);
    }
  }, [currentSceneName, editorCommitCoordinator, projectPath, refreshCharactersForAi,
    refreshSceneGraph, setDirty, setNodes, setScriptSource, setSelectedNode, nodesRef]);

  const ensureSaved = useCallback(
    async () => !dirty || handleSave(),
    [dirty, handleSave],
  );

  const {
    open: projectMetadataOpen,
    setOpen: setProjectMetadataOpen,
    metadata: projectMetadata,
    saving: metadataSaving,
    task: exportTask,
    saveMetadata: handleSaveProjectMetadata,
    exportWithMetadata: handleExportProjectWithMetadata,
    retry: handleRetryExportProject,
    openDialog: handleExportProject,
  } = useProjectExport({ projectPath, ensureSaved });

  const {
    open: snapshotManagerOpen,
    setOpen: setSnapshotManagerOpen,
    snapshots,
    busy: snapshotBusy,
    error: snapshotError,
    status: snapshotStatus,
    refresh: refreshSnapshots,
    openManager: handleOpenSnapshotManager,
    create: handleCreateSnapshot,
    restore: handleRestoreSnapshot,
    rename: handleRenameSnapshot,
    remove: handleDeleteSnapshot,
    createExportCandidate: handleCreateExportCandidateSnapshot,
  } = useProjectSnapshots({
    projectPath,
    ensureSaved,
    onRestored: reloadAfterSnapshot,
  });
  const handleOpenRuntime = useCallback(() => changePreviewLayout('large'), [changePreviewLayout]);

  useEffect(() => {
    const action = searchParams.get('action');
    if (!action || loading || !projectPath) return;

    if (action === 'preview') {
      void handleOpenRuntime();
    } else if (action === 'export') {
      handleExportProject();
    } else {
      return;
    }

    const next = new URLSearchParams(searchParams);
    next.delete('action');
    setSearchParams(next, { replace: true });
  }, [
    handleExportProject,
    handleOpenRuntime,
    loading,
    projectPath,
    searchParams,
    setSearchParams,
  ]);

  const readCachedSceneDraft = useCallback(async (sceneFile: string) => {
    const draft = editorCommitCoordinator.getDraft<WebGalNode[]>(sceneFile);
    return draft ? serializeScene(draft) : undefined;
  }, [editorCommitCoordinator]);

  const reconcileCurrentAiScene = useCallback((edit: SceneEdit) => {
    pushHistory(nodesRef.current);
    nodesRef.current = edit.afterNodes;
    dirtyRef.current = false;
    setNodes(edit.afterNodes);
    setScriptSource(edit.afterContent);
    setSelectedNode(null);
    setDirty(false);
    setSaveStatus('saved');
    editorCommitCoordinator.deleteDraft(edit.file);
  }, [
    dirtyRef,
    editorCommitCoordinator,
    nodesRef,
    pushHistory,
    setDirty,
    setNodes,
    setSaveStatus,
    setScriptSource,
    setSelectedNode,
  ]);

  const aiAgent = useAiAgent({
    projectId,
    projectPath,
    documentReady: !loading && sceneDocumentReady,
    uploadsRevision: aiUploadsRevision,
    currentSceneName,
    sceneHeaders,
    nodes,
    selectedNode,
    defaultEditScope: 'scene',
    scriptSource,
    dirty,
    characters: charactersForAi,
    setNodes,
    setScriptSource,
    setDirty,
    setSaveStatus,
    setSelectedNode,
    setShowScript,
    pushHistory,
    onCommitStart: (sceneFiles) => editorCommitCoordinator.beginCommit(sceneFiles),
    onCommitSettled: (applied, sceneFiles) => {
      if (applied) sceneFiles.forEach((scene) => {
        try { sessionStorage.removeItem(`scene-draft-${projectId}-${scene}`); } catch {}
      });
      editorCommitCoordinator.settleCommit(applied);
    },
    readSceneDraft: readCachedSceneDraft,
    reconcileCurrentScene: reconcileCurrentAiScene,
    onScenesChanged: async () => {
      if (!projectPath) return;
      const info = await openProject(projectPath);
      setProjectInfo(info);
      // Refresh the relationship graph for AI edits that touch other scenes'
      // jump/choose nodes.
      void refreshSceneGraph(projectPath, info.scenes);
    },
    onCharactersChanged: refreshCharactersForAi,
  });

  // While an AI change set is pending, if it edits the currently-open scene,
  // render the canvas as a read-only node diff (green added / red deleted /
  // yellow modified) instead of the editable list.
  const aiPreviewEntries = useMemo(() => {
    const set = aiAgent.pendingChangeSet;
    if (!set || set.status !== 'pending') return undefined;
    const sceneEdit = set.edits.find(
      (e): e is SceneEdit => e.kind === 'scene' && e.file === currentSceneName,
    );
    if (!sceneEdit) return undefined;
    return computeFullNodeDiff(sceneEdit.beforeNodes, sceneEdit.afterNodes);
  }, [aiAgent.pendingChangeSet, currentSceneName]);

  const editingAgentBlocked = aiAgent.busy || aiAgent.committing || aiAgent.pendingChangeSet?.status === 'pending';
  editAgentBusyRef.current = Boolean(editingAgentBlocked);
  const prepareWorkflow = async (start: () => Promise<boolean | undefined>) => {
    if (workflowOwnsProjectRef.current || editAgentBusyRef.current) return false;
    workflowOwnsProjectRef.current = true;
    setWorkflowPreparing(true);
    setWorkspaceError(null);
    try {
      if (dirtyRef.current && !(await handleSave(true))) return false;
      for (const scene of projectInfo?.scenes ?? []) {
        const draft = editorCommitCoordinator.getDraft<WebGalNode[]>(scene);
        if (!draft || !projectPath) continue;
        await saveScene(await getScenePath(projectPath, scene), draft);
        await markHandSaved(scene);
        editorCommitCoordinator.deleteDraft(scene);
      }
      await editorCommitCoordinator.beginCommit(projectInfo?.scenes ?? [currentSceneName]);
      return Boolean(await start());
    } catch (err) {
      setWorkspaceError(`准备生产失败：${String(err)}`);
      return false;
    } finally {
      editorCommitCoordinator.settleCommit();
      setWorkflowPreparing(false);
    }
  };

  // Both Agent panels stay mounted. One project writer is admitted at a time,
  // regardless of which panel is visible; production output refreshes the editor.
  const previousWorkflow = useRef<{ project: string | null; key: string; active: boolean } | null>(null);
  const workflowOutputKey = JSON.stringify([
    flow.state.steps.filter((step) => step.status === 'succeeded' && ['character', 'scene', 'assetQueue'].includes(step.id))
      .map((step) => [step.id, step.status, step.attempt, step.finishedAt]),
    flow.assetQueue?.tasks.map((task) => [task.id, task.assetFile]),
  ]);
  const reloadWorkflowRef = useRef(reloadAfterSnapshot);
  reloadWorkflowRef.current = reloadAfterSnapshot;
  const workflowRefreshToken = useRef(0);
  useEffect(() => {
    workflowRefreshToken.current += 1;
    previousWorkflow.current = null;
    setWorkflowRefreshing(false);
    setWorkflowSyncRequired(false);
    setWorkspaceError(null);
  }, [projectPath]);
  useEffect(() => {
    if (loading || flow.loading || !projectPath) return;
    const active = flow.state.runStatus === 'running' || flow.state.runStatus === 'paused';
    const previous = previousWorkflow.current;
    previousWorkflow.current = { project: projectPath, key: workflowOutputKey, active };
    if (!previous || previous.project !== projectPath || (previous.key === workflowOutputKey && !(previous.active && !active))) return;
    if (dirtyRef.current || editAgentBusyRef.current) {
      setWorkflowSyncRequired(true);
      setWorkspaceError('生产结果与未保存的编辑同时存在。请先复制当前草稿，再读取生产结果。');
      return;
    }
    const token = ++workflowRefreshToken.current;
    workflowOwnsProjectRef.current = true;
    setWorkflowRefreshing(true);
    void reloadWorkflowRef.current().catch((err) => {
      if (token === workflowRefreshToken.current) { setWorkflowSyncRequired(true); setWorkspaceError(`生产结果刷新失败：${String(err)}`); }
    }).finally(() => { if (token === workflowRefreshToken.current) setWorkflowRefreshing(false); });
  }, [flow.loading, flow.state.runStatus, loading, projectPath, workflowOutputKey, dirtyRef]);

  const runSetup = async (brief?: string) => {
    if (
      flow.plan &&
      !(await confirmAction({
        title: '重新生成全局企划？',
        description: '此操作将重新生成企划与角色设定。',
        confirmLabel: '重新生成',
      }))
    )
      return false;
    return prepareWorkflow(() => flow.runSetup(brief));
  };
  const runScene = (sceneId: string) => prepareWorkflow(() => flow.runScene(sceneId));
  const runTextDemo = (useLocalFallback?: boolean) =>
    prepareWorkflow(() => flow.runTextDemo(useLocalFallback));
  const workflowController = {
    ...flow,
    start: (stepIds: string[]) => prepareWorkflow(() => flow.start(stepIds)),
    runSetup,
    runScene,
    runTextDemo,
    busy: flow.busy || workflowPreparing || workflowRefreshing,
  };

  const handleAiSend = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    // 1. Handle /workflow command
    if (/^\/workflow(\s|$)/.test(trimmed)) {
      const brief = trimmed.replace(/^\/workflow\s*/, '').trim();
      if (!brief) {
        if (flow.plan) {
          openWorkflowBoard();
          aiAgent.recordWorkflowTurn(
            trimmed,
            '已打开工作流看板。',
          );
        } else {
          aiAgent.recordWorkflowTurn(
            trimmed,
            '请提供故事企划创意。例如：`/workflow 暴雨夜天台磁带悬疑恋爱短篇，4个场景，双人对峙`。',
          );
        }
        return;
      }

      aiAgent.recordWorkflowTurn(
        trimmed,
        `已收到企划指令：“${brief}”。正在启动 Stage 1 全局设定与角色视觉定锚流水线...`,
      );
      void runSetup(brief);
      return;
    }

    // 2. Handle /scene command
    if (/^\/scene(\s|$)/.test(trimmed)) {
      const sceneId = trimmed.replace(/^\/scene\s*/, '').trim();
      if (!sceneId) {
        const availableScenes = flow.plan?.scenePlans?.map((s) => s.id).join(', ') || '暂无';
        aiAgent.recordWorkflowTurn(
          trimmed,
          `请指定场景 ID。当前企划分场：${availableScenes}。例如：\`/scene ${flow.plan?.scenePlans?.[0]?.id || 'opening'}\``,
        );
        return;
      }

      aiAgent.recordWorkflowTurn(trimmed, `正在安排场景【${sceneId}】的 Stage 2 生产流水线...`);
      void runScene(sceneId);
      return;
    }

    // 3. Handle /plan and /help commands
    if (trimmed === '/plan' || trimmed === '/help') {
      if (trimmed === '/help') {
        aiAgent.recordWorkflowTurn(
          trimmed,
          `**Ollaic AI 剧本助手指令指南**：\n\n- \`/workflow <故事企划>\`：启动 Stage 1 立项企划与角色视觉定锚\n- \`/scene <场景ID>\`：生产指定场景（例如 \`/scene ${flow.plan?.scenePlans?.[0]?.id || 'opening'}\`）\n- \`/plan\`：查看当前故事企划与分场概览\n- \`/help\`：显示本指令说明\n\n日常直接输入文字即可编辑当前场景台词、增删角色或调整剧情。`,
        );
      } else {
        const synopsis = flow.plan?.synopsis || '尚未立项';
        const count = flow.plan?.scenePlans?.length ?? 0;
        aiAgent.recordWorkflowTurn(
          trimmed,
          `**当前故事企划**：\n\n${synopsis}\n\n- 包含分场：${count} 场`,
        );
      }
      return;
    }

    // 4. Default: editing agent chat turn
    if (!workflowOwnsProjectRef.current) {
      void aiAgent.sendPrompt(trimmed);
    }
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  if (loading) {
    return (
      <div className="h-full flex items-center justify-center bg-background">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isOverlayView = viewMode === 'worldline' || viewMode === 'workflow';
  const previewOverlayActive =
    previewStarted && (previewLayout === 'large' || previewLayout === 'float');

  return (
    <DndProvider backend={HTML5Backend}>
      <div className="h-full story-shell">
        <OllaicTopBar
          projectId={projectId}
          projectName={projectName}
          onBeforeNavigate={guardedNavigate}
          title="编辑"
          currentFile={currentSceneName}
          scenes={projectInfo?.scenes ?? [currentSceneName]}
          sceneHeaders={sceneHeaders}
          onSelectFile={stableSwitchScene}
          onOpenSceneManager={() => setSceneManagerOpen(true)}
          fileDisabled={workflowOwnsProject}
          onUndo={workflowOwnsProject ? undefined : undo}
          onRedo={workflowOwnsProject ? undefined : redo}
          activeView={viewMode === 'worldline' ? 'worldline' : viewMode === 'workflow' ? 'workflow' : 'editor'}
          onViewChange={(v) => {
            if (v === 'editor') {
              if (viewMode) {
                const next = new URLSearchParams(searchParams);
                next.delete('view');
                setSearchParams(next);
              }
            } else if (v === 'worldline') {
              toggleSceneGraph();
            } else if (v === 'workflow') {
              toggleWorkflowBoard();
            } else if (v === 'assets') {
              guardedNavigate(() => navigate(`/editor/${projectId}/assets`));
            }
          }}
          searchValue={commandSearchQuery}
          onSearchChange={setCommandSearchQuery}
          searchPlaceholder="搜索台词 / 指令..."
          saveStatus={saveStatus}
          isDirty={dirty}
          onSave={workflowOwnsProject ? undefined : () => { void handleSave(); }}
          onRun={() => changePreviewLayout(previewLayout === 'large' ? preferredDockLayout : 'large')}
          previewActive={previewLayout === 'large'}
          onOpenProject={() => { void handleOpenProject(); }}
          onScriptViewChange={(mode) => {
            if (viewMode) {
              const next = new URLSearchParams(searchParams);
              next.delete('view');
              setSearchParams(next);
            }
            if (showScript && mode !== 'script') {
              void handleReturnFromScriptSource(mode);
            } else {
              setScriptMode(mode);
            }
          }}
          onImport={workflowOwnsProject ? undefined : handleImport}
          onExport={() => { void handleExport(); }}
          onSnapshots={() => setSnapshotManagerOpen(true)}
          onToggleScript={() => {
            if (showScript) void handleReturnFromScriptSource('compact');
            else setShowScript(true);
          }}
          scriptMode={showScript}
          autoSave={autoSaveEnabled}
          onAutoSaveChange={setAutoSaveEnabled}
          onPublish={handleExportProject}
          onSettings={() => setAppSettingsOpen(true)}
          agentOpen={agentDock.agentDockVisible}
          agentBusy={aiAgent.busy}
          onToggleAgent={agentDock.toggleAgent}
        />

        <main className="ollaic-workspace flex min-w-0 flex-col">
          {workspaceError && <div role="alert" className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">{workspaceError}{dirty && <button type="button" className="ml-3 underline" onClick={() => { void navigator.clipboard.writeText(scriptSource).catch((err) => setWorkspaceError(`复制草稿失败：${String(err)}`)); }}>复制当前草稿</button>}<button type="button" className="ml-3 underline" onClick={() => { void reloadAfterSnapshot().then(() => { setWorkspaceError(null); setWorkflowSyncRequired(false); }).catch((err) => setWorkspaceError(String(err))); }}>{dirty ? '读取生产结果（放弃当前草稿）' : '重新读取'}</button>{!workflowSyncRequired && <button type="button" className="ml-3 underline" onClick={() => setWorkspaceError(null)}>关闭提示</button>}</div>}
          {isResizingDock && dockDragMoved && (
            <div className="fixed inset-0 z-[100] cursor-row-resize select-none" />
          )}
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {workflowOwnsProject && <div role="status" className="shrink-0 border-b border-primary/15 bg-primary/5 px-4 py-2 text-xs text-muted-foreground">{workflowSyncRequired ? '请先处理上方提示，再继续编辑。' : workflowRefreshing ? '正在同步生产结果…' : '工作流运行期间剧本只读，停止后可编辑。'}</div>}
              <div className={`editor-stage editor-stage-${previewLayout}`}>
                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                  <div
                    className={
                      isOverlayView
                        ? previewOverlayActive
                          ? 'h-0 w-0 overflow-visible'
                          : 'hidden'
                        : 'flex min-h-0 flex-1'
                    }
                  >
                    <div
                      className={isOverlayView ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'}
                      ref={(element) => { element?.toggleAttribute('inert', workflowOwnsProject); }}
                    >
                      {/* Left pane: chapter / scene tree + current scene routes */}
                      <SceneNavigationPane
                        scenes={projectInfo?.scenes ?? [currentSceneName]}
                        currentSceneName={currentSceneName}
                        sceneHeaders={sceneHeaders}
                        sceneLinkMap={sceneLinkMap}
                        disabled={workflowOwnsProject}
                        onSelectScene={stableSwitchScene}
                        onNewScene={() => { void handleNewScene(); }}
                        onOpenSceneManager={() => setSceneManagerOpen(true)}
                      />

                      {/* Center pane: denoised dual-column continuous script stream */}
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        {showScript ? (
                          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-container-lowest">
                            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs">
                              <span className="truncate text-muted-foreground font-mono">WebGAL 源码 · {currentSceneName}</span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => { void handleReturnFromScriptSource('compact'); }}
                                  className="rounded-md border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-surface-container hover:text-foreground transition-colors"
                                >
                                  返回剧本流
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { void handleApplyScript('compact'); }}
                                  className="shrink-0 rounded-md bg-primary px-3 py-1 text-primary-foreground font-semibold"
                                >
                                  应用更改
                                </button>
                              </div>
                            </div>
                            <textarea
                              value={scriptSource}
                              onChange={(event) => {
                                scriptSourceEditedRef.current = true;
                                setScriptSource(event.target.value);
                                markDirty();
                              }}
                              className="min-h-0 w-full flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed focus-ring-inset font-mono-family"
                              spellCheck={false}
                              aria-label="WebGAL 脚本编辑器"
                            />
                          </div>
                        ) : (
                          <ScriptCommandStream
                            displayMode={scriptMode === 'compact' ? 'compact' : 'stream'}
                            nodes={nodes}
                            selectedNode={selectedNode}
                            currentSceneName={currentSceneName}
                            sceneHeaders={sceneHeaders}
                            onSelectNode={handleSelectScriptNode}
                            onInsertNode={insertNode}
                            onDeleteNode={deleteNode}
                            onCopyNode={copyNode}
                            onCutNode={cutNode}
                            onPasteNode={pasteNode}
                            onReorderNodes={reorderNodes}
                            onJumpToIndex={jumpToNode}
                            onCreateUnlockNode={createUnlockNode}
                            onApplyNodeSource={applyNodeSource}
                            clipboardNode={clipboardNode}
                            characterColors={characterColors}
                            characters={charactersForAi}
                            searchQuery={commandSearchQuery}
                            previewEntries={aiPreviewEntries}
                            projectPath={projectPath ?? undefined}
                            revealRequest={revealRequest}
                          />
                        )}
                      </div>
                    </div>

                    {/* Right pane: single persistent RuntimePreviewPanel across all layouts and views */}
                    <WorkspaceRightPane
                      previewOnly={isOverlayView}
                      previewSlot={
                        <>
                          {previewStarted && (
                            <RuntimePreviewPanel
                              preview={runtimePreview}
                              layout={previewLayout}
                              dockLayout={preferredDockLayout}
                              height={bottomDockHeight}
                              sceneName={currentSceneName}
                              activeLineLabel={
                                selectedNodeIndex >= 0
                                  ? `${currentSceneName} · 第 ${selectedNodeIndex + 1} 行`
                                  : undefined
                              }
                              dirty={dirty}
                              onLayoutChange={changePreviewLayout}
                              onSettings={() => setAppSettingsOpen(true)}
                            />
                          )}
                          {previewLayout === 'float' && !isOverlayView && (
                            <div className="flex aspect-video w-full items-center justify-center bg-surface-container-low/60 px-4 text-center text-xs text-muted-foreground">
                              <button
                                type="button"
                                onClick={() => changePreviewLayout('docked')}
                                className="rounded-lg border border-border bg-surface-container-lowest px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-container"
                              >
                                停靠实时画面回右栏
                              </button>
                            </div>
                          )}
                        </>
                      }
                      selectedNode={selectedNode}
                      onUpdateNode={updateSelectedNode}
                      onDeleteNode={deleteSelectedNode}
                      characterNames={charactersForAi.map((character) => character.name)}
                      projectPath={projectPath ?? undefined}
                      characters={charactersForAi}
                      projectId={projectId}
                      scenes={projectInfo?.scenes ?? []}
                      sceneHeaders={sceneHeaders}
                      onOpenMemory={() => guardedNavigate(() => navigate(`/editor/${projectId}/memory`))}
                      onOpenAgent={agentDock.toggleAgent}
                    />
                  </div>
                  {viewMode === 'worldline' && <div className="min-h-0 flex-1" ref={(element) => { element?.toggleAttribute('inert', workflowOwnsProject); }}>
                    <FullScreenWorldline scenes={projectInfo?.scenes ?? [currentSceneName]} currentSceneName={currentSceneName} sceneHeaders={sceneHeaders} sceneLinkMap={sceneLinkMap} nodes={nodes} selectedNode={selectedNode} onSelectNode={setSelectedNode} onOpenScene={stableSwitchScene} onClose={toggleSceneGraph}
                      characterColors={characterColors} onNewScene={handleNewScene} onDeleteScene={handleDeleteScene} onRenameScene={handleRenameScene} onOpenSceneManager={() => setSceneManagerOpen(true)} onDeleteNode={deleteNode} onJumpToIndex={jumpToNode} />
                  </div>}
                  {viewMode === 'workflow' && (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
                      {projectPath ? (
                        <FlowBoardView
                          key={projectPath}
                          projectPath={projectPath}
                          controller={workflowController}
                          blocked={Boolean(editingAgentBlocked || workflowSyncRequired || (dirty && ['running', 'paused'].includes(flow.state.runStatus)))}
                          onClose={toggleWorkflowBoard}
                          onPlayTextDemo={playTextDemo}
                          onPlayFromLine={(sceneFile, nodeIndex) => {
                            void playFromNode(sceneFile, nodeIndex);
                          }}
                          onEditSceneLine={editSceneLine}
                          onInspectorOpenChange={setFlowInspectorOpen}
                          claimSidebarToken={agentDock.claimSidebarToken}
                          onOpenArtifact={(step, plan) => {
                            if (step.kind === 'character' || step.kind === 'asset') {
                              guardedNavigate(() => navigate(`/editor/${projectId}/assets${step.kind === 'character' ? '?tab=character' : ''}`));
                            } else if (step.id === 'scene') {
                              const scene = plan?.scenePlans.find((candidate) => candidate.id === plan.branches.entryScene)?.file ?? plan?.scenes[0];
                              if (scene) stableSwitchScene(scene);
                              const next = new URLSearchParams(searchParams);
                              next.delete('view');
                              setSearchParams(next, { replace: true });
                            }
                          }}
                        />
                      ) : (
                        <p className="p-6 text-sm text-muted-foreground">打开项目后即可查看工作流看板。</p>
                      )}
                    </div>
                  )}
                </div>
                {previewStarted && previewLayout === 'split' && (
                  <div
                    className={`editor-dock-resizer ${isResizingDock && dockDragMoved ? 'is-resizing' : ''}`}
                    onMouseDown={handleDockResizeStart}
                    onDoubleClick={() => {
                      setBottomDockHeight(DEFAULT_BOTTOM_DOCK_HEIGHT);
                      try { localStorage.setItem(DOCK_HEIGHT_STORAGE_KEY, String(DEFAULT_BOTTOM_DOCK_HEIGHT)); } catch {}
                    }}
                    title="按住上下拖动调整预览窗口高度，双击恢复默认"
                  >
                    <div className="editor-dock-resizer-line" />
                  </div>
                )}
              </div>
              {viewMode !== 'worldline' && viewMode !== 'workflow' && previewLayout !== 'large' && (
                <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-border px-4 text-xs text-muted-foreground">
                  {!showScript && <span>{nodes.length} 条指令</span>}
                  <span>{scriptSource.length.toLocaleString()} 字</span>
                  {!showScript && selectedNodeIndex >= 0 && (
                    <span className="ml-auto text-primary">第 {selectedNodeIndex + 1} 条</span>
                  )}
                </footer>
              )}
            </div>
            <aside aria-label="Agent 面板" className={`editor-agent-dock ${agentDock.agentDockVisible ? '' : 'hidden'}`}>
              {/* Clear any previous panel lock; only edit-specific content is inert. */}
              <div
                className="flex min-h-0 flex-1 flex-col"
                ref={(element) => { element?.removeAttribute('inert'); }}
              >
                <AiAssistantPanel
                  embedded
                  disabled={workflowOwnsProject}
                  aiAgent={aiAgent}
                  projectPath={projectPath}
                  sceneHeaders={sceneHeaders}
                  currentSceneName={currentSceneName}
                  selectedNode={selectedNode}
                  selectedNodeIndex={selectedNodeIndex}
                  onClearContext={() => setSelectedNode(null)}
                  onClose={agentDock.closeAgent}
                  pinned={agentDock.pinned}
                  onTogglePinned={agentDock.togglePinned}
                  onInsertSnippet={handleInsertAiSnippet}
                  onDiffSnippet={handleDiffAiSnippet}
                  onOpenSettings={() => setAiSettingsOpen(true)}
                  onOpenMemory={() => guardedNavigate(() => navigate(`/editor/${projectId}/memory`))}
                  onSend={handleAiSend}
                />
              </div>
            </aside>
          </div>
        </main>

        <AiSettingsDialog
          open={aiSettingsOpen}
          onClose={() => setAiSettingsOpen(false)}
        />

        <ProjectMetadataDialog
          open={projectMetadataOpen}
          projectName={projectName}
          initialMetadata={projectMetadata}
          saving={metadataSaving}
          exportTask={exportTask}
          onClose={() => setProjectMetadataOpen(false)}
          onSave={handleSaveProjectMetadata}
          onExport={handleExportProjectWithMetadata}
          onRetryExport={handleRetryExportProject}
        />

        <SnapshotManagerDialog
          open={snapshotManagerOpen}
          snapshots={snapshots}
          busy={snapshotBusy}
          error={snapshotError}
          status={snapshotStatus}
          onClose={() => setSnapshotManagerOpen(false)}
          onRefresh={refreshSnapshots}
          onCreate={handleCreateSnapshot}
          onCreateExportCandidate={handleCreateExportCandidateSnapshot}
          onRestore={handleRestoreSnapshot}
          onRename={handleRenameSnapshot}
          onDelete={handleDeleteSnapshot}
        />

        <SceneManagerPanel
          open={sceneManagerOpen}
          onClose={() => setSceneManagerOpen(false)}
          projectPath={projectPath ?? ''}
          projectInfo={projectInfo}
          currentSceneName={currentSceneName}
          sceneHeaders={sceneHeaders}
          onSwitchScene={stableSwitchScene}
          onHeaderUpdated={handleHeaderUpdated}
          onNewScene={handleNewScene}
          onDeleteScene={handleDeleteScene}
        />

        <NewSceneDialog
          open={newSceneOpen}
          existingScenes={projectInfo?.scenes ?? []}
          onOpenChange={setNewSceneOpen}
          onCreate={handleCreateScene}
        />
        <AppSettingsDialog
          open={appSettingsOpen}
          onClose={() => { setAppSettingsOpen(false); if (previewStarted) runtimePreview.reconnect(); }}
          onApplyRuntimeTemplateDir={(dir) => setRuntimeTemplateDir(dir)}
        />

        {confirmDialog}
        <AlertDialog open={unsavedConfirmOpen} onOpenChange={(open) => { if (!open) handleUnsavedCancel(); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>有未保存的更改</AlertDialogTitle>
              <AlertDialogDescription>
                当前场景有未保存的内容，离开后将会丢失。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={handleUnsavedCancel}>取消</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => { void handleUnsavedSaveAndLeave(); }}
                className="bg-primary text-primary-foreground"
              >
                保存并离开
              </AlertDialogAction>
              <AlertDialogAction
                onClick={handleUnsavedDiscard}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                直接离开
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

      </div>
    </DndProvider>
  );
}

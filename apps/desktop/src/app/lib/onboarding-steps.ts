export type TooltipPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';

export type WorkspaceOnboardingView =
  | 'editor'
  | 'worldline'
  | 'workflow'
  | 'assets'
  | 'assets-character';

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  targetId: string | null;
  fallbackTargetId?: string;
  placement?: TooltipPlacement;
  /** Target workspace view/route that should be shown when this step becomes active. */
  workspaceView?: WorkspaceOnboardingView;
  /** Keep the right-side Agent dock open on desktop widths when highlighting it. */
  ensureAgentOpen?: boolean;
}

export const HOME_ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: 'home-welcome',
    title: '欢迎使用 Ollaic',
    description: '这里是视觉小说创作工作台。接下来将快速介绍项目管理、基础配置与核心创作流程。',
    targetId: null,
  },
  {
    id: 'home-create-project',
    title: '创建或打开项目',
    description: '点击「新建项目」从零开始创作，或通过「打开已有项目」导入本地 WebGAL 工程。',
    targetId: 'home-create-project',
    placement: 'bottom',
  },
  {
    id: 'home-settings',
    title: '配置 AI 服务与运行环境',
    description: '在设置中可配置剧本对话、画面插画与角色配音模型，并安装或检查 WebGAL 运行时引擎。',
    targetId: 'home-settings',
    placement: 'bottom',
  },
  {
    id: 'home-project-shelf',
    title: '管理作品列表',
    description: '所有作品都会集中展示在这里，支持搜索、收藏与快速继续创作。进入项目后，还可继续查看工作区指引。',
    targetId: 'home-project-shelf',
    placement: 'top',
  },
];

export const WORKSPACE_ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: 'workspace-nav',
    title: '切换四大创作视图',
    description: '顶部导航可在「剧本编辑」「场景图」「工作流」与「资源库」之间自由切换，覆盖从立项到素材管理的全流程。',
    targetId: 'workspace-nav',
    placement: 'bottom',
    workspaceView: 'editor',
  },
  {
    id: 'workspace-editor',
    title: '剧本编辑区',
    description: '这里是剧本主舞台，支持剧本视图、指令卡片与脚本源码切换；可直观编辑台词、立绘与分支指令，选中节点可在右侧调整详细属性。',
    targetId: 'workspace-stage',
    placement: 'right',
    workspaceView: 'editor',
  },
  {
    id: 'workspace-worldline',
    title: '场景关系图',
    description: '场景图展示全剧章节、场景跳转与分支脉络，支持缩放浏览、点击节点快速切换场景，也可直接新建或管理场景文件。',
    targetId: 'workspace-stage',
    placement: 'right',
    workspaceView: 'worldline',
  },
  {
    id: 'workspace-workflow',
    title: 'AI 生产工作流',
    description: '工作流分为「立项与角色定锚」与「逐场生产」两阶段，输入故事企划即可自动生成大纲、角色设定、场景脚本与配套素材。',
    targetId: 'workspace-stage',
    placement: 'right',
    workspaceView: 'workflow',
  },
  {
    id: 'workspace-agent',
    title: 'AI 创作助手与工作流指令',
    description: '右侧助手支持自然语言直接修改当前场景，也可通过斜杠指令联动工作流：输入 /workflow 启动立项、/scene 生产指定场景、/plan 查看企划、/help 查看全部指令。',
    targetId: 'workspace-agent-dock',
    fallbackTargetId: 'workspace-agent-toggle',
    placement: 'left',
    workspaceView: 'workflow',
    ensureAgentOpen: true,
  },
  {
    id: 'workspace-assets',
    title: '资源库与素材管理',
    description: '资源库统一管理背景、CG、BGM 与配音等项目素材，支持本地导入、AI 生成与引用追踪，方便在剧本中随时调用。',
    targetId: 'workspace-assets-tabs',
    fallbackTargetId: 'workspace-nav-assets',
    placement: 'bottom',
    workspaceView: 'assets',
  },
  {
    id: 'workspace-characters',
    title: '角色档案与立绘库',
    description: '在角色页可维护人物资料、别名与音色设定，集中管理多套差分立绘与参考图，保持 AI 生成与演出中的角色形象一致。',
    targetId: 'workspace-assets-stage',
    fallbackTargetId: 'workspace-nav-assets',
    placement: 'top',
    workspaceView: 'assets-character',
  },
  {
    id: 'workspace-preview',
    title: '实时运行预览',
    description: '点击顶栏「实时预览」或按 F5，即可在内置 WebGAL 引擎中即时试玩并校验当前场景的演出效果。',
    targetId: 'workspace-preview',
    placement: 'bottom',
  },
  {
    id: 'workspace-publish',
    title: '打包发布与再次查看',
    description: '创作完成后点击「打包发布」导出独立运行包；随时可在「设置 → 常规工程」或「更多 → 操作指引」中重新查看本指引。',
    targetId: 'workspace-publish',
    fallbackTargetId: 'workspace-settings',
    placement: 'bottom',
  },
];

# First-Time User Onboarding Guide Implementation Plan (Issue #67)

> **Status:** Implemented on branch `feat/issue-67-onboarding-guide` (for [Issue #67](https://github.com/Monkey-Rotten-Net-Group/Ollaic_GaLaGame-Maker/issues/67))
>
> This document defines the UX design, technical architecture, file-level implementation plan, test strategy, and rollout considerations for adding a first-launch interactive onboarding tour to the Ollaic desktop application.

---

## 1. Background & Problem Statement

Ollaic's desktop studio currently exposes two major route surfaces and five core functional areas:

1. **Project Home (`/`, `ProjectHome.tsx`)** — Project library, filtering/search, creation (`新建项目`), folder import (`打开已有项目`), appearance toggles, and application settings (`设置`).
2. **Unified Authoring Workspace (`/editor/:projectId`, `StoryEditor.tsx` + `OllaicChrome.tsx`)**:
   - **剧本编辑 (`editor`)** — Node stream / compact script / raw WebGAL source editing + `DetailPanel`.
   - **场景图 (`worldline`)** — `FullScreenWorldline` scene relationship graph and branching.
   - **工作流 (`workflow`)** — `FlowBoardView` two-stage AI production pipeline (`Stage 1` setup & anchor sprites, `Stage 2` per-scene production).
   - **资源库 (`assets`)** — `AssetManager` (backgrounds, CGs, characters/sprites, BGM, voice dubbing).
   - **AI 创作助手 (`AiAssistantPanel.tsx`)** — Right-side conversational editing and `/workflow`, `/scene`, `/plan`, `/help` commands.
   - **实时预览 (`RuntimePreviewPanel.tsx`)** — Embedded WebGAL live preview (`F5`) and standalone export (`打包发布`).

When a new user launches Ollaic for the first time, they land on an empty `ProjectHome` (`暂无项目`), and after creating their first project they are routed directly to `/editor/:projectId?view=workflow` (`ProjectHome.tsx:682`). Without structured first-launch guidance, new users face a steep initial learning curve to understand where to configure AI services / WebGAL runtime and how the workspace modules connect.

### Acceptance Criteria (from Issue #67)

- Automatically present clear interactive onboarding guidance on first launch.
- Support step-by-step navigation: **下一步**, **上一步**, **跳过**, and **关闭**.
- Persist completion/skip state reliably so subsequent launches do not re-prompt.
- Provide a discoverable entry point to replay the onboarding guide when needed.

---

## 2. Codebase Audit & Key Constraints

An audit of `apps/desktop/src/` and `apps/desktop/e2e/` identified five concrete constraints that shape the design:

1. **Two-Route First-Launch Lifecycle (`routes.tsx:3-38`, `ProjectHome.tsx:682`)**
   - On initial app start, only `ProjectHome` (`/`) is mounted; the workspace modules (`OllaicTopBar`, `FlowBoardView`, `ScriptCommandStream`, `AiAssistantPanel`, `RuntimePreviewPanel`) do not exist in the DOM until a project is created or opened.
   - Therefore, a single-screen tour on `/` cannot spotlight workspace controls. Onboarding should be split into two coordinated phases: **Home (`home`)** and **Workspace (`workspace`)**.
2. **Client-Side Preference Persistence (`lib/app-settings.ts`, `ProjectHome.tsx:57-78`, `StoryEditor.tsx:87-99`)**
   - All desktop UI preferences (`webgal-app-settings`, `ollaic:ph-seed-color-v3`, `ollaic_webgal_preview_dock_height`, `webgal-projects`) live in `localStorage`. Rust backend persistence is reserved for privileged filesystem, project data, runtime binaries, and AI credentials (`apps/desktop/AGENTS.md`).
   - Storing onboarding progress in a versioned `localStorage` key (`ollaic-onboarding-v1`) works uniformly across Tauri WebView, Vite web preview, and Playwright E2E tests without requiring new Tauri IPC commands.
3. **Stacking Contexts & Design Token System (`design-system/tokens.css`, `styles/theme.css`)**
   - Both `ProjectHome` and `StoryEditor` use `overflow: hidden` containers and `backdrop-filter` surfaces. Elevating highlighted targets by mutating their `z-index` would fail across isolated stacking contexts.
   - `tokens.css` already defines a semantic z-index scale (`--ol-z-modal: 60`, `--ol-z-modal-nested: 70`, `--ol-z-drag-capture: 100`, `--ol-z-toast: 110`), full light/dark + 4 seed-color palettes (`violet`, `crimson`, `teal`, `amber`), and automatic `prefers-reduced-motion: reduce` zeroing of `--ol-duration-*` tokens (`tokens.css:614-621`).
   - Rendering a portal-mounted SVG spotlight mask at `--ol-z-onboarding: 80` avoids stacking-context breakage, inherits all themes/seeds automatically, and stays below toasts (`110`).
4. **Zero-Bloat Dependency Footprint (`apps/desktop/package.json`)**
   - No third-party tour library (`driver.js`, `react-joyride`, etc.) is installed. Implementing a focused, self-contained spotlight + popover module keeps bundle size minimal, guarantees Radix/accessibility consistency, and avoids CSS conflicts with Tailwind v4.
5. **Existing Unit & E2E Tests Start with Clean `localStorage`**
   - `ProjectHome.test.tsx`, `e2e/home.spec.ts`, `e2e/settings-review.spec.ts`, and `e2e/fixtures/editor.ts` all load `/` or `/editor/alpha` with empty or minimal `localStorage` and immediately click controls or capture screenshots.
   - Any auto-launching modal overlay on fresh `localStorage` must be accounted for cleanly: existing non-onboarding test suites should seed completed onboarding state (modeling a returning user), while dedicated unit and E2E suites test the clean first-launch auto-trigger end to end.

---

## 3. UX Design: Two-Phase Contextual Onboarding

### 3.1 Triggering & Lifecycle Rules

```
First App Launch (no `ollaic-onboarding-v1` in localStorage)
  │
  ▼
Route `/` (ProjectHome)
  ├── Auto-starts Phase 1 (`home`, 4 steps)
  │     ├── User clicks "跳过" or closes (X / Esc)
  │     │     └── Persists `{ home: 'skipped', workspace: 'pending' }`
  │     │         (Home will not re-prompt; workspace tour still runs once on first editor entry)
  │     └── User clicks "完成" on last step
  │           └── Persists `{ home: 'completed', workspace: 'pending' }`
  │
  ▼ (User creates or opens a project)
Route `/editor/:projectId` (StoryEditor, after `loading === false`)
  ├── If `workspace === 'pending'`
  │     └── Auto-starts Phase 2 (`workspace`, 9 steps)
  │           ├── "跳过" / close → `{ workspace: 'skipped' }`
  │           └── "完成"         → `{ workspace: 'completed' }`
  └── Subsequent launches / projects
        └── Both phases are non-pending → never auto-triggers again
```

> **Design Decision — Per-Phase "跳过" Semantics:** Clicking **跳过** (or closing) marks only the current phase as `'skipped'`. Skipping the Home tour suppresses Home auto-start on future launches while still allowing the Workspace tour to run once on first entry into the editor.

### 3.2 Tour Steps & Product Copy

All step copy follows `apps/desktop/src/app/components/AGENTS.md`: concise, factual, task-oriented Chinese copy with no marketing slogans or redundant phrasing.

#### Phase 1: Home Tour (`home`, 4 steps)

| # | Target Anchor (`data-onboarding`) | Fallback | Title | Body |
|---|---|---|---|---|
| 1 | `null` (centered card) | — | 欢迎使用 Ollaic | 这里是视觉小说创作工作台。接下来将快速介绍项目管理、基础配置与核心创作流程。 |
| 2 | `home-create-project` | centered | 创建或打开项目 | 点击「新建项目」从零开始创作，或通过「打开已有项目」导入本地 WebGAL 工程。 |
| 3 | `home-settings` | centered | 配置 AI 服务与运行环境 | 在设置中可配置剧本对话、画面插画与角色配音模型，并安装或检查 WebGAL 运行时引擎。 |
| 4 | `home-project-shelf` | centered | 管理作品列表 | 所有作品都会集中展示在这里，支持搜索、收藏与快速继续创作。进入项目后，还可继续查看工作区指引。 |

#### Phase 2: Workspace Tour (`workspace`, 9 steps with automatic view/route switching)

| # | Auto View / Route | Target Anchor (`data-onboarding`) | Fallback | Title | Body |
|---|---|---|---|---|---|
| 1 | `editor` (`/editor/:id`) | `workspace-nav` | centered | 切换四大创作视图 | 顶部导航可在「剧本编辑」「场景图」「工作流」与「资源库」之间自由切换，覆盖从立项到素材管理的全流程。 |
| 2 | `editor` | `workspace-stage` | centered | 剧本编辑区 | 这里是剧本主舞台，支持剧本视图、指令卡片与脚本源码切换；可直观编辑台词、立绘与分支指令，选中节点可在右侧调整详细属性。 |
| 3 | `worldline` (`?view=worldline`) | `workspace-stage` | centered | 场景关系图 | 场景图展示全剧章节、场景跳转与分支脉络，支持缩放浏览、点击节点快速切换场景，也可直接新建或管理场景文件。 |
| 4 | `workflow` (`?view=workflow`) | `workspace-stage` | centered | AI 生产工作流 | 工作流分为「立项与角色定锚」与「逐场生产」两阶段，输入故事企划即可自动生成大纲、角色设定、场景脚本与配套素材。 |
| 5 | `workflow` (opens Agent dock on desktop) | `workspace-agent-dock` | `workspace-agent-toggle` | AI 创作助手与工作流指令 | 右侧助手支持自然语言直接修改当前场景，也可通过斜杠指令联动工作流：输入 `/workflow` 启动立项、`/scene` 生产指定场景、`/plan` 查看企划、`/help` 查看全部指令。 |
| 6 | `assets` (`/editor/:id/assets`, skipped if dirty) | `workspace-assets-tabs` | `workspace-nav-assets` | 资源库与素材管理 | 资源库统一管理背景、CG、BGM 与配音等项目素材，支持本地导入、AI 生成与引用追踪，方便在剧本中随时调用。 |
| 7 | `assets-character` (`/assets?tab=character`, skipped if dirty) | `workspace-assets-stage` | `workspace-nav-assets` | 角色档案与立绘库 | 在角色页可维护人物资料、别名与音色设定，集中管理多套差分立绘与参考图，保持 AI 生成与演出中的角色形象一致。 |
| 8 | stays on current route (shared topbar) | `workspace-preview` | centered | 实时运行预览 | 点击顶栏「实时预览」或按 F5，即可在内置 WebGAL 引擎中即时试玩并校验当前场景的演出效果。 |
| 9 | stays on current route; finishes back to `/editor/:id` | `workspace-publish` | `workspace-settings` | 打包发布与再次查看 | 创作完成后点击「打包发布」导出独立运行包；随时可在「设置 → 常规工程」或「更多 → 操作指引」中重新查看本指引。 |

### 3.3 Controls, Visual Design & Accessibility

- **Spotlight Scrim**: Fixed full-viewport SVG mask (`fill: rgba(0, 0, 0, 0.56)` in dark mode / `rgba(18, 16, 23, 0.48)` in light mode) with a smoothly rounded rectangular cutout (`padding: 8px`, `rx: 12px`) around the target's `DOMRect`, plus a subtle primary-colored focus ring (`2px solid var(--primary)` with `--ol-shadow-halo`).
- **Step Card (Popover / Centered Modal)**:
  - Surface uses `bg-card text-card-foreground border border-border rounded-xl` and `var(--ol-shadow-floating)`.
  - Header: step title + close icon button (`aria-label="关闭引导"`).
  - Body: concise description text (`text-sm text-muted-foreground leading-relaxed`).
  - Footer:
    - Left: step progress indicator (`1 / 4` + dots for `<= 5` steps, or compact progress bar for `> 5` steps).
    - Right: `跳过` (subtle text button on non-final steps), `上一步` (secondary button, hidden or disabled on step 1), and primary CTA (`下一步` on intermediate steps, `开始创作` / `完成` on the final step).
- **Keyboard & Focus Management**:
  - `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`.
  - Focus automatically moves to the tour card when activated and is trapped within the card (`Tab` / `Shift+Tab`).
  - `Escape` dismisses the tour (treated as `skip`) and restores focus to the previously focused element.
  - Underlying page interactions are blocked while the spotlight scrim is active to prevent colliding modals.
- **Responsive & Motion Safety**:
  - Card width `396px` (`max-width: calc(100vw - 2rem)`), dynamically positioned around the spotlight cutout (`bottom` → `top` → `right` → `left` auto-flip) and clamped inside the viewport with `16px` margin.
  - If a target element is missing, detached, or collapsed (`rect.width === 0 || rect.height === 0`, e.g., narrow mobile viewport or collapsed Agent dock), try `fallbackTargetId`; if still unavailable, render as a centered card without a cutout.
  - All transitions use `var(--ol-duration-base)`, automatically becoming `0ms` under `prefers-reduced-motion: reduce`.

### 3.4 Replay Entry Points

1. **Primary Entry — `AppSettingsDialog` (`常规设置` / `常规工程` tab)**:
   - Add a dedicated **"操作指引"** row at the bottom of the `general` tab (visible in both `mode="home"` and `mode="editor"` when `onReplayOnboarding` is passed).
   - Button label: **「重新查看操作指引」**.
   - Behavior: closes `AppSettingsDialog` and starts the tour for the current screen (`home` on `ProjectHome`, `workspace` on `StoryEditor`). In `ProjectHome`, replaying also resets `workspace` to `'pending'` if the user wants the full flow, or replays the current phase cleanly without forcing unexpected popups later (see Section 7 open decision #2).
2. **Optional Secondary Entry — `OllaicTopBar` (`更多` overflow menu)**:
   - When `onReplayOnboarding` is provided in `StoryEditor`, add a `操作指引` item at the bottom of the `更多` dropdown (`OllaicChrome.tsx:357-372`), keeping the topbar clutter-free.

---

## 4. Technical Architecture & File Plan

Following `AGENTS.md` and `apps/desktop/AGENTS.md`, domain state, geometry math, React effect coordination, and presentation are strictly separated:

### 4.1 Pure Modules (`apps/desktop/src/app/lib/`)

1. **`apps/desktop/src/app/lib/onboarding-state.ts`** (new)
   - Storage key: `const ONBOARDING_STORAGE_KEY = 'ollaic-onboarding-v1';`
   - Types:
     ```ts
     export type OnboardingPhase = 'home' | 'workspace';
     export type OnboardingPhaseStatus = 'pending' | 'completed' | 'skipped';

     export interface OnboardingState {
       version: 1;
       home: OnboardingPhaseStatus;
       workspace: OnboardingPhaseStatus;
       updatedAt: string | null;
     }
     ```
   - Functions:
     - `loadOnboardingState(): OnboardingState` — Parses `localStorage` safely (narrows `unknown`, handles missing/corrupt JSON gracefully). If `localStorage` itself throws (e.g., restricted storage), returns a safe non-blocking suppressed state so the user is never trapped in a loop.
     - `saveOnboardingState(state: OnboardingState): boolean` — Persists to `localStorage`, returns `false` on quota/security error without throwing.
     - `shouldAutoStartOnboarding(phase: OnboardingPhase): boolean` — Checks whether `phase` is `'pending'` (and storage is writable/readable).
     - `completeOnboardingPhase(phase: OnboardingPhase): OnboardingState` — Marks `phase` as `'completed'` and saves.
     - `skipOnboardingPhase(phase: OnboardingPhase): OnboardingState` — Marks only `phase` as `'skipped'` and saves, leaving the other phase untouched.
     - `resetOnboardingPhase(phase?: OnboardingPhase): OnboardingState` — Resets one or both phases to `'pending'`.

2. **`apps/desktop/src/app/lib/onboarding-steps.ts`** (new)
   - Declarative step definitions (`OnboardingStep`):
     ```ts
     export type TooltipPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';

     export interface OnboardingStep {
       id: string;
       title: string;
       description: string;
       targetId: string | null;
       fallbackTargetId?: string;
       placement?: TooltipPlacement;
     }
     ```
   - Exports `HOME_ONBOARDING_STEPS` and `WORKSPACE_ONBOARDING_STEPS`.

3. **`apps/desktop/src/app/lib/onboarding-positioning.ts`** (new)
   - Pure geometry calculations (no DOM queries inside):
     - `computeSpotlightRect(targetRect: Rect, viewport: Size, padding: number): Rect`
     - `computePopoverPosition(targetRect: Rect | null, popoverSize: Size, viewport: Size, preferredPlacement: TooltipPlacement): { top: number; left: number; placement: 'center' | 'top' | 'bottom' | 'left' | 'right' }`
   - Guarantees the popover never overflows viewport bounds (`margin = 16px`), automatically flips when insufficient room exists on the preferred side, and centers cleanly when `targetRect === null`.

### 4.2 Custom Hook (`apps/desktop/src/app/hooks/`)

4. **`apps/desktop/src/app/hooks/useOnboardingTour.ts`** (new)
   - Signature:
     ```ts
     interface UseOnboardingTourOptions {
       phase: OnboardingPhase;
       steps: readonly OnboardingStep[];
       enabled: boolean; // false while page is loading or another modal is open
       onStepChange?: (step: OnboardingStep) => void;
     }
     ```
   - Responsibilities:
     - Auto-starts once per mount when `enabled` becomes `true` and `shouldAutoStartOnboarding(phase)` is `true` (guarded by a `hasCheckedAutoStartRef` so closing another modal later does not re-trigger an already checked session).
     - Manages `isOpen`, `stepIndex`, `currentStep`, `targetRect`.
     - Resolves `[data-onboarding="${step.targetId}"]` (and `fallbackTargetId` if absent or zero-sized).
     - Observes target element & viewport size/scroll via `ResizeObserver` + `window` `resize`/`scroll` events with `requestAnimationFrame` scheduling and full cleanup on step change or unmount (`apps/desktop/src/app/hooks/AGENTS.md`).
     - Exposes `next()`, `prev()`, `skip()`, `complete()`, and `replay()`.
     - Note on replay: when manually replayed, `complete()` / `skip()` still ensures persisted state is finalized (does not accidentally reset unrelated phases back to `'pending'`).

### 4.3 Presentation Component & Styles (`apps/desktop/src/app/components/`)

5. **`apps/desktop/src/app/components/OnboardingTour.tsx`** & **`OnboardingTour.css`** (new)
   - Uses `createPortal(..., document.body)` so it escapes any ancestor `overflow: hidden` or stacking context.
   - Renders:
     - Fixed SVG overlay mask with `<mask>` cutout around `spotlightRect`.
     - Highlight ring `div` positioned over `spotlightRect`.
     - Accessible dialog card (`role="dialog"`, `aria-modal="true"`) measured via `ResizeObserver` / ref and positioned with `computePopoverPosition`.
   - Manages focus trap (`Tab` / `Shift+Tab`), initial focus, `Escape` dismissal, and previous-focus restoration on unmount/close.
   - Uses semantic CSS tokens from `design-system/tokens.css` only (no hard-coded theme colors).

6. **`apps/desktop/design-system/tokens.css`** (edit)
   - Add `--ol-z-onboarding: 80;` in the Z-index scale (between `--ol-z-modal-nested: 70` and `--ol-z-drag-capture: 100`).

### 4.4 Integration Points (Minimal Touches)

7. **`apps/desktop/src/app/components/ProjectHome.tsx`** (edit)
   - Add `data-onboarding` attributes to:
     - `新建项目` button (`home-create-project`)
     - `设置` button (`home-settings`)
     - `<section className="ph-shelf">` (`home-project-shelf`)
   - Initialize `useOnboardingTour`:
     - `enabled: !createOpen && !editingProject && !appSettingsOpen`
   - Pass `onReplayOnboarding={() => { setAppSettingsOpen(false); onboarding.replay(); }}` to `AppSettingsDialog`.
   - Render `<OnboardingTour ... />`.

8. **`apps/desktop/src/app/components/OllaicChrome.tsx`** (edit)
   - Add `data-onboarding` attributes to:
     - `<nav className="ollaic-workspace-navigation">` (`workspace-nav`)
     - `实时预览` button (`workspace-preview`)
     - `打包发布` button (`workspace-publish`)
     - `设置` button (`workspace-settings`)
     - Agent panel toggle button (`workspace-agent-toggle`)
   - Add optional `onReplayOnboarding?: () => void` prop and render an `操作指引` item in the `更多` `DropdownMenuContent`.

9. **`apps/desktop/src/app/components/StoryEditor.tsx`** (edit)
   - Add `data-onboarding` attributes to:
     - `.editor-stage` (`workspace-stage`)
     - `<aside aria-label="Agent 面板">` (`workspace-agent-dock`)
   - Initialize `useOnboardingTour`:
     - `enabled: !loading && !appSettingsOpen && !aiSettingsOpen && !sceneManagerOpen && !snapshotManagerOpen && !projectMetadataOpen && !newSceneOpen && !unsavedConfirmOpen`
   - Pass `onReplayOnboarding` to both `AppSettingsDialog` and `OllaicTopBar`.
   - Render `<OnboardingTour ... />`.

10. **`apps/desktop/src/app/components/AppSettingsDialog.tsx`** (edit)
    - Add optional `onReplayOnboarding?: () => void` prop.
    - Inside `activeTab === 'general'`, when `onReplayOnboarding` is provided, render an **"操作指引"** section with a **「重新查看操作指引」** button that invokes `onReplayOnboarding()`.

---

## 5. Implementation Phases & Milestones

1. **Step 1 — Core State & Geometry Foundation**
   - Implement `onboarding-state.ts`, `onboarding-steps.ts`, `onboarding-positioning.ts` and their unit tests (`onboarding-state.test.ts`, `onboarding-positioning.test.ts`).
2. **Step 2 — Hook & Spotlight Overlay Component**
   - Add `--ol-z-onboarding` token in `tokens.css`.
   - Implement `useOnboardingTour.ts`, `OnboardingTour.tsx`, `OnboardingTour.css`, and unit tests (`useOnboardingTour.test.ts`, `OnboardingTour.test.tsx`).
3. **Step 3 — Home, Workspace & Settings Integration**
   - Add `data-onboarding` anchors and hook integration to `ProjectHome.tsx`, `OllaicChrome.tsx`, `StoryEditor.tsx`, and replay trigger to `AppSettingsDialog.tsx`.
   - Update existing unit tests (`ProjectHome.test.tsx`, `AppSettingsDialog.test.tsx`) to seed completed onboarding where non-onboarding flows are tested, and add targeted auto-trigger + replay assertions.
4. **Step 4 — End-to-End Verification & Documentation**
   - Update existing E2E fixtures (`e2e/fixtures/editor.ts`, `e2e/home.spec.ts`, `e2e/settings-review.spec.ts`) to suppress auto-start in unrelated test cases.
   - Add dedicated `apps/desktop/e2e/onboarding.spec.ts` covering the full first-launch journey, persistence across reload, skip behavior, workspace phase continuation, replay from settings, dark/light themes, and narrow viewports.
   - Update `docs/project/settings.md` and `docs/README.md` once implemented.

---

## 6. Testing & Verification Plan

### 6.1 Unit Tests (Vitest)

- **`onboarding-state.test.ts`**:
  - Returns `pending` for both phases on empty `localStorage`.
  - Handles corrupt JSON / invalid version / partial fields safely without throwing.
  - Handles `localStorage` throwing (`QuotaExceededError` / `SecurityError`) without trapping the user in repeated onboarding.
  - Verifies `completeOnboardingPhase('home')` leaves `workspace: 'pending'`.
  - Verifies `skipOnboardingPhase('home')` marks only `home` as `'skipped'` and leaves `workspace: 'pending'`.
  - Verifies `skipOnboardingPhase('workspace')` marks only `workspace` as `'skipped'`.
- **`onboarding-positioning.test.ts`**:
  - Centers popover when `targetRect` is `null`.
  - Places popover below/above/left/right and auto-flips when near viewport edges.
  - Clamps popover strictly within viewport margins on narrow (`390×844`) viewports.
- **`useOnboardingTour.test.ts` & `OnboardingTour.test.tsx`**:
  - Auto-starts once when `enabled` transitions from `false` to `true` on first launch; does not re-open after completion/skip.
  - Steps forward (`下一步`), backward (`上一步`), finishes (`完成`), and skips (`跳过` / `Escape` / close button).
  - Falls back to `fallbackTargetId` or centered card when target is absent or zero-sized.
  - Cleans up `ResizeObserver`, `resize`/`scroll` listeners, and RAF handles on unmount.
  - Verifies accessible dialog semantics (`role="dialog"`, `aria-modal="true"`, focus handling).
- **`AppSettingsDialog.test.tsx`**:
  - Renders `重新查看操作指引` in `general` tab when `onReplayOnboarding` is provided and invokes it on click.

### 6.2 Browser Journey Tests (`apps/desktop/e2e/onboarding.spec.ts`)

1. **First-launch Home Tour & Reload Persistence**:
   - Open `/` with clean `localStorage` → Home tour opens automatically at step `1 / 4`.
   - Click `下一步` through steps and `上一步` to verify bidirectional navigation.
   - Complete the final step → tour closes; reload `/` → tour does NOT reappear.
2. **Skip Suppresses Current Phase Only**:
   - Open `/` with clean `localStorage` → click `跳过` (or press `Escape`) → Home tour closes.
   - Reload `/` → Home tour does NOT reappear.
   - Navigate to `/editor/alpha` → Workspace tour still auto-triggers once; skipping it prevents re-triggering on reload.
3. **Workspace Phase Auto-Start After Completing Home Tour**:
   - Complete Home tour → enter `/editor/alpha` → Workspace tour auto-starts at `1 / 5` after editor finishes loading → complete → reload `/editor/alpha` → does not reappear.
4. **Replay Entry Point**:
   - With onboarding already completed, open `设置` → `常规设置` / `常规工程` → click `重新查看操作指引` → settings dialog closes and onboarding tour opens immediately at step `1`.
5. **Visual & Responsive Sanity**:
   - Verify no horizontal overflow and popover stays fully inside viewport at `1440×900`, `1100×720`, and `390×844`, in both light and dark modes.

### 6.3 Required Checks Before PR Handoff

Run from repository root using the canonical scripts in `apps/desktop/package.json`:

```powershell
npm --prefix apps/desktop run typecheck
npm --prefix apps/desktop run test
npx --prefix apps/desktop eslint <changed-ts-tsx-files> --max-warnings=0
npm --prefix apps/desktop run build
npm --prefix apps/desktop run e2e:web
```

---

## 7. Confirmed Decisions

1. **Existing Users Upgrading with Existing Projects (`webgal-projects` already populated)**:
   - Treat missing `ollaic-onboarding-v1` as first launch so upgrading users also see the guide once (dismissible in 1 click via `跳过`).
2. **Scope of "跳过" on Home Phase**:
   - Skipping marks only the current phase as `'skipped'`. Skipping the Home tour does not suppress the Workspace tour on first editor entry.
3. **Replay Button Scope in Settings**:
   - Clicking `重新查看操作指引` replays only the current screen's phase (`home` on `ProjectHome`, `workspace` on `StoryEditor`) without mutating the other phase.

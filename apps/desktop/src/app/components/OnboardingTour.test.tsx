import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearActiveOnboardingSession } from '../lib/onboarding-session';
import { loadOnboardingState } from '../lib/onboarding-state';
import type { OnboardingStep } from '../lib/onboarding-steps';
import { useOnboardingTour } from '../hooks/useOnboardingTour';
import { OnboardingTour, OnboardingTourHost } from './OnboardingTour';

const STEPS: readonly OnboardingStep[] = [
  {
    id: 'welcome',
    title: '欢迎使用',
    description: '这是第一步引导说明。',
    targetId: null,
  },
  {
    id: 'create',
    title: '创建项目',
    description: '点击按钮创建你的第一个项目。',
    targetId: 'demo-create',
    placement: 'bottom',
  },
];

function Harness({ enabled = true }: { enabled?: boolean }) {
  const tour = useOnboardingTour({ phase: 'home', steps: STEPS, enabled });
  return (
    <div>
      <button type="button" data-onboarding="demo-create">
        新建项目
      </button>
      <button type="button" onClick={tour.replay}>
        重看指引
      </button>
      <OnboardingTour tour={tour} />
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  clearActiveOnboardingSession();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OnboardingTour', () => {
  it('supports next, previous, and completion interactions', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const dialog = screen.getByRole('dialog', { name: '欢迎使用' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '上一步' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog', { name: '创建项目' })).toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上一步' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '上一步' }));
    expect(screen.getByRole('dialog', { name: '欢迎使用' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '下一步' }));
    await user.click(screen.getByRole('button', { name: '完成' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadOnboardingState().home).toBe('completed');
    expect(loadOnboardingState().workspace).toBe('pending');
  });

  it('dismisses on Escape without leaking the key event and persists skipped status', async () => {
    const user = userEvent.setup();
    const underlyingEscape = vi.fn();
    window.addEventListener('keydown', underlyingEscape);

    render(<Harness />);
    expect(screen.getByRole('dialog', { name: '欢迎使用' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadOnboardingState().home).toBe('skipped');
    expect(underlyingEscape).not.toHaveBeenCalled();

    window.removeEventListener('keydown', underlyingEscape);
  });

  it('allows skipping via button and replaying manually', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: '跳过' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadOnboardingState().home).toBe('skipped');

    await user.click(screen.getByRole('button', { name: '重看指引' }));
    expect(screen.getByRole('dialog', { name: '欢迎使用' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '关闭引导' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('isolates step transitions inside OnboardingTourHost without re-rendering the host page', async () => {
    const user = userEvent.setup();
    let hostRenders = 0;

    function HostPage() {
      hostRenders += 1;
      const [replayToken, setReplayToken] = useState(0);
      return (
        <div>
          <button type="button" data-onboarding="demo-create">
            新建项目
          </button>
          <button type="button" onClick={() => setReplayToken((token) => token + 1)}>
            重看指引
          </button>
          <OnboardingTourHost phase="home" steps={STEPS} enabled replayToken={replayToken} />
        </div>
      );
    }

    render(<HostPage />);
    expect(hostRenders).toBe(1);
    expect(screen.getByRole('dialog', { name: '欢迎使用' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('dialog', { name: '创建项目' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '上一步' }));
    await user.click(screen.getByRole('button', { name: '下一步' }));
    await user.click(screen.getByRole('button', { name: '完成' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(hostRenders).toBe(1);

    await user.click(screen.getByRole('button', { name: '重看指引' }));
    expect(screen.getByRole('dialog', { name: '欢迎使用' })).toBeInTheDocument();
    expect(hostRenders).toBe(2);
  });

  it('pulls Tab focus back inside the card if focus escapes outside', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const externalButton = screen.getByRole('button', { name: '新建项目' });
    externalButton.focus();
    expect(document.activeElement).toBe(externalButton);

    await user.tab();
    expect(screen.getByRole('dialog', { name: '欢迎使用' }).contains(document.activeElement)).toBe(
      true,
    );
  });
});

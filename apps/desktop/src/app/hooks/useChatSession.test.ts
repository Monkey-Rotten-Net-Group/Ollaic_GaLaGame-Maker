import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useChatSession, type ChatMessage } from './useChatSession';

beforeEach(() => {
  localStorage.clear();
});
afterEach(cleanup);

function seedSession(projectId: string, sessionId: string, messages: ChatMessage[]) {
  localStorage.setItem(
    `ai-sessions-${projectId}`,
    JSON.stringify({
      activeId: sessionId,
      sessions: [{ id: sessionId, title: '新对话', createdAt: '1', updatedAt: '1' }],
    }),
  );
  localStorage.setItem(
    `ai-session-${projectId}-${sessionId}`,
    JSON.stringify({ messages, lastUpdatedAt: '1' }),
  );
}

describe('useChatSession', () => {
  it('starts a project with no resident greeting', () => {
    const { result } = renderHook(() => useChatSession('fresh'));
    expect(result.current.messages).toEqual([]);
  });

  it('drops the greeting an earlier version persisted', () => {
    seedSession('legacy', 's1', [
      { id: '1', role: 'assistant', content: '你好，我是故事编辑助手。' },
      { id: 'u-1', role: 'user', content: '把第一句改短' },
    ]);

    const { result } = renderHook(() => useChatSession('legacy'));
    expect(result.current.messages.map((message) => message.id)).toEqual(['u-1']);
  });

  it('persists real turns without writing a greeting back', () => {
    const { result } = renderHook(() => useChatSession('turns'));
    act(() => {
      result.current.setMessages([{ id: 'u-1', role: 'user', content: '改一句' }]);
    });

    expect(result.current.messages.map((message) => message.id)).toEqual(['u-1']);
    const persisted = JSON.parse(
      localStorage.getItem(`ai-session-turns-${result.current.activeId}`) ?? '{}',
    ) as { messages?: ChatMessage[] };
    expect(persisted.messages?.map((message) => message.id)).toEqual(['u-1']);
  });

  it('keeps a session empty again after starting a new one', () => {
    const { result } = renderHook(() => useChatSession('new-session'));
    act(() => {
      result.current.setMessages([{ id: 'u-1', role: 'user', content: '改一句' }]);
    });
    act(() => {
      result.current.newSession();
    });
    expect(result.current.messages).toEqual([]);
  });
});

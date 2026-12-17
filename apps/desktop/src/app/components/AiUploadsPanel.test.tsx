import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AiUploadsButton } from './AiUploadsPanel';

afterEach(cleanup);

function Panel() {
  const [error, setError] = useState<string | null>(null);
  return (
    <AiUploadsButton
      uploads={['a', 'b'].map((id) => ({
        id,
        name: id + '.txt',
        storedName: id + '.txt',
        extension: 'txt',
        size: 1024 * 1024,
        lineCount: 1,
        charCount: 10,
        summary: 'draft',
        importedAt: '123',
      }))}
      attachedIds={[]}
      busy={false}
      error={error}
      onAdd={async ([file]) => {
        setError(file + ' 过大');
        return true;
      }}
      onDismissError={() => setError(null)}
      onAttach={vi.fn()}
      onDetach={vi.fn()}
      onRemove={async () => {}}
      onPreview={async () => null}
    />
  );
}

it('reopens after the file picker closes the popover and shows a dismissible error', async () => {
  const user = userEvent.setup();
  let finish: (files: string[]) => void = () => {
    throw new Error('Picker did not open');
  };
  vi.mocked(open).mockReturnValueOnce(
    new Promise<string[]>((resolve) => {
      finish = resolve;
    }),
  );
  render(<Panel />);
  await user.click(screen.getByRole('button', { name: '附加参考资料' }));
  expect(screen.getByText(/每个不超过 20 MB/)).toBeVisible();
  expect(screen.queryByText(/已用/)).toBeNull();
  await user.click(screen.getByRole('button', { name: '上传新文件' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => finish(['big.txt']));
  expect(await screen.findByRole('alert')).toHaveTextContent('big.txt 过大');
  await user.click(screen.getByRole('button', { name: '关闭错误提示' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

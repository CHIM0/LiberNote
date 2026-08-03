import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentApp } from '../src/content/ContentApp';
import { callRpc } from '../src/platform/rpc';

vi.mock('../src/platform/rpc', () => ({ callRpc: vi.fn() }));

describe('ContentApp', () => {
  beforeEach(() => {
    vi.mocked(callRpc).mockResolvedValue([]);
  });

  it('loads notes and toggles annotation mode', async () => {
    const user = userEvent.setup();
    render(<ContentApp shadowHost={document.createElement('libernote-ui')} />);
    await waitFor(() => expect(callRpc).toHaveBeenCalledWith('notes.list', expect.any(Object)));
    await user.click(screen.getByRole('button', { name: '开启笔记' }));
    expect(screen.getByRole('button', { name: '关闭笔记' })).toBeInTheDocument();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addNewDesignBoardScreens, emptyDesignBoard, type DesignBoardDocument } from '@open-design/contracts';
import { DesignBoard } from '../../../src/components/design-board/DesignBoard';
import { fetchDesignBoard, saveDesignBoard } from '../../../src/providers/boards';
import type { ProjectFile } from '../../../src/types';

vi.mock('../../../src/providers/boards', async (original) => ({
  ...await original<typeof import('../../../src/providers/boards')>(),
  fetchDesignBoard: vi.fn(),
  saveDesignBoard: vi.fn(),
}));

const file = (name: string, kind: ProjectFile['kind'] = 'html'): ProjectFile => ({
  name, path: name, type: 'file', size: 1, mtime: 1, kind, mime: 'text/html',
});
const boardFile = file('main.board.json', 'board');
const pages = [file('a.html'), file('b.html')];

function stubBoard(board: DesignBoardDocument) {
  vi.mocked(fetchDesignBoard).mockResolvedValue({ path: boardFile.name, board, revision: 'r1', skipped: 0 });
}

function renderBoard(props: Partial<Parameters<typeof DesignBoard>[0]> = {}) {
  return render(
    <DesignBoard
      projectId="p"
      file={boardFile}
      files={pages}
      readOnly={false}
      onOpenFile={vi.fn()}
      onRefreshFiles={vi.fn()}
      {...props}
    />,
  );
}

describe('DesignBoard', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    HTMLElement.prototype.setPointerCapture = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    vi.mocked(saveDesignBoard).mockReset().mockImplementation(async (_project, path, board) => (
      { path, board, revision: 'r2', file: boardFile }
    ));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sends one task per selected page, attached to that page', async () => {
    stubBoard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']));
    const onSendTask = vi.fn().mockResolvedValue(true);
    renderBoard({ onSendTask });
    const surface = await screen.findByTestId('board-surface');
    fireEvent.keyDown(surface, { key: 'ф', code: 'KeyA', ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText('What should change on this screen?'), { target: { value: 'Bigger title' } });
    fireEvent.click(screen.getByText('Send to agent'));
    await waitFor(() => expect(onSendTask).toHaveBeenCalledTimes(2));
    expect(onSendTask.mock.calls.map((call) => call[1])).toEqual([['a.html'], ['b.html']]);
    expect(onSendTask.mock.calls[0]![0]).toContain('Bigger title');
  });

  it('puts a page that appears in the project on the board and saves it', async () => {
    stubBoard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html']));
    const { container } = renderBoard();
    await waitFor(() => expect(container.querySelector('[data-file="b.html"]')).toBeTruthy());
    await waitFor(() => expect(saveDesignBoard).toHaveBeenCalled(), { timeout: 2_000 });
  });

  it('never writes when read-only', async () => {
    stubBoard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html']));
    const { container } = renderBoard({ readOnly: true });
    const surface = await screen.findByTestId('board-surface');
    fireEvent.keyDown(surface, { key: 'a', code: 'KeyA', ctrlKey: true });
    fireEvent.keyDown(surface, { key: 'Delete', code: 'Delete' });
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    expect(container.querySelectorAll('[data-board-item]')).toHaveLength(1);
    expect(screen.queryByTestId('board-selection-panel')).toBeNull();
    expect(saveDesignBoard).not.toHaveBeenCalled();
  });

  it('shows an error instead of an empty board when the file is not a board', async () => {
    vi.mocked(fetchDesignBoard).mockRejectedValue(new Error('422'));
    renderBoard();
    expect(await screen.findByText('This board could not be opened')).toBeTruthy();
    expect(saveDesignBoard).not.toHaveBeenCalled();
  });
});

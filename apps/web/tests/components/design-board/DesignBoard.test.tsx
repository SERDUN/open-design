// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDesignBoardFileCard, addNewDesignBoardScreens, emptyDesignBoard, type DesignBoardDocument } from '@open-design/contracts';
import { DesignBoard } from '../../../src/components/design-board/DesignBoard';
import { fetchDesignBoard, saveDesignBoard } from '../../../src/providers/boards';
import type { ProjectFile } from '../../../src/types';

vi.mock('../../../src/providers/boards', async (original) => ({
  ...await original<typeof import('../../../src/providers/boards')>(),
  fetchDesignBoard: vi.fn(),
  saveDesignBoard: vi.fn(),
}));

const written: string[] = [];
vi.mock('../../../src/providers/registry', async (original) => ({
  ...await original<typeof import('../../../src/providers/registry')>(),
  fetchProjectFileText: vi.fn(async () => '<p>page</p>'),
  writeProjectTextFile: vi.fn(async (_project: string, name: string) => {
    written.push(name);
    return { name };
  }),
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

  it('adds a document from the menu and opens it in its own tab', async () => {
    stubBoard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']));
    const onOpenFile = vi.fn();
    renderBoard({ files: [...pages, file('docs/spec.md', 'text'), file('notes.txt', 'text')], onOpenFile });
    fireEvent.click(await screen.findByLabelText('Add to the board'));
    expect(screen.queryByText('notes.txt')).toBeNull();
    fireEvent.click(screen.getByText('docs/spec.md'));
    await waitFor(() => expect(vi.mocked(saveDesignBoard).mock.calls.at(-1)?.[2].items.at(-1)).toMatchObject({ type: 'file', file: 'docs/spec.md' }));
    expect((await screen.findByTitle('docs/spec.md')).getAttribute('sandbox')).toBe('');
    fireEvent.click(screen.getByText('Open'));
    expect(onOpenFile).toHaveBeenCalledWith('docs/spec.md');
  });

  it('links another board and opens it', async () => {
    stubBoard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']));
    const onOpenFile = vi.fn();
    renderBoard({ files: [...pages, file('flows.board.json', 'code')], onOpenFile });
    fireEvent.click(await screen.findByLabelText('Add to the board'));
    fireEvent.click(screen.getByText('flows.board.json'));
    // Added links are selected, so the panel offers to open them.
    fireEvent.click(await screen.findByText('Open'));
    expect(onOpenFile).toHaveBeenCalledWith('flows.board.json');
    await waitFor(() => expect(vi.mocked(saveDesignBoard).mock.calls.at(-1)?.[2].items.at(-1)).toMatchObject({ type: 'link', title: 'flows' }));
  });

  it('asks for a screen from a document and keeps its place on the board', async () => {
    stubBoard(addDesignBoardFileCard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']), 'docs/spec.md'));
    const onSendTask = vi.fn().mockResolvedValue(true);
    const { container } = renderBoard({ files: [...pages, file('docs/spec.md', 'text')], onSendTask });
    await screen.findByTitle('docs/spec.md');
    fireEvent.pointerDown(container.querySelector('[data-file="docs/spec.md"]')!, { button: 0 });
    fireEvent.pointerUp(screen.getByTestId('board-surface'));
    fireEvent.click(screen.getByText('Make a screen'));
    await screen.findByText('The agent is going to make this page');
    expect(onSendTask).toHaveBeenCalledTimes(1);
    expect(onSendTask.mock.calls[0]![0]).toContain('@docs/spec.md');
    expect(onSendTask.mock.calls[0]![0]).toContain('spec.html');
    expect(onSendTask.mock.calls[0]![1]).toEqual(['docs/spec.md']);
  });

  it('tells which connected files and notes go along with a task', async () => {
    const board = addDesignBoardFileCard(addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']), 'docs/spec.md');
    const [a, , spec] = board.items;
    stubBoard({
      ...board,
      items: [...board.items, { type: 'note', id: 'n', x: 0, y: 2000, w: 200, h: 100, color: 'yellow', text: 'Fee first' }],
      connectors: [{ id: 'c1', from: spec!.id, to: a!.id }, { id: 'c2', from: 'n', to: a!.id }],
    });
    const { container } = renderBoard({ files: [...pages, file('docs/spec.md', 'text')], onSendTask: vi.fn() });
    const pick = (name: string) => {
      fireEvent.pointerDown(container.querySelector(`[data-file="${name}"]`)!, { button: 0 });
      fireEvent.pointerUp(screen.getByTestId('board-surface'));
    };
    await screen.findByTestId('board-surface');
    pick('b.html');
    expect(screen.queryByTestId('board-alongside')).toBeNull();
    pick('a.html');
    expect(screen.getByTestId('board-alongside').textContent).toContain('spec.md, notes: 1');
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

  it('shows the page someone came from, and brings it back if it was taken off', async () => {
    const start = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']);
    stubBoard({ ...start, items: start.items.filter((item) => item.type !== 'screen' || item.file !== 'b.html'), hiddenFiles: ['b.html'] });
    const onFocused = vi.fn();
    const { container } = renderBoard({ focusFile: 'b.html', onFocused });
    await waitFor(() => expect(onFocused).toHaveBeenCalled());
    expect(container.querySelector('[data-board-item][data-file="b.html"]')).toBeTruthy();
  });

  it('duplicates a page of the board in one step that one undo takes back for good', async () => {
    const start = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']);
    const background = { type: 'shape' as const, id: 'bg', x: -50, y: -50, w: 5000, h: 2000, shape: 'rectangle' as const, color: 'gray' as const, text: '', textSize: 32 };
    const titled = { ...start, items: [background, ...start.items.map((item) => ({ ...item, title: 'Mine' }))] };
    stubBoard(titled);
    written.length = 0;
    const view = renderBoard();
    fireEvent.click(await screen.findByRole('button', { name: 'Board pages' }));
    fireEvent.click(screen.getByRole('button', { name: /New page/ }));
    await waitFor(() => expect(screen.getByText('Page 1')).toBeTruthy());
    fireEvent.click(screen.getByText('Page 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    const last = () => vi.mocked(saveDesignBoard).mock.lastCall![2];
    await waitFor(() => expect(last().pages.map((page) => page.name)).toEqual(['Page 1', 'Page 2', 'Page 1 (2)']), { timeout: 3000 });
    const copies = last().items.filter((item) => item.page === last().pages[2]!.id);
    expect(written).toEqual(['a-copy.html', 'b-copy.html']);
    expect(copies.map(({ type, x, y }) => ({ type, x, y }))).toEqual(titled.items.map(({ type, x, y }) => ({ type, x, y })));
    expect(copies.filter((item) => item.type === 'screen' && item.title === 'Mine')).toHaveLength(2);

    fireEvent.keyDown(screen.getByTestId('board-surface'), { key: 'z', code: 'KeyZ', ctrlKey: true });
    // The copied files are in the project now, and must not come back by themselves.
    view.rerender(<DesignBoard projectId="p" file={boardFile} files={[...pages, ...written.map((name) => file(name))]} readOnly={false} onOpenFile={vi.fn()} onRefreshFiles={vi.fn()} />);
    await waitFor(() => expect(last().pages).toHaveLength(2), { timeout: 3000 });
    expect(last().items).toHaveLength(3);
    expect(last().hiddenFiles).toEqual(['a-copy.html', 'b-copy.html']);
  });
});

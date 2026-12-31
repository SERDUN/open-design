import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addNewDesignBoardScreens,
  emptyDesignBoard,
  serializeDesignBoard,
  type DesignBoardDocument,
} from '@open-design/contracts';
import { BoardSession } from '../../../src/components/design-board/board-session';
import { BoardRequestError } from '../../../src/providers/boards';

const start = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html']);
const move = (board: DesignBoardDocument, file: string, x: number): DesignBoardDocument => ({
  ...board,
  items: board.items.map((item) => (item.type === 'screen' && item.file === file ? { ...item, x } : item)),
});
const xOf = (board: DesignBoardDocument | null, file: string) => (
  board?.items.find((item) => item.type === 'screen' && item.file === file)?.x
);

/** A daemon with real compare-and-write semantics. */
function fakeDaemon(initial = start) {
  let stored = initial;
  const daemon = {
    failing: false,
    saves: 0,
    get board() { return stored; },
    writeBehindTheBack(change: (board: DesignBoardDocument) => DesignBoardDocument) { stored = change(stored); },
    api: {
      read: async () => ({ board: stored, revision: serializeDesignBoard(stored), skipped: 0 }),
      save: async (board: DesignBoardDocument, revision: string) => {
        if (daemon.failing) throw new BoardRequestError(500);
        if (revision !== serializeDesignBoard(stored)) throw new BoardRequestError(409);
        daemon.saves += 1;
        stored = board;
        return { board, revision: serializeDesignBoard(board) };
      },
    },
  };
  return daemon;
}

describe('BoardSession', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('saves a burst of edits once', async () => {
    const daemon = fakeDaemon();
    const session = new BoardSession(daemon.api);
    await session.refresh();
    session.commit(move(session.getState().board!, 'a.html', 1));
    session.commit(move(session.getState().board!, 'a.html', 2));
    expect(session.getState().saveState).toBe('saving');
    await vi.advanceTimersByTimeAsync(600);
    expect(daemon.saves).toBe(1);
    expect(xOf(daemon.board, 'a.html')).toBe(2);
    expect(session.getState().saveState).toBe('saved');
  });

  it('keeps an outside edit that landed before the save', async () => {
    const daemon = fakeDaemon();
    const session = new BoardSession(daemon.api);
    await session.refresh();
    session.commit(move(session.getState().board!, 'a.html', 11));
    daemon.writeBehindTheBack((board) => move(board, 'b.html', 22));
    await vi.advanceTimersByTimeAsync(600);
    for (const board of [daemon.board, session.getState().board]) {
      expect([xOf(board, 'a.html'), xOf(board, 'b.html')]).toEqual([11, 22]);
    }
  });

  it('undoes and redoes only its own change', async () => {
    const daemon = fakeDaemon();
    const session = new BoardSession(daemon.api);
    await session.refresh();
    const original = xOf(start, 'a.html');
    session.commit(move(session.getState().board!, 'a.html', 11));
    daemon.writeBehindTheBack((board) => move(board, 'b.html', 22));
    await session.refresh();
    session.undo();
    expect([xOf(session.getState().board, 'a.html'), xOf(session.getState().board, 'b.html')]).toEqual([original, 22]);
    expect(session.getState()).toMatchObject({ canUndo: false, canRedo: true });
    session.redo();
    expect(xOf(session.getState().board, 'a.html')).toBe(11);
  });

  it('retries a failed save without losing the edit', async () => {
    const daemon = fakeDaemon();
    const session = new BoardSession(daemon.api);
    await session.refresh();
    daemon.failing = true;
    session.commit(move(session.getState().board!, 'a.html', 11));
    await vi.advanceTimersByTimeAsync(600);
    expect(session.getState().saveState).toBe('error');
    daemon.failing = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.getState().saveState).toBe('saved');
    expect(xOf(daemon.board, 'a.html')).toBe(11);
  });

  it('writes the last edit when the tab closes', async () => {
    const daemon = fakeDaemon();
    const session = new BoardSession(daemon.api);
    await session.refresh();
    session.commit(move(session.getState().board!, 'a.html', 11));
    session.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(xOf(daemon.board, 'a.html')).toBe(11);
  });

  it('reports a board that cannot be read', async () => {
    const session = new BoardSession({
      read: () => Promise.reject(new BoardRequestError(422)),
      save: () => Promise.reject(new Error('must not save')),
    });
    await session.refresh();
    expect(session.getState()).toMatchObject({ status: 'error', board: null });
  });
});

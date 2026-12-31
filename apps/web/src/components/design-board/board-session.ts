import {
  mergeDesignBoards,
  serializeDesignBoard,
  type DesignBoardDocument,
} from '@open-design/contracts';
import { BoardRequestError } from '../../providers/boards';

export interface BoardSessionApi {
  read: () => Promise<{ board: DesignBoardDocument; revision: string; skipped: number }>;
  save: (board: DesignBoardDocument, revision: string) => Promise<{ board: DesignBoardDocument; revision: string }>;
}

export type BoardSaveState = 'saved' | 'saving' | 'error';

export interface BoardSessionState {
  status: 'loading' | 'ready' | 'error';
  board: DesignBoardDocument | null;
  saveState: BoardSaveState;
  skipped: number;
  canUndo: boolean;
  canRedo: boolean;
}

interface HistoryEntry {
  before: DesignBoardDocument;
  after: DesignBoardDocument;
}

const SAVE_DELAY_MS = 500;
const RETRY_DELAY_MS = 5_000;
const MAX_SAVE_ATTEMPTS = 6;
const HISTORY_LIMIT = 100;

function sameBoard(a: DesignBoardDocument, b: DesignBoardDocument): boolean {
  return a === b || serializeDesignBoard(a) === serializeDesignBoard(b);
}

/**
 * One open board: local edits, history, and the conversation with the daemon.
 *
 * The board file has several writers (this tab, another tab, the agent), so the
 * session never overwrites blindly. It remembers the last board both sides
 * agreed on and three-way merges whenever the stored revision moved. All
 * requests run through one queue: a slow read can therefore never land after a
 * newer save and roll it back.
 */
export class BoardSession {
  private state: BoardSessionState = {
    status: 'loading',
    board: null,
    saveState: 'saved',
    skipped: 0,
    canUndo: false,
    canRedo: false,
  };
  private agreed: DesignBoardDocument | null = null;
  private revision = '';
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private disposed = false;

  constructor(private readonly api: BoardSessionApi) {}

  getState = (): BoardSessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private patch(patch: Partial<BoardSessionState>): void {
    this.state = {
      ...this.state,
      ...patch,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
    for (const listener of this.listeners) listener();
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Read the stored board and fold it into whatever is being edited here. */
  refresh = (): Promise<void> => this.enqueue(async () => {
    if (this.disposed) return;
    try {
      await this.pull();
      if (this.isDirty()) this.scheduleSave();
    } catch {
      // A failed background refresh must not take a working board away.
      if (this.state.status !== 'ready') this.patch({ status: 'error' });
    }
  });

  private async pull(): Promise<void> {
    const stored = await this.api.read();
    if (this.agreed && stored.revision === this.revision) return;
    const board = this.agreed && this.state.board
      ? mergeDesignBoards(this.agreed, this.state.board, stored.board)
      : stored.board;
    this.agreed = stored.board;
    this.revision = stored.revision;
    this.patch({ status: 'ready', board, skipped: stored.skipped });
  }

  private isDirty(): boolean {
    return Boolean(this.agreed && this.state.board && !sameBoard(this.agreed, this.state.board));
  }

  commit = (board: DesignBoardDocument, options: { undoable?: boolean } = {}): void => {
    const before = this.state.board;
    if (!before || this.state.status !== 'ready' || sameBoard(before, board)) return;
    if (options.undoable !== false) {
      this.undoStack = [...this.undoStack, { before, after: board }].slice(-HISTORY_LIMIT);
      this.redoStack = [];
    }
    this.apply(board);
  };

  /**
   * History entries are changes, not snapshots. Undo takes one change back on
   * top of the CURRENT board, so work that arrived since (from the agent or
   * another tab) stays.
   */
  undo = (): void => {
    const entry = this.undoStack.pop();
    if (!entry || !this.state.board) return;
    this.redoStack.push(entry);
    this.apply(mergeDesignBoards(entry.after, entry.before, this.state.board));
  };

  redo = (): void => {
    const entry = this.redoStack.pop();
    if (!entry || !this.state.board) return;
    this.undoStack.push(entry);
    this.apply(mergeDesignBoards(entry.before, entry.after, this.state.board));
  };

  private apply(board: DesignBoardDocument): void {
    this.patch({ board, saveState: 'saving' });
    this.scheduleSave();
  }

  private scheduleSave(delay = SAVE_DELAY_MS): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
  }

  /** Save now. Resolves once the queue has dealt with every pending edit. */
  flush = (): Promise<void> => this.enqueue(async () => {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      for (let attempt = 0; this.isDirty(); attempt += 1) {
        if (attempt >= MAX_SAVE_ATTEMPTS) throw new Error('the board keeps changing');
        const board = this.state.board!;
        try {
          const saved = await this.api.save(board, this.revision);
          this.agreed = saved.board;
          this.revision = saved.revision;
        } catch (error) {
          if (!(error instanceof BoardRequestError) || error.status !== 409) throw error;
          await this.pull();
        }
      }
      if (this.state.saveState !== 'saved') this.patch({ saveState: 'saved' });
    } catch {
      this.patch({ saveState: 'error' });
      if (!this.disposed) this.scheduleSave(RETRY_DELAY_MS);
    }
  });

  /** Closing the tab still writes the last edit. */
  dispose = (): void => {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.listeners.clear();
    if (this.isDirty()) void this.flush();
    this.disposed = true;
  };
}

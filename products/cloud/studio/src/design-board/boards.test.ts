import { describe, expect, it } from 'vitest';
import {
  addDesignBoardScreen,
  addNewDesignBoardScreens,
  designBoardVariantFiles,
  emptyDesignBoard,
  mergeDesignBoards,
  parseDesignBoard,
  removeDesignBoardItems,
  renameDesignBoardFile,
  serializeDesignBoard,
  type DesignBoardDocument,
  type DesignBoardScreen,
} from '../../../shared/design-board';

function screen(board: DesignBoardDocument, file: string): DesignBoardScreen {
  const found = board.items.find((item) => item.type === 'screen' && item.file === file);
  if (!found || found.type !== 'screen') throw new Error(`missing ${file}`);
  return found;
}

function move(board: DesignBoardDocument, file: string, x: number): DesignBoardDocument {
  return { ...board, items: board.items.map((item) => (item.type === 'screen' && item.file === file ? { ...item, x } : item)) };
}

const two = addNewDesignBoardScreens(emptyDesignBoard(), ['b.html', 'a.html']);

describe('design board parsing', () => {
  it('round-trips and rejects anything that is not a board', () => {
    expect(parseDesignBoard(JSON.parse(serializeDesignBoard(two)))).toEqual({ board: two, skipped: 0 });
    expect(() => parseDesignBoard({ items: [] })).toThrow(/schema/);
    expect(() => parseDesignBoard([])).toThrow(/object/);
  });

  it('skips malformed entries, traversal paths and dangling references', () => {
    const { board, skipped } = parseDesignBoard({
      ...two,
      items: [
        ...two.items,
        { type: 'screen', id: 'evil', file: '../../etc/x.html', x: 0, y: 0, w: 100, h: 100 },
        { type: 'screen', id: 'abs', file: '/x.html', x: 0, y: 0, w: 100, h: 100 },
        { type: 'note', id: 'nan', x: 'a', y: 0, w: 100, h: 100 },
      ],
      groups: [{ id: 'empty', title: 'Nobody' }],
      connectors: [{ id: 'c', from: two.items[0]!.id, to: 'gone' }],
    });
    expect(skipped).toBe(3);
    expect(board).toEqual(two);
  });
});

describe('design board placement', () => {
  it('adds new pages in name order without overlaps', () => {
    const files = Array.from({ length: 12 }, (_, index) => `s${index + 1}.html`);
    const board = addNewDesignBoardScreens(emptyDesignBoard(), files);
    expect(board.items.map((item) => (item.type === 'screen' ? item.file : ''))).toEqual(files);
    for (const a of board.items) {
      for (const b of board.items) {
        if (a.id === b.id) continue;
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    }
  });

  it('puts variants under their source with the same size', () => {
    const base = addDesignBoardScreen(two, 'm/home.html', { frame: 'phone', x: 50, y: 5000 });
    const files = designBoardVariantFiles('m/home.html', 2, ['m/home.html', 'm/home-variant-1.html']);
    expect(files).toEqual(['m/home-variant-2.html', 'm/home-variant-3.html']);
    const next = addNewDesignBoardScreens(base, files);
    const [source, first, second] = ['m/home.html', ...files].map((file) => screen(next, file));
    expect(first).toMatchObject({ x: source!.x, w: source!.w, h: source!.h, frame: 'phone' });
    expect(first!.y).toBeGreaterThan(source!.y + source!.h);
    expect(second!.y).toBe(first!.y);
    expect(second!.x).toBeGreaterThan(first!.x);
  });

  it('does not bring back a page the user removed until it is added by hand', () => {
    const removed = removeDesignBoardItems(two, new Set([screen(two, 'a.html').id]));
    expect(addNewDesignBoardScreens(removed, ['a.html', 'b.html'])).toBe(removed);
    expect(addDesignBoardScreen(removed, 'a.html').hiddenFiles).toEqual([]);
  });

  it('keeps the place of a renamed page', () => {
    const moved = move(two, 'a.html', 777);
    const renamed = renameDesignBoardFile(moved, 'a.html', 'start.html');
    expect(screen(renamed, 'start.html').x).toBe(777);
    expect(renamed.items).toHaveLength(2);
  });
});

describe('design board merge', () => {
  it('keeps both sides when they touch different items', () => {
    const merged = mergeDesignBoards(two, move(two, 'a.html', 11), move(two, 'b.html', 22));
    expect(screen(merged, 'a.html').x).toBe(11);
    expect(screen(merged, 'b.html').x).toBe(22);
  });

  it('merges different fields of one item and lets mine win on the same field', () => {
    const theirs = { ...two, items: two.items.map((item) => ({ ...item, x: 5, y: 9 })) };
    const merged = mergeDesignBoards(two, move(two, 'a.html', 11), theirs);
    expect(screen(merged, 'a.html')).toMatchObject({ x: 11, y: 9 });
  });

  it('keeps one copy when both sides auto-add the same page', () => {
    const mine = addDesignBoardScreen(two, 'c.html');
    expect(mergeDesignBoards(two, mine, addDesignBoardScreen(two, 'c.html')).items).toHaveLength(3);
  });

  it('honours a delete unless the other side changed that item', () => {
    const removed = removeDesignBoardItems(two, new Set([screen(two, 'a.html').id]));
    expect(mergeDesignBoards(two, removed, move(two, 'b.html', 3)).items).toHaveLength(1);
    expect(mergeDesignBoards(two, removed, move(two, 'a.html', 3)).items).toHaveLength(2);
  });

  it('undoes one change without reverting a later one', () => {
    const after = move(two, 'a.html', 100);
    const current = move(after, 'b.html', 200);
    const undone = mergeDesignBoards(after, two, current);
    expect(screen(undone, 'a.html').x).toBe(screen(two, 'a.html').x);
    expect(screen(undone, 'b.html').x).toBe(200);
  });

  it('reads shapes, keeps thin ones and drops what a line cannot have', () => {
    const { board, skipped } = parseDesignBoard({
      ...emptyDesignBoard(),
      items: [
        { type: 'shape', id: 'line', x: 0, y: 0, w: 200, h: 0, shape: 'line', text: 'no', rising: true, color: 'neon' },
        { type: 'shape', id: 'box', x: 0, y: 0, w: 20, h: 10, shape: 'rectangle', text: 'Start', rising: true },
        { type: 'shape', id: 'odd', x: 0, y: 0, w: 20, h: 10, shape: 'star' },
      ],
    });
    expect(skipped).toBe(1);
    expect(board.items).toMatchObject([
      { id: 'line', h: 1, text: '', color: 'none', rising: true },
      { id: 'box', w: 20, h: 10, text: 'Start', textSize: 32 },
    ]);
    expect(board.items[1]).not.toHaveProperty('rising');
  });
});

import { describe, expect, it } from 'vitest';
import {
  addDesignBoardPage,
  freeDesignBoardSpot,
  designBoardPageView,
  moveToDesignBoardPage,
  removeDesignBoardPage,
  addDesignBoardFileCard,
  addDesignBoardLink,
  homeDesignBoard,
  addDesignBoardScreen,
  addNewDesignBoardScreens,
  awaitDesignBoardScreen,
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

  it('puts documents and sketches left of the pages, one under another', () => {
    const board = ['spec.md', 'flow.sketch.json'].reduce((next, file) => addDesignBoardFileCard(next, file), two);
    const [spec, flow] = board.items.slice(-2);
    const left = Math.min(...two.items.map((item) => item.x));
    expect(spec).toMatchObject({ type: 'file', file: 'spec.md' });
    expect(spec!.x + spec!.w).toBeLessThan(left);
    expect(flow).toMatchObject({ x: spec!.x, type: 'file' });
    expect(flow!.y).toBeGreaterThan(spec!.y + spec!.h);
    expect(addDesignBoardFileCard(board, 'spec.md')).toBe(board);
    expect(parseDesignBoard(JSON.parse(serializeDesignBoard(board)))).toEqual({ board, skipped: 0 });
  });

  it('keeps a place for a page being made, and fills it when the page comes', () => {
    const board = addDesignBoardFileCard(two, 'spec.md');
    const spec = board.items.at(-1)!;
    const waiting = awaitDesignBoardScreen(board, 'spec.html', [spec]);
    const place = screen(waiting, 'spec.html');
    expect(place).toMatchObject({ awaited: true });
    expect(waiting.connectors).toMatchObject([{ from: spec.id, to: place.id }]);
    // Below the two pages in the row, which is nearer than past their end.
    expect(place.y).toBeGreaterThan(spec.y);
    expect(addNewDesignBoardScreens(waiting, ['a.html', 'b.html'])).toBe(waiting);
    const arrived = screen(addNewDesignBoardScreens({ ...waiting, autoAdd: false }, ['spec.html']), 'spec.html');
    expect(arrived).toEqual({ ...place, awaited: undefined });
    expect(removeDesignBoardItems(waiting, new Set([place.id])).hiddenFiles).toEqual([]);
  });

  it('leads to boards and projects, one link each, and follows a renamed board', () => {
    const once = addDesignBoardLink(addDesignBoardLink(two, { board: 'flows/pay.board.json' }, 'Pay'), { project: 'kit-1' }, 'Kit');
    expect(once.items.slice(-2)).toMatchObject([{ type: 'link', board: 'flows/pay.board.json' }, { type: 'link', project: 'kit-1', title: 'Kit' }]);
    expect(addDesignBoardLink(once, { project: 'kit-1' }, 'Again')).toBe(once);
    expect(parseDesignBoard(JSON.parse(serializeDesignBoard(once)))).toEqual({ board: once, skipped: 0 });
    expect(renameDesignBoardFile(once, 'flows/pay.board.json', 'pay.board.json').items.at(-2)).toMatchObject({ board: 'pay.board.json' });
    for (const to of [{ board: 'a.html' }, { board: '../x.board.json' }, { project: '../x' }, { project: '' }]) {
      expect(() => addDesignBoardLink(two, to, 'x')).toThrow();
    }
  });

  it('opens a project on its main board', () => {
    expect(homeDesignBoard(['a.html', 'b.board.json', 'main.board.json'])).toBe('main.board.json');
    expect(homeDesignBoard(['z.board.json', 'b.board.json'])).toBe('b.board.json');
    expect(homeDesignBoard(['a.html'])).toBeNull();
  });

  it('takes no other files and no paths outside the project as cards', () => {
    for (const file of ['a.html', 'notes.txt', '../spec.md', '/spec.md', 'main.board.json']) {
      expect(() => addDesignBoardFileCard(two, file)).toThrow();
    }
  });

  it('keeps a renamed document in place, and forgets one that was removed', () => {
    const board = addDesignBoardFileCard(two, 'spec.md', { x: 5, y: 7 });
    expect(renameDesignBoardFile(board, 'spec.md', 'docs/brief.md').items.at(-1)).toMatchObject({ x: 5, y: 7, file: 'docs/brief.md' });
    expect(renameDesignBoardFile(board, 'spec.md', 'spec.html')).toBe(board);
    expect(removeDesignBoardItems(board, new Set([board.items.at(-1)!.id])).hiddenFiles).toEqual([]);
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

  it('lets a page sit on a drawn background, but not on words', () => {
    const at = { id: 'x', x: 0, y: 0, w: 900, h: 900, color: 'gray' as const, text: '', textSize: 32, type: 'shape' as const };
    const start = { x: 10, y: 10, w: 100, h: 100 };
    expect(freeDesignBoardSpot([{ ...at, shape: 'rectangle' }], start)).toEqual({ x: 10, y: 10 });
    expect(freeDesignBoardSpot([{ ...at, shape: 'text' }], start).x).toBeGreaterThan(900);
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

  describe('pages', () => {
    const paged = addDesignBoardPage(two, { id: 'p2', name: 'Flows' }, 'Page 1');
    const first = paged.pages[0]!.id;

    it('turns what was there into the first page', () => {
      expect(paged.pages.map((page) => page.name)).toEqual(['Page 1', 'Flows']);
      expect(paged.items.every((item) => item.page === first)).toBe(true);
      expect(designBoardPageView(paged, 'p2').items).toEqual([]);
      expect(designBoardPageView(paged, 'gone').items).toHaveLength(2);
    });

    it('places a new file next to its neighbours on their page only', () => {
      const moved = moveToDesignBoardPage(paged, new Set([screen(paged, 'a.html').id]), 'p2');
      const variant = addDesignBoardScreen(moved, 'a-variant-1.html');
      expect(screen(variant, 'a-variant-1.html').page).toBe('p2');
      expect(screen(addDesignBoardScreen(paged, 'c.html', { page: 'p2' }), 'c.html')).toMatchObject({ page: 'p2', x: 0, y: 0 });
    });

    it('drops arrows and groups that a move tears apart', () => {
      const [a, b] = [screen(paged, 'a.html').id, screen(paged, 'b.html').id];
      const linked = { ...paged, connectors: [{ id: 'c', from: a, to: b }] };
      expect(moveToDesignBoardPage(linked, new Set([a]), 'p2').connectors).toEqual([]);
      expect(moveToDesignBoardPage(linked, new Set([a, b]), 'p2').connectors).toHaveLength(1);
    });

    it('lets one member leave a group without taking the group apart', () => {
      const three = addDesignBoardScreen(paged, 'c.html');
      const grouped = { ...three, groups: [{ id: 'g', title: '' }], items: three.items.map((item) => ({ ...item, groupId: 'g' })) };
      const moved = moveToDesignBoardPage(grouped, new Set([screen(grouped, 'a.html').id]), 'p2');
      expect(moved.items.map((item) => item.groupId)).toEqual([undefined, 'g', 'g']);
      const all = moveToDesignBoardPage(grouped, new Set(grouped.items.map((item) => item.id)), 'p2');
      expect(all.items.every((item) => item.groupId === 'g' && item.page === 'p2')).toBe(true);
    });

    it('removes a page with its items, never the last page, and undo brings all of it back', () => {
      const removed = removeDesignBoardPage(paged, first);
      expect(removed).toMatchObject({ pages: [{ id: 'p2' }], items: [], hiddenFiles: ['a.html', 'b.html'] });
      expect(removeDesignBoardPage(removed, 'p2')).toBe(removed);
      expect(mergeDesignBoards(removed, paged, removed)).toEqual(paged);
    });

    it('keeps an item added by someone who did not know about the pages', () => {
      const theirs = addDesignBoardScreen(two, 'c.html');
      const merged = mergeDesignBoards(two, paged, theirs);
      expect(screen(merged, 'c.html').page).toBe(first);
    });
  });

  it('keeps arrows and freehand lines, and refuses anything else in a path', () => {
    const shape = (id: string, more: object) => ({ type: 'shape', id, x: 0, y: 0, w: 10, h: 10, text: 'no', ...more });
    const { board, skipped } = parseDesignBoard({
      ...emptyDesignBoard(),
      items: [
        shape('a', { shape: 'line', arrow: 'start' }),
        shape('b', { shape: 'path', path: 'M 0 0 L 500.5 1000 C 1 2 3 4 5 6' }),
        shape('c', { shape: 'path', path: 'M 0 0 L 1 1" onload="x' }),
        shape('d', { shape: 'path' }),
        shape('e', { shape: 'rectangle', arrow: 'end' }),
      ],
    });
    expect(skipped).toBe(2);
    expect(board.items).toMatchObject([{ arrow: 'start', text: '' }, { path: 'M 0 0 L 500.5 1000 C 1 2 3 4 5 6', text: '' }, { id: 'e' }]);
    expect(board.items[2]).not.toHaveProperty('arrow');
  });
});

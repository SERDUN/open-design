import { describe, expect, it } from 'vitest';
import { isDesignBoardPath, addNewDesignBoardScreens, emptyDesignBoard, type DesignBoardScreen } from '@open-design/contracts';
import { arrowSide, drawnPath, scalePath,
  drawnBox,
  alignItems,
  chooseLiveScreens,
  connectorLine,
  distributeItems,
  expandToGroups,
  fitViewport,
  outerRect,
  reorderItems,
  snapMove,
  toWorld,
  zoomAt,
} from '../../../src/components/design-board/board-geometry';

const board = addNewDesignBoardScreens(emptyDesignBoard(), Array.from({ length: 20 }, (_, i) => `p${i}.html`));
const screens = board.items as DesignBoardScreen[];

describe('board geometry', () => {
  it('keeps the point under the cursor while zooming', () => {
    const viewport = { x: 30, y: -20, zoom: 0.5 };
    const anchor = { x: 200, y: 120 };
    const before = toWorld(anchor, viewport);
    const after = toWorld(anchor, zoomAt(viewport, anchor, 1.3));
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('fits everything into the view', () => {
    const rect = { x: -500, y: 100, w: 4000, h: 1000 };
    const viewport = fitViewport(rect, { w: 1000, h: 800 });
    expect(rect.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(0);
    expect((rect.x + rect.w) * viewport.zoom + viewport.x).toBeLessThanOrEqual(1000);
  });

  it('ends arrows at the edges, not the centres', () => {
    const line = connectorLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 0, w: 100, h: 100 });
    expect(line).toMatchObject({ start: { x: 112, y: 50 }, end: { x: 388, y: 50 } });
  });

  it('selects whole groups', () => {
    const grouped = { ...board, items: board.items.map((item, i) => (i < 3 ? { ...item, groupId: 'g' } : item)) };
    expect(expandToGroups(grouped, new Set([screens[0]!.id])).size).toBe(3);
  });

  it('caps live pages, pictures the rest, and keeps the pinned one', () => {
    const view = { x: -10_000, y: -10_000, w: 40_000, h: 40_000 };
    const first = chooseLiveScreens({ screens, view, captured: new Set(), pinned: new Set(), max: 8 });
    expect(first.size).toBe(8);
    const second = chooseLiveScreens({ screens, view, captured: first, pinned: new Set([[...first][0]!]), max: 8 });
    expect([...second].filter((id) => first.has(id))).toEqual([[...first][0]]);
    expect(chooseLiveScreens({ screens: screens.slice(0, 8), view: { x: 1e6, y: 0, w: 1, h: 1 }, captured: new Set(), pinned: new Set(), max: 8 }).size).toBe(8);
  });

  const three = {
    ...board,
    items: [
      { ...screens[0]!, x: 0, y: 0, w: 100, h: 100 },
      { ...screens[1]!, x: 130, y: 40, w: 100, h: 50, frame: 'phone' as const },
      { ...screens[2]!, x: 500, y: 10, w: 200, h: 80 },
    ],
  };
  const ids = new Set(three.items.map((item) => item.id));

  it('aligns what is drawn, frames included', () => {
    const rects = alignItems(three, ids, 'top').items.map(outerRect);
    expect(new Set(rects.map((rect) => rect.y)).size).toBe(1);
    const right = alignItems(three, ids, 'right').items.map(outerRect);
    expect(new Set(right.map((rect) => rect.x + rect.w)).size).toBe(1);
  });

  it('spreads items with equal gaps and keeps the ends', () => {
    const [a, b, c] = distributeItems(three, ids, 'x').items.map(outerRect);
    expect([a!.x, c!.x]).toEqual([0, 500]);
    expect(b!.x - (a!.x + a!.w)).toBe(c!.x - (b!.x + b!.w));
  });

  it('settles a move on a neighbour within reach only', () => {
    const one = new Set([three.items[2]!.id]);
    expect(snapMove(three, one, 0, -7, 6)).toEqual({ dx: 0, dy: -10, guides: [{ axis: 'y', at: 0 }] });
    expect(snapMove(three, one, 60, 300, 6)).toEqual({ dx: 60, dy: 300, guides: [] });
  });

  it('changes paint order without touching positions', () => {
    const first = three.items[0]!.id;
    expect(reorderItems(three, new Set([first]), 'front').items.at(-1)!.id).toBe(first);
    expect(reorderItems(three, new Set([three.items[2]!.id]), 'back').items[0]!.id).toBe(three.items[2]!.id);
  });
});

describe('drawing', () => {
  it('turns any drag into a box, and a click into a default size', () => {
    expect(drawnBox('rectangle', { x: 50, y: 50 }, { x: 10, y: 90 }, false)).toMatchObject({ x: 10, y: 50, w: 40, h: 40 });
    expect(drawnBox('ellipse', { x: 5, y: 5 }, { x: 6, y: 5 }, false)).toMatchObject({ w: 160, h: 160 });
    expect(drawnBox('rectangle', { x: 0, y: 0 }, { x: 30, y: -10 }, true)).toMatchObject({ x: 0, y: -30, w: 30, h: 30 });
  });

  it('remembers which way a line goes', () => {
    expect(drawnBox('line', { x: 0, y: 50 }, { x: 80, y: 0 }, false).rising).toBe(true);
    expect(drawnBox('line', { x: 80, y: 50 }, { x: 0, y: 0 }, false).rising).toBe(false);
    expect(drawnBox('line', { x: 0, y: 0 }, { x: 100, y: 8 }, true)).toMatchObject({ h: 0, rising: false });
  });

  it('puts the arrow head where the pointer let go', () => {
    const side = (from: { x: number; y: number }, to: { x: number; y: number }) => arrowSide(drawnBox('line', from, to, false), to);
    expect(side({ x: 0, y: 0 }, { x: 80, y: 50 })).toBe('end');
    expect(side({ x: 80, y: 50 }, { x: 0, y: 0 })).toBe('start');
    expect(side({ x: 80, y: 0 }, { x: 0, y: 50 })).toBe('start');
    expect(side({ x: 5, y: 0 }, { x: 5, y: 60 })).toBe(drawnBox('line', { x: 5, y: 0 }, { x: 5, y: 60 }, false).rising ? 'start' : 'end');
  });

  it('keeps a freehand line in thousandths of its box', () => {
    const drawn = drawnPath([{ x: 10, y: 20 }, { x: 10.1, y: 20 }, { x: 60, y: 70 }, { x: 110, y: 20 }], 1);
    expect(drawn).toEqual({ x: 10, y: 20, w: 100, h: 50, path: 'M 0 0 L 500 1000 L 1000 0' });
    expect(isDesignBoardPath(drawn.path)).toBe(true);
    expect(scalePath(drawn.path, 200, 10)).toBe('M 0 0 L 100 10 L 200 0');
    expect(isDesignBoardPath(drawnPath([{ x: 1, y: 1 }], 1).path)).toBe(true);
  });
});

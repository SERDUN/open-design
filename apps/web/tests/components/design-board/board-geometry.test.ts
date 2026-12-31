import { describe, expect, it } from 'vitest';
import { addNewDesignBoardScreens, emptyDesignBoard, type DesignBoardScreen } from '@open-design/contracts';
import {
  chooseLiveScreens,
  connectorLine,
  expandToGroups,
  fitViewport,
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
});

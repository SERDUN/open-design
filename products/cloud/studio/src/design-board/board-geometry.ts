import {
  DESIGN_BOARD_MIN_SIZE,
  type DesignBoardDocument,
  type DesignBoardFrame,
  type DesignBoardItem,
  type DesignBoardScreen,
} from '../../../shared/design-board';

export interface Point { x: number; y: number }
export interface Rect extends Point { w: number; h: number }
export interface Viewport extends Point { zoom: number }

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 2;

/** Room the drawn device takes around the page itself. */
export const FRAME_INSETS: Record<DesignBoardFrame, { side: number; top: number; bottom: number; radius: number }> = {
  none: { side: 0, top: 0, bottom: 0, radius: 0 },
  phone: { side: 12, top: 12, bottom: 12, radius: 44 },
  tablet: { side: 20, top: 20, bottom: 20, radius: 20 },
  desktop: { side: 14, top: 14, bottom: 30, radius: 6 },
  browser: { side: 1, top: 40, bottom: 1, radius: 0 },
};

/** Screen-space height of the title above a screen. */
const TITLE_ROOM = 40;
const GROUP_PADDING = 40;

export function outerRect(item: DesignBoardItem): Rect {
  if (item.type === 'note') return item;
  const inset = FRAME_INSETS[item.frame];
  return {
    x: item.x - inset.side,
    y: item.y - inset.top,
    w: item.w + inset.side * 2,
    h: item.h + inset.top + inset.bottom,
  };
}

export function unionRect(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x,
    h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y,
  };
}

export function padRect(rect: Rect, by: number): Rect {
  return { x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2 };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function groupRect(board: DesignBoardDocument, groupId: string): Rect | null {
  const rect = unionRect(board.items.filter((item) => item.groupId === groupId).map(outerRect));
  if (!rect) return null;
  const padded = padRect(rect, GROUP_PADDING);
  return { ...padded, y: padded.y - TITLE_ROOM, h: padded.h + TITLE_ROOM };
}

export function boardRect(board: DesignBoardDocument): Rect | null {
  return unionRect([
    ...board.items.map(outerRect),
    ...board.groups.flatMap((group) => groupRect(board, group.id) ?? []),
  ]);
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function toWorld(point: Point, viewport: Viewport): Point {
  return { x: (point.x - viewport.x) / viewport.zoom, y: (point.y - viewport.y) / viewport.zoom };
}

/** Zoom while the world point under `anchor` stays under `anchor`. */
export function zoomAt(viewport: Viewport, anchor: Point, zoom: number): Viewport {
  const next = clampZoom(zoom);
  const world = toWorld(anchor, viewport);
  return { x: anchor.x - world.x * next, y: anchor.y - world.y * next, zoom: next };
}

export function fitViewport(rect: Rect | null, size: { w: number; h: number }, padding = 72): Viewport {
  if (!rect || size.w <= 0 || size.h <= 0) return { x: padding, y: padding, zoom: 0.5 };
  const zoom = clampZoom(Math.min(
    1,
    Math.max(1, size.w - padding * 2) / Math.max(1, rect.w),
    Math.max(1, size.h - padding * 2) / Math.max(1, rect.h),
  ));
  return {
    x: (size.w - rect.w * zoom) / 2 - rect.x * zoom,
    y: (size.h - rect.h * zoom) / 2 - rect.y * zoom,
    zoom,
  };
}

/** Picking one member of a group picks the group. */
export function expandToGroups(board: DesignBoardDocument, ids: ReadonlySet<string>): Set<string> {
  const groups = new Set(board.items.flatMap((item) => (ids.has(item.id) && item.groupId ? [item.groupId] : [])));
  return new Set([
    ...ids,
    ...board.items.filter((item) => item.groupId && groups.has(item.groupId)).map((item) => item.id),
  ]);
}

export function moveItems(board: DesignBoardDocument, ids: ReadonlySet<string>, dx: number, dy: number): DesignBoardDocument {
  if (dx === 0 && dy === 0) return board;
  return {
    ...board,
    items: board.items.map((item) => (
      ids.has(item.id) ? { ...item, x: Math.round(item.x + dx), y: Math.round(item.y + dy) } : item
    )),
  };
}

export function resizeItem(board: DesignBoardDocument, id: string, dw: number, dh: number): DesignBoardDocument {
  return {
    ...board,
    items: board.items.map((item) => (item.id === id
      ? {
          ...item,
          w: Math.max(DESIGN_BOARD_MIN_SIZE, Math.round(item.w + dw)),
          h: Math.max(DESIGN_BOARD_MIN_SIZE, Math.round(item.h + dh)),
        }
      : item)),
  };
}

/** Where the line from the centre of `rect` towards `target` leaves `rect`. */
function edgePoint(rect: Rect, target: Point): Point {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(
    dx === 0 ? Infinity : rect.w / 2 / Math.abs(dx),
    dy === 0 ? Infinity : rect.h / 2 / Math.abs(dy),
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

export function connectorLine(from: Rect, to: Rect): { start: Point; end: Point; middle: Point } {
  const [a, b] = [padRect(from, 12), padRect(to, 12)];
  const start = edgePoint(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const end = edgePoint(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 });
  return { start, end, middle: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } };
}

/**
 * Which screens run as real pages. A small board runs all of them. A large one
 * runs at most `max`: first the visible screens that have no picture yet, so
 * an overview fills in, then the ones nearest to the middle of the view.
 */
export function chooseLiveScreens(input: {
  screens: readonly DesignBoardScreen[];
  view: Rect;
  captured: ReadonlySet<string>;
  pinned: ReadonlySet<string>;
  max: number;
}): Set<string> {
  const { screens, view, captured, pinned, max } = input;
  if (screens.length <= max) return new Set(screens.map((screen) => screen.id));
  const cx = view.x + view.w / 2;
  const cy = view.y + view.h / 2;
  const rank = (screen: DesignBoardScreen) => (pinned.has(screen.id) ? 0 : captured.has(screen.id) ? 2 : 1);
  const distance = (screen: DesignBoardScreen) => (
    Math.hypot(screen.x + screen.w / 2 - cx, screen.y + screen.h / 2 - cy)
  );
  return new Set(screens
    .filter((screen) => pinned.has(screen.id) || intersects(outerRect(screen), view))
    .sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b))
    .slice(0, max)
    .map((screen) => screen.id));
}

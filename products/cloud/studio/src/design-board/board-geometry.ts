import {
  designBoardMinSize,
  type DesignBoardDocument,
  type DesignBoardFrame,
  type DesignBoardItem,
  type DesignBoardScreen,
  type DesignBoardShapeKind,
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
  if (item.type !== 'screen') return item;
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

/** What a drag from corner to corner makes. */
export type DrawnShapeKind = Exclude<DesignBoardShapeKind, 'path'>;

export interface DrawnBox extends Rect { rising: boolean }

/** Size a click leaves, where a drag would have said it. */
const CLICK_SIZE: Record<DrawnShapeKind, { w: number; h: number }> = {
  rectangle: { w: 240, h: 160 },
  ellipse: { w: 160, h: 160 },
  line: { w: 240, h: 0 },
  text: { w: 320, h: 42 },
};
const MIN_DRAG = 4;

/** The box a stroke makes. `even` (Shift) keeps it square, or a line on 45° steps. */
export function drawnBox(kind: DrawnShapeKind, start: Point, end: Point, even: boolean): DrawnBox {
  let [dx, dy] = [end.x - start.x, end.y - start.y];
  if (Math.hypot(dx, dy) < MIN_DRAG) {
    return { x: Math.round(start.x), y: Math.round(start.y), ...CLICK_SIZE[kind], rising: false };
  }
  if (even && kind === 'line') {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length];
  } else if (even) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    [dx, dy] = [dx < 0 ? -side : side, dy < 0 ? -side : side];
  }
  const { x, y, w, h } = rectFromPoints(start, { x: start.x + dx, y: start.y + dy });
  const least = kind === 'line' ? 0 : 4;
  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.max(least, Math.round(w)),
    h: Math.max(least, Math.round(h)),
    rising: kind === 'line' && Math.round(h) > 0 && (dx > 0) !== (dy > 0),
  };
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
    items: board.items.map((item) => {
      if (item.id !== id) return item;
      const min = designBoardMinSize(item.type);
      const size = { w: Math.max(min, Math.round(item.w + dw)), h: Math.max(min, Math.round(item.h + dh)) };
      // Text grows with its box; a wider box alone only changes where it wraps.
      return item.type === 'shape' && item.shape === 'text'
        ? { ...item, ...size, textSize: Math.max(8, Math.round(item.textSize * (size.h / item.h))) }
        : { ...item, ...size };
    }),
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

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type Axis = 'x' | 'y';

function shiftItems(board: DesignBoardDocument, shifts: ReadonlyMap<string, Point>): DesignBoardDocument {
  return {
    ...board,
    items: board.items.map((item) => {
      const shift = shifts.get(item.id);
      return shift ? { ...item, x: Math.round(item.x + shift.x), y: Math.round(item.y + shift.y) } : item;
    }),
  };
}

/** Line items up by what is drawn, so a framed phone and a bare page share an edge. */
export function alignItems(board: DesignBoardDocument, ids: ReadonlySet<string>, to: Alignment): DesignBoardDocument {
  const chosen = board.items.filter((item) => ids.has(item.id));
  const bounds = unionRect(chosen.map(outerRect));
  if (!bounds || chosen.length < 2) return board;
  return shiftItems(board, new Map(chosen.map((item) => {
    const rect = outerRect(item);
    const target = {
      left: { x: bounds.x - rect.x, y: 0 },
      center: { x: bounds.x + bounds.w / 2 - (rect.x + rect.w / 2), y: 0 },
      right: { x: bounds.x + bounds.w - (rect.x + rect.w), y: 0 },
      top: { x: 0, y: bounds.y - rect.y },
      middle: { x: 0, y: bounds.y + bounds.h / 2 - (rect.y + rect.h / 2) },
      bottom: { x: 0, y: bounds.y + bounds.h - (rect.y + rect.h) },
    }[to];
    return [item.id, target];
  })));
}

/** Make the gaps between items equal; the outermost two stay where they are. */
export function distributeItems(board: DesignBoardDocument, ids: ReadonlySet<string>, axis: Axis): DesignBoardDocument {
  const size = axis === 'x' ? 'w' : 'h';
  const chosen = board.items
    .filter((item) => ids.has(item.id))
    .map((item) => ({ id: item.id, rect: outerRect(item) }))
    .sort((a, b) => a.rect[axis] - b.rect[axis]);
  const bounds = unionRect(chosen.map((entry) => entry.rect));
  if (!bounds || chosen.length < 3) return board;
  const taken = chosen.reduce((sum, entry) => sum + entry.rect[size], 0);
  const gap = (bounds[size] - taken) / (chosen.length - 1);
  let cursor = bounds[axis];
  const shifts = new Map<string, Point>();
  for (const { id, rect } of chosen) {
    const shift = cursor - rect[axis];
    shifts.set(id, axis === 'x' ? { x: shift, y: 0 } : { x: 0, y: shift });
    cursor += rect[size] + gap;
  }
  return shiftItems(board, shifts);
}

export function reorderItems(board: DesignBoardDocument, ids: ReadonlySet<string>, to: 'front' | 'back'): DesignBoardDocument {
  const chosen = board.items.filter((item) => ids.has(item.id));
  const rest = board.items.filter((item) => !ids.has(item.id));
  return { ...board, items: to === 'front' ? [...rest, ...chosen] : [...chosen, ...rest] };
}

export interface Snap {
  dx: number;
  dy: number;
  /** World positions of the lines the move settled on. */
  guides: { axis: Axis; at: number }[];
}

/**
 * Settle a move onto the edges and centres of the items that stay, when one is
 * within `reach` (world units). Each axis settles on its own.
 */
export function snapMove(
  board: DesignBoardDocument,
  ids: ReadonlySet<string>,
  dx: number,
  dy: number,
  reach: number,
): Snap {
  const moving = unionRect(board.items.filter((item) => ids.has(item.id)).map(outerRect));
  const still = board.items.filter((item) => !ids.has(item.id)).map(outerRect);
  if (!moving || still.length === 0) return { dx, dy, guides: [] };
  const settle = (axis: Axis, by: number): { by: number; at: number | null } => {
    const size = axis === 'x' ? 'w' : 'h';
    const lines = (rect: Rect) => [rect[axis], rect[axis] + rect[size] / 2, rect[axis] + rect[size]];
    let best: { gap: number; at: number } | null = null;
    for (const own of lines(moving)) {
      for (const at of still.flatMap(lines)) {
        const gap = at - (own + by);
        if (Math.abs(gap) <= reach && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { gap, at };
      }
    }
    return best ? { by: by + best.gap, at: best.at } : { by, at: null };
  };
  const [x, y] = [settle('x', dx), settle('y', dy)];
  return {
    dx: x.by,
    dy: y.by,
    guides: [
      ...(x.at === null ? [] : [{ axis: 'x' as const, at: x.at }]),
      ...(y.at === null ? [] : [{ axis: 'y' as const, at: y.at }]),
    ],
  };
}

const LINE_HEAD = 18;

/** Where a line runs inside its box. */
export function lineEnds(w: number, h: number, rising: boolean): { start: Point; end: Point } {
  return { start: { x: 0, y: rising ? h : 0 }, end: { x: w, y: rising ? 0 : h } };
}

/** The end of a drawn line that is nearest to where the pointer let go. */
export function arrowSide(box: DrawnBox, tip: Point): 'start' | 'end' {
  const { start, end } = lineEnds(box.w, box.h, box.rising);
  const away = (point: Point) => Math.hypot(box.x + point.x - tip.x, box.y + point.y - tip.y);
  return away(start) < away(end) ? 'start' : 'end';
}

/** SVG path of an open arrow head at `tip`. */
export function arrowHead(from: Point, tip: Point): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const size = Math.min(LINE_HEAD, Math.hypot(tip.x - from.x, tip.y - from.y) / 2);
  const [a, b] = [-1, 1].map((side) => {
    const x = tip.x - size * Math.cos(angle + side * 0.5);
    const y = tip.y - size * Math.sin(angle + side * 0.5);
    return `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
  });
  return `M ${a} L ${tip.x} ${tip.y} L ${b}`;
}

const PATH_UNITS = 1000;

/** A stored path, in thousandths of its box, at the size of that box. */
export function scalePath(path: string, w: number, h: number): string {
  let index = 0;
  return path.replace(/\d+(?:\.\d+)?/g, (value) => {
    const side = index % 2 === 0 ? w : h;
    index += 1;
    return String(Math.round((Number(value) / PATH_UNITS) * side * 100) / 100);
  });
}

/** Freehand points as a box and a path, without the points that add nothing at `step`. */
export function drawnPath(points: readonly Point[], step: number): Rect & { path: string } {
  const kept = points.filter((point, index) => {
    if (index === 0 || index === points.length - 1) return true;
    return Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y) >= step;
  });
  if (kept.length < 2) kept.push({ x: kept[0]!.x + 1, y: kept[0]!.y + 1 });
  const [xs, ys] = [kept.map((point) => point.x), kept.map((point) => point.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(1, Math.max(...xs) - x), Math.max(1, Math.max(...ys) - y)];
  const place = (point: Point) => (
    `${Math.round(((point.x - x) / w) * PATH_UNITS)} ${Math.round(((point.y - y) / h) * PATH_UNITS)}`
  );
  return {
    x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)),
    path: kept.map((point, index) => `${index === 0 ? 'M' : 'L'} ${place(point)}`).join(' '),
  };
}

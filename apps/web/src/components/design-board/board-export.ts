import type { DesignBoardDocument, DesignBoardScreen } from '@open-design/contracts';
import { requestPreviewSnapshot } from '../../runtime/exports';
import {
  FRAME_INSETS,
  boardRect,
  connectorLine,
  groupRect,
  outerRect,
  padRect,
  type Rect,
} from './board-geometry';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';

/** Pages keep painting after `load` (fonts, first render); give them a moment. */
export const SCREEN_SETTLE_MS = 700;
const LOAD_TIMEOUT_MS = 15_000;
const PARALLEL_CAPTURES = 3;
const MAX_EXPORT_SIDE = 8_000;
const NOTE_FILL = { yellow: '#fff3b0', green: '#d9f7c8', blue: '#d6e8ff', pink: '#ffdce8' } as const;

export const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image could not be decoded'));
    image.src = url;
  });
}

/** Render one page out of sight, at its real size, and take its picture. */
async function captureScreen(screen: DesignBoardScreen, url: string): Promise<HTMLImageElement | null> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', BOARD_SCREEN_SANDBOX);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Off to the side rather than display:none, which would leave it unpainted.
  frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;pointer-events:none;width:${screen.w}px;height:${screen.h}px`;
  try {
    const loaded = new Promise<boolean>((resolve) => {
      frame.onload = () => resolve(true);
      setTimeout(() => resolve(false), LOAD_TIMEOUT_MS);
    });
    frame.src = url;
    document.body.appendChild(frame);
    if (!await loaded) return null;
    await delay(SCREEN_SETTLE_MS);
    const snapshot = await requestPreviewSnapshot(frame);
    return snapshot ? await loadImage(snapshot.dataUrl) : null;
  } catch {
    return null;
  } finally {
    frame.remove();
  }
}

function wrapText(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > width) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    return [...lines, line];
  });
}

function roundedPath(context: CanvasRenderingContext2D, rect: Rect, radius: number): void {
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.w, rect.h, radius);
}

export function screenTitle(screen: DesignBoardScreen): string {
  return screen.title ?? (screen.file.split('/').pop() ?? screen.file).replace(/\.html?$/i, '');
}

export interface BoardExportResult {
  base64: string;
  /** Screens drawn as an empty frame because their page gave no picture. */
  failed: number;
}

export async function exportBoardImage(
  board: DesignBoardDocument,
  urlFor: (screen: DesignBoardScreen) => string | null,
  untitledGroup: string,
): Promise<BoardExportResult | null> {
  const content = boardRect(board);
  if (!content) return null;
  const area = padRect(content, 120);
  const scale = Math.min(1, MAX_EXPORT_SIDE / Math.max(area.w, area.h));

  const screens = board.items.filter((item): item is DesignBoardScreen => item.type === 'screen');
  const images = new Map<string, HTMLImageElement>();
  const pending = [...screens];
  await Promise.all(Array.from({ length: PARALLEL_CAPTURES }, async () => {
    for (let screen = pending.shift(); screen; screen = pending.shift()) {
      const url = urlFor(screen);
      const image = url ? await captureScreen(screen, url) : null;
      if (image) images.set(screen.id, image);
    }
  }));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(area.w * scale));
  canvas.height = Math.max(1, Math.round(area.h * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#f2f2f2';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.translate(-area.x, -area.y);
  const font = (size: number, weight = 500) => `${weight} ${size}px system-ui, sans-serif`;
  // Titles are read on the finished picture, so they grow as the picture shrinks.
  const titleSize = Math.min(40, 16 / scale);

  for (const group of board.groups) {
    const rect = groupRect(board, group.id);
    if (!rect) continue;
    roundedPath(context, rect, 24);
    context.fillStyle = 'rgba(0,0,0,0.04)';
    context.fill();
    context.fillStyle = '#494949';
    context.font = font(titleSize, 600);
    context.fillText(group.title || untitledGroup, rect.x + 16, rect.y - 12);
  }

  for (const item of board.items) {
    if (item.type === 'note') {
      roundedPath(context, item, 8);
      context.fillStyle = NOTE_FILL[item.color];
      context.fill();
      context.save();
      context.clip();
      context.fillStyle = '#202020';
      context.font = font(18, 400);
      wrapText(context, item.text, item.w - 32).forEach((line, index) => {
        context.fillText(line, item.x + 16, item.y + 34 + index * 26);
      });
      context.restore();
      continue;
    }
    const inset = FRAME_INSETS[item.frame];
    if (item.frame !== 'none') {
      roundedPath(context, outerRect(item), inset.radius ? inset.radius + inset.side : 12);
      context.fillStyle = item.frame === 'browser' ? '#dedede' : '#1c1c1e';
      context.fill();
    }
    context.save();
    roundedPath(context, item, inset.radius);
    context.clip();
    context.fillStyle = '#ffffff';
    context.fillRect(item.x, item.y, item.w, item.h);
    const image = images.get(item.id);
    if (image) context.drawImage(image, item.x, item.y, item.w, item.h);
    context.restore();
    context.fillStyle = '#494949';
    context.font = font(titleSize);
    context.fillText(screenTitle(item), item.x, item.y - inset.top - 14, item.w);
  }

  const byId = new Map(board.items.map((item) => [item.id, item]));
  context.strokeStyle = '#1a74ff';
  context.lineWidth = 4;
  for (const connector of board.connectors) {
    const [from, to] = [byId.get(connector.from), byId.get(connector.to)];
    if (!from || !to) continue;
    const { start, end, middle } = connectorLine(outerRect(from), outerRect(to));
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    for (const side of [-1, 1]) {
      context.moveTo(end.x, end.y);
      context.lineTo(end.x - 20 * Math.cos(angle + side * 0.5), end.y - 20 * Math.sin(angle + side * 0.5));
    }
    context.stroke();
    if (connector.label) {
      context.font = font(18, 600);
      const width = context.measureText(connector.label).width;
      context.fillStyle = '#ffffff';
      context.fillRect(middle.x - width / 2 - 8, middle.y - 16, width + 16, 32);
      context.fillStyle = '#1a74ff';
      context.fillText(connector.label, middle.x - width / 2, middle.y + 6);
    }
  }
  return {
    base64: canvas.toDataURL('image/png').split(',')[1] ?? '',
    failed: screens.length - images.size,
  };
}

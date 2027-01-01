import {
  DESIGN_BOARD_NOTE_TEXT_SIZE,
  type DesignBoardDocument,
  type DesignBoardFileCard,
  type DesignBoardScreen,
  type DesignBoardShape,
} from '@open-design/contracts';
import { requestPreviewSnapshot } from '../../runtime/exports';
import { buildSrcdoc } from '../../runtime/srcdoc';
import {
  FRAME_INSETS,
  arrowHead,
  boardRect,
  connectorLine,
  groupRect,
  lineEnds,
  outerRect,
  padRect,
  scalePath,
  type Rect,
} from './board-geometry';
import { buildPicturePdf, type PageWord, type PdfPage } from './board-pdf';
import { NOTE_FILL, SHAPE_FILL, SHAPE_INK } from './board-colors';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';

/** Pages keep painting after `load` (fonts, first render); give them a moment. */
export const SCREEN_SETTLE_MS = 700;
const LOAD_TIMEOUT_MS = 15_000;
/** The page may have to fetch its fonts and images again to put them in. */
export const SNAPSHOT_TIMEOUT_MS = 20_000;
const WORDS_TIMEOUT_MS = 5_000;
const PARALLEL_CAPTURES = 3;
const MAX_EXPORT_SIDE = 8_000;
/** Large enough to read a sketch, small enough for an agent to take. */
const MAX_PICTURE_SIDE = 2_000;
const INK = '#202020';
const FONT = 'system-ui, sans-serif';
const TEXT_LEADING = 1.3;
export const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image could not be decoded'));
    image.src = url;
  });
}

interface Capture { image: HTMLImageElement; words: PageWord[] }

function requestWords(frame: HTMLIFrameElement): Promise<PageWord[]> {
  return new Promise((resolve) => {
    const id = `words-${Math.random().toString(36).slice(2)}`;
    const finish = (words: PageWord[]) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(words);
    };
    const listen = (event: MessageEvent) => {
      const data = event.data as { type?: string; id?: string; words?: PageWord[] } | null;
      if (event.source !== frame.contentWindow || data?.type !== 'od:page-words:result' || data.id !== id) return;
      finish(data.words ?? []);
    };
    // The picture is worth having without its words.
    const timer = setTimeout(() => finish([]), WORDS_TIMEOUT_MS);
    window.addEventListener('message', listen);
    frame.contentWindow?.postMessage({ type: 'od:page-words', id }, '*');
  });
}

/** Render one page out of sight, at its real size, and take its picture. */
async function capturePage(size: { w: number; h: number }, page: { src: string } | { srcdoc: string }, withWords = false): Promise<Capture | null> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', BOARD_SCREEN_SANDBOX);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Off to the side rather than display:none, which would leave it unpainted.
  frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;pointer-events:none;width:${size.w}px;height:${size.h}px`;
  try {
    const loaded = new Promise<boolean>((resolve) => {
      frame.onload = () => resolve(true);
      setTimeout(() => resolve(false), LOAD_TIMEOUT_MS);
    });
    Object.assign(frame, page);
    document.body.appendChild(frame);
    if (!await loaded) return null;
    await delay(SCREEN_SETTLE_MS);
    const snapshot = await requestPreviewSnapshot(frame, SNAPSHOT_TIMEOUT_MS);
    if (!snapshot) return null;
    return { image: await loadImage(snapshot.dataUrl), words: withWords ? await requestWords(frame) : [] };
  } catch {
    return null;
  } finally {
    frame.remove();
  }
}

type ScreenUrl = (screen: DesignBoardScreen) => string | null;

async function captureScreens(
  screens: readonly DesignBoardScreen[],
  urlFor: ScreenUrl,
  withWords = false,
): Promise<Map<string, Capture>> {
  const captures = new Map<string, Capture>();
  const pending = [...screens];
  await Promise.all(Array.from({ length: PARALLEL_CAPTURES }, async () => {
    for (let screen = pending.shift(); screen; screen = pending.shift()) {
      const url = urlFor(screen);
      const capture = url ? await capturePage(screen, { src: url }, withWords) : null;
      if (capture) captures.set(screen.id, capture);
    }
  }));
  return captures;
}

/** Only the chosen items, with the groups and arrows that still make sense. */
export function boardSelection(board: DesignBoardDocument, ids: ReadonlySet<string>): DesignBoardDocument {
  const items = board.items.filter((item) => ids.has(item.id));
  const kept = new Set(items.map((item) => item.id));
  return {
    ...board,
    items,
    connectors: board.connectors.filter((connector) => kept.has(connector.from) && kept.has(connector.to)),
  };
}

/** Screens the way a person reads the board: row by row, then left to right. */
export function readingOrder(screens: readonly DesignBoardScreen[]): DesignBoardScreen[] {
  const rows: DesignBoardScreen[][] = [];
  for (const screen of [...screens].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    // Same row while its top is above the middle of the row's first screen.
    if (row && screen.y < row[0]!.y + row[0]!.h / 2) row.push(screen);
    else rows.push([screen]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

function pixels(image: HTMLImageElement): PdfPage['picture'] {
  const canvas = document.createElement('canvas');
  const [width, height] = [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; from < data.length; from += 4, to += 3) {
    rgb[to] = data[from]!;
    rgb[to + 1] = data[from + 1]!;
    rgb[to + 2] = data[from + 2]!;
  }
  return { width, height, rgb };
}

function toBase64(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes as BlobPart]));
  });
}

/** One PDF page per screen, at the screen's own size, without device frames. */
export async function exportBoardPdf(
  board: DesignBoardDocument,
  urlFor: ScreenUrl,
): Promise<BoardExportResult | null> {
  const screens = readingOrder(board.items.filter((item): item is DesignBoardScreen => item.type === 'screen'));
  const captures = await captureScreens(screens, urlFor, true);
  const pages = screens.flatMap((screen): PdfPage[] => {
    const capture = captures.get(screen.id);
    return capture ? [{ w: screen.w, h: screen.h, picture: pixels(capture.image), words: capture.words }] : [];
  });
  if (pages.length === 0) return null;
  return { base64: await toBase64(await buildPicturePdf(pages)), failed: screens.length - pages.length };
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

/** Height that text needs at this width. */
export function textBoxHeight(text: string, width: number, size: number, bold = false): number {
  const context = document.createElement('canvas').getContext('2d');
  if (context) context.font = `${bold ? 700 : 500} ${size}px ${FONT}`;
  const lines = context ? wrapText(context, text, width).length : text.split('\n').length;
  return Math.ceil(lines * size * TEXT_LEADING);
}

function drawShape(context: CanvasRenderingContext2D, item: DesignBoardShape): void {
  const { x, y, w, h, shape, color, rising, textSize } = item;
  const ink = SHAPE_INK[color];
  if (shape === 'line' || shape === 'path') {
    const { start, end } = lineEnds(w, h, rising ?? false);
    const head = item.arrow === 'start' ? arrowHead(end, start) : item.arrow === 'end' ? arrowHead(start, end) : '';
    context.save();
    context.translate(x, y);
    context.strokeStyle = ink;
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.stroke(new Path2D(shape === 'path' ? scalePath(item.path ?? '', w, h) : `M ${start.x} ${start.y} L ${end.x} ${end.y} ${head}`));
    context.restore();
    return;
  }
  context.beginPath();
  if (shape === 'ellipse') context.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (shape === 'rectangle') context.roundRect(x, y, w, h, 4);
  if (shape !== 'text' && color === 'none') {
    context.strokeStyle = ink;
    context.lineWidth = 3;
    context.stroke();
  } else if (shape !== 'text') {
    context.fillStyle = SHAPE_FILL[color];
    context.fill();
  }
  if (!item.text) return;
  const isText = shape === 'text';
  const inner = isText ? 0 : 12;
  context.save();
  context.fillStyle = isText ? ink : INK;
  context.font = `${item.bold ? 700 : 500} ${textSize}px ${FONT}`;
  context.textBaseline = 'middle';
  if (!isText) context.textAlign = 'center';
  const lines = wrapText(context, item.text, w - inner * 2);
  const leading = textSize * TEXT_LEADING;
  const top = isText ? y : y + h / 2 - (lines.length * leading) / 2;
  lines.forEach((line, index) => {
    context.fillText(line, isText ? x : x + w / 2, top + (index + 0.5) * leading);
  });
  context.restore();
}

function roundedPath(context: CanvasRenderingContext2D, rect: Rect, radius: number): void {
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.w, rect.h, radius);
}

/** A page without an address may not read project files, so they come along. */
async function withPictures(html: string): Promise<string> {
  const page = new DOMParser().parseFromString(html, 'text/html');
  await Promise.all([...page.images].map(async (image) => {
    const url = new URL(image.getAttribute('src') ?? '', window.location.href);
    if (url.origin !== window.location.origin) return;
    try {
      const response = await fetch(url);
      if (!response.ok) return;
      const blob = await response.blob();
      image.src = `data:${blob.type};base64,${await toBase64(new Uint8Array(await blob.arrayBuffer()))}`;
    } catch {
      // The rest of the document is still worth a picture.
    }
  }));
  return `<!doctype html>${page.documentElement.outerHTML}`;
}

/** What a document or sketch card shows right now, as a picture. */
export async function cardPicture(size: { w: number; h: number }, element: Element | null): Promise<HTMLImageElement | null> {
  const page = element?.querySelector('iframe')?.srcdoc;
  if (page) return (await capturePage(size, { srcdoc: buildSrcdoc(await withPictures(page)) }))?.image ?? null;
  const image = element?.querySelector('img');
  if (image) return image.complete && image.naturalWidth > 0 ? image : null;
  const drawing = element?.querySelector('svg');
  if (!drawing) return null;
  const copy = drawing.cloneNode(true) as SVGSVGElement;
  const box = drawing.viewBox.baseVal;
  copy.setAttribute('width', String(box?.width || size.w));
  copy.setAttribute('height', String(box?.height || size.h));
  try {
    return await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`);
  } catch {
    return null;
  }
}

/** The picture on white, as PNG. */
export function pictureBase64(image: HTMLImageElement): string | null {
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, MAX_PICTURE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1] ?? null;
}

/** The whole picture inside the box, in the middle. */
function drawContained(context: CanvasRenderingContext2D, image: HTMLImageElement, box: Rect): void {
  const scale = Math.min(box.w / image.naturalWidth, box.h / image.naturalHeight);
  const [w, h] = [image.naturalWidth * scale, image.naturalHeight * scale];
  context.drawImage(image, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
}

export function screenTitle(screen: DesignBoardScreen): string {
  return screen.title ?? (screen.file.split('/').pop() ?? screen.file).replace(/\.html?$/i, '');
}

export interface BoardExportResult {
  base64: string;
  /** Screens and cards drawn empty because they gave no picture. */
  failed: number;
}

export async function exportBoardImage(
  board: DesignBoardDocument,
  urlFor: ScreenUrl,
  untitledGroup: string,
  cardElement: (card: DesignBoardFileCard) => Element | null,
): Promise<BoardExportResult | null> {
  const content = boardRect(board);
  if (!content) return null;
  const area = padRect(content, 120);
  const scale = Math.min(1, MAX_EXPORT_SIDE / Math.max(area.w, area.h));

  const screens = board.items.filter((item): item is DesignBoardScreen => item.type === 'screen');
  const captures = await captureScreens(screens, urlFor);
  const cards = new Map<string, HTMLImageElement | null>();
  for (const item of board.items) {
    if (item.type === 'file') cards.set(item.id, await cardPicture(item, cardElement(item)));
  }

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
    if (item.type === 'shape') {
      drawShape(context, item);
      continue;
    }
    if (item.type === 'note') {
      roundedPath(context, item, 8);
      context.fillStyle = NOTE_FILL[item.color];
      context.fill();
      context.save();
      context.clip();
      context.fillStyle = '#202020';
      const size = item.textSize ?? DESIGN_BOARD_NOTE_TEXT_SIZE;
      context.font = font(size, 400);
      wrapText(context, item.text, item.w - 32).forEach((line, index) => {
        context.fillText(line, item.x + 16, item.y + 16 + size + index * Math.round(size * 1.45));
      });
      context.restore();
      continue;
    }
    if (item.type === 'link') {
      const titleSize = Math.min(item.h * 0.18, item.w * 0.07);
      roundedPath(context, item, 10);
      context.fillStyle = '#ffffff';
      context.fill();
      context.strokeStyle = '#d9d9d9';
      context.stroke();
      context.fillStyle = '#202020';
      context.font = font(titleSize, 600);
      context.fillText(item.title || item.board || item.project || '', item.x + item.w * 0.07, item.y + item.h / 2 + titleSize / 3, item.w * 0.86);
      continue;
    }
    if (item.type === 'file') {
      const image = cards.get(item.id);
      context.save();
      roundedPath(context, item, 10);
      context.clip();
      context.fillStyle = '#ffffff';
      context.fillRect(item.x, item.y, item.w, item.h);
      if (image) drawContained(context, image, item);
      context.restore();
      context.fillStyle = '#494949';
      context.font = font(titleSize);
      context.fillText(item.file.split('/').pop() ?? '', item.x, item.y - 14, item.w);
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
    const image = captures.get(item.id)?.image;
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
    failed: screens.length - captures.size + [...cards.values()].filter((image) => !image).length,
  };
}

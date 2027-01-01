import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@open-design/components';
import {
  DESIGN_BOARD_FRAMES,
  DESIGN_BOARD_FRAME_SIZES,
  DESIGN_BOARD_NOTE_COLORS,
  DESIGN_BOARD_SHAPES,
  DESIGN_BOARD_SHAPE_COLORS,
  DESIGN_BOARD_TEXT_SIZE,
  DESIGN_BOARD_LINK_SIZE,
  addDesignBoardFileCard,
  addDesignBoardLink,
  addDesignBoardPage,
  addDesignBoardScreen,
  addNewDesignBoardScreens,
  awaitDesignBoardScreen,
  designBoardFileCardId,
  designBoardFileKind,
  designBoardItemFile,
  designBoardPageView,
  designBoardScreenId,
  designBoardVariantFiles,
  freeDesignBoardSpot,
  hasDesignBoardLabel,
  moveToDesignBoardPage,
  relatedOnDesignBoard,
  removeDesignBoardItems,
  removeDesignBoardPage,
  type DesignBoardDocument,
  type DesignBoardFileCard,
  type DesignBoardFrame,
  type DesignBoardLink,
  type DesignBoardItem,
  type DesignBoardScreen,
  type DesignBoardShape,
  type DesignBoardShapeKind,
  type PreviewComment,
  type PreviewCommentTarget,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import { useT } from '../../i18n';
import { buildBoardCommentAttachments, commentsToAttachments } from '../../comments';
import type { Dict } from '../../i18n/types';
import { fetchDesignBoard, fetchDesignBoardStart, saveDesignBoard } from '../../providers/boards';
import { fetchProjectFileText, writeProjectBase64File, writeProjectTextFile } from '../../providers/registry';
import { downloadProjectArchive } from '../../runtime/exports';
import type { ChatCommentAttachment, ProjectFile } from '../../types';
import { navigate } from '../../router';
import { randomUUID } from '../../utils/uuid';
import { Icon, type IconName } from '../Icon';
import { BoardAddMenu, boardTitle } from './BoardAddMenu';
import { BoardFileView } from './BoardFileView';
import { BoardPages } from './BoardPages';
import { BoardPlayer } from './BoardPlayer';
import { BoardPageEditor, type BoardPageEditorHandle } from './BoardPageEditor';
import { BoardScreenView } from './BoardScreenView';
import { ShapeDrawing, noteColor, noteTextStyle, shapeColors, shapeTextStyle } from './BoardShapeView';
import { boardSelection, cardPicture, exportBoardImage, pictureBase64, exportBoardPdf, readingOrder, screenTitle, textBoxHeight } from './board-export';
import {
  FRAME_INSETS,
  alignItems,
  boardRect,
  arrowSide,
  chooseLiveScreens,
  connectorLine,
  distributeItems,
  drawnBox,
  drawnPath,
  expandToGroups,
  fitViewport,
  groupRect,
  intersects,
  moveItems,
  outerRect,
  padRect,
  rectFromPoints,
  reorderItems,
  resizeItem,
  snapMove,
  toWorld,
  unionRect,
  zoomAt,
  type Alignment,
  type DrawnShapeKind,
  type Point,
  type Snap,
  type Viewport,
} from './board-geometry';
import { boardScreenUrl } from './board-screen-url';
import { BoardSession, type BoardSessionState } from './board-session';
import styles from './DesignBoard.module.css';

type Tool = 'select' | 'pan' | 'note' | 'connect' | 'comment' | 'arrow' | DesignBoardShapeKind;

/** What the tool leaves on the canvas. */
const drawingTool = (tool: Tool): DesignBoardShapeKind | null => (
  tool === 'arrow' ? 'line' : DESIGN_BOARD_SHAPES.find((shape) => shape === tool) ?? null
);
/** The same for a page, which has no arrows and no freehand lines. */
const pageDrawingTool = (tool: Tool): DrawnShapeKind | null => {
  const shape = tool === 'arrow' ? null : drawingTool(tool);
  return shape === 'path' ? null : shape;
};
/** By physical key, so they work on any layout. */
const TOOL_KEYS: Partial<Record<string, Tool>> = {
  KeyV: 'select', KeyH: 'pan', KeyN: 'note', KeyR: 'rectangle', KeyO: 'ellipse', KeyL: 'line', KeyA: 'arrow', KeyP: 'path', KeyT: 'text',
};

/** What the comment card is about: a new spot on a page, or a saved comment. */
type CommentCard =
  | { screenId: string; target: PreviewCommentTarget }
  | { screenId: string; saved: PreviewComment };

type Gesture =
  | { kind: 'pan'; start: Point; origin: Viewport }
  | { kind: 'move'; start: Point; ids: Set<string>; dx: number; dy: number; guides: Snap['guides'] }
  | { kind: 'resize'; start: Point; id: string; edge: 'x' | 'y' | 'xy'; dw: number; dh: number }
  | { kind: 'marquee'; start: Point; end: Point; keep: Set<string> }
  | { kind: 'draw'; item: DesignBoardShape; start: Point; end: Point; points: readonly Point[] }
  | { kind: 'connect'; from: string; end: Point };

interface Editing {
  kind: 'note' | 'shape' | 'title' | 'group' | 'connector';
  id: string;
}

export interface DesignBoardProps {
  projectId: string;
  file: ProjectFile;
  files: readonly ProjectFile[];
  readOnly: boolean;
  workspaceContext?: WorkspaceCollabContext | null;
  /** Queues a chat task about these pages. Absent when chat cannot take one. */
  onSendTask?: (prompt: string, filePaths: string[]) => Promise<boolean>;
  comments?: readonly PreviewComment[] | undefined;
  onSaveComment?: ((target: PreviewCommentTarget, note: string, attachAfterSave: boolean) => Promise<PreviewComment | null>) | undefined;
  onRemoveComment?: ((commentId: string) => Promise<boolean>) | undefined;
  /** Sends element-scoped comments to the agent. */
  onSendComments?: ((attachments: ChatCommentAttachment[]) => Promise<{ status: string }> | { status: string }) | undefined;
  onOpenFile: (name: string) => void;
  onRefreshFiles: () => Promise<unknown> | unknown;
  /** A project page to bring into view, once. */
  focusFile?: string | null;
  onFocused?: () => void;
}

const NO_COMMENTS: readonly PreviewComment[] = [];
const MAX_LIVE_SCREENS = 12;
/** Keep in step with `.sidebar` in the stylesheet. */
const EDITOR_WIDTH = 330;
const ACTION_BAR_HEIGHT = 140;
const VARIANT_COUNT = 3;
const DRAG_THRESHOLD_PX = 3;
const SNAP_PX = 6;
const LINK_WIDTH_PX = 260;
const COPY_GAP = 120;
const NOTE_SIZE = { w: 280, h: 160 };
/** Component pages are parts of the pages that import them. */
const PAGE_ASSET = /\.(css|dc\.html|m?js|jsx|svg|png|jpe?g|webp|gif|avif|woff2?)$/i;
const LOADING: BoardSessionState = {
  status: 'loading', board: null, saveState: 'saved', skipped: 0, canUndo: false, canRedo: false,
};
const FRAME_LABELS: Record<DesignBoardFrame, keyof Dict> = {
  none: 'board.frameNone',
  phone: 'board.framePhone',
  tablet: 'board.frameTablet',
  desktop: 'board.frameDesktop',
  browser: 'board.frameBrowser',
};

function viewportKey(projectId: string, path: string, page: string | undefined): string {
  return `od:board-viewport:${projectId}:${path}${page ? `:${page}` : ''}`;
}

function pageKey(projectId: string, path: string): string {
  return `od:board-page:${projectId}:${path}`;
}

function readPage(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function readViewport(key: string): Viewport | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Viewport> | null;
    return value && [value.x, value.y, value.zoom].every(Number.isFinite) && value.zoom! > 0 ? value as Viewport : null;
  } catch {
    return null;
  }
}

function applyGesture(board: DesignBoardDocument, gesture: Gesture | null): DesignBoardDocument {
  if (gesture?.kind === 'move') return moveItems(board, gesture.ids, gesture.dx, gesture.dy);
  if (gesture?.kind === 'resize') return resizeItem(board, gesture.id, gesture.dw, gesture.dh);
  // A press alone is not drawn yet; letting go turns it into a default size.
  if (gesture?.kind === 'draw' && gesture.start !== gesture.end) return { ...board, items: [...board.items, gesture.item] };
  return board;
}

function newShape(shape: DrawnShapeKind, start: Point, end: Point, even: boolean, id: string, arrow: boolean): DesignBoardShape {
  const { rising, ...box } = drawnBox(shape, start, end, even);
  return {
    type: 'shape', id, ...box, w: Math.max(1, box.w), h: Math.max(1, box.h), shape,
    color: 'none', text: '', textSize: DESIGN_BOARD_TEXT_SIZE, ...(rising ? { rising: true } : {}),
    ...(arrow ? { arrow: arrowSide({ ...box, rising }, end) } : {}),
  };
}

function freehandShape(points: readonly Point[], step: number, id: string): DesignBoardShape {
  return { type: 'shape', id, shape: 'path', color: 'none', text: '', textSize: DESIGN_BOARD_TEXT_SIZE, ...drawnPath(points, step) };
}

function blankPage(title: string): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body { margin: 0; padding: 48px 32px; font-family: system-ui, sans-serif; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>…</p>
</main>
</body>
</html>
`;
}

function after<T>(list: readonly T[], value: T): T {
  return list[(list.indexOf(value) + 1) % list.length]!;
}

function nextColor(item: DesignBoardItem): DesignBoardItem {
  if (item.type === 'note') return { ...item, color: after(DESIGN_BOARD_NOTE_COLORS, item.color) };
  return item.type === 'shape' ? { ...item, color: after(DESIGN_BOARD_SHAPE_COLORS, item.color) } : item;
}

function updateItem(board: DesignBoardDocument, id: string, change: (item: DesignBoardItem) => DesignBoardItem) {
  return { ...board, items: board.items.map((item) => (item.id === id ? change(item) : item)) };
}

function InlineEditor({ value, label, multiline, className, style, onDone }: {
  value: string;
  label: string;
  multiline?: boolean;
  className?: string | undefined;
  style?: CSSProperties;
  /** `null` means the edit was cancelled. */
  onDone: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  const doneRef = useRef(false);
  const finish = (result: string | null) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(result);
  };
  const shared = {
    value: draft,
    'aria-label': label,
    className,
    style,
    autoFocus: true,
    dir: 'auto',
    onBlur: () => finish(draft),
    onPointerDown: (event: ReactPointerEvent) => event.stopPropagation(),
    onKeyDown: (event: ReactKeyboardEvent) => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') finish(null);
      if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) finish(draft);
    },
  };
  return multiline
    ? <textarea {...shared} onChange={(event) => setDraft(event.target.value)} />
    : <input {...shared} onChange={(event) => setDraft(event.target.value)} />;
}

function ToolButton({ icon, label, active, disabled, onClick, children }: {
  icon?: IconName;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={active ? styles.toolActive : styles.tool}
      aria-label={label}
      title={label}
      {...(active === undefined ? {} : { 'aria-pressed': active })}
      disabled={disabled}
      onClick={onClick}
    >
      {icon ? <Icon name={icon} size={16} /> : children}
    </Button>
  );
}

/** Roughly the card's size, to keep it inside the canvas. */
const COMMENT_CARD = { w: 280, h: 150 };

function CommentEditor({ card, style, onSave, onSend, onRemove }: {
  card: CommentCard;
  style: CSSProperties;
  onSave: ((note: string) => Promise<boolean>) | undefined;
  onSend: ((note: string) => Promise<boolean>) | undefined;
  onRemove: (() => Promise<void>) | undefined;
}) {
  const t = useT();
  const saved = 'saved' in card ? card.saved : null;
  const [note, setNote] = useState(saved?.note ?? '');
  const [busy, setBusy] = useState(false);
  const run = (task: () => Promise<unknown>) => {
    setBusy(true);
    void task().finally(() => setBusy(false));
  };
  const text = note.trim();
  return (
    <div
      className={styles.commentCard}
      style={style}
      data-testid="board-comment-card"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <textarea
        value={note}
        rows={3}
        dir="auto"
        autoFocus={!saved}
        readOnly={Boolean(saved)}
        placeholder={t('chat.comments.placeholder')}
        aria-label={t('chat.comments.placeholder')}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className={styles.commentActions}>
        {onRemove ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(onRemove)}>{t('common.delete')}</Button> : null}
        {onSave ? <Button size="sm" variant="secondary" disabled={busy || !text} onClick={() => run(() => onSave(text))}>{t('fileViewer.comment')}</Button> : null}
        {onSend ? <Button size="sm" variant="primary" disabled={busy || !text} onClick={() => run(() => onSend(text))}>{t('board.askSend')}</Button> : null}
      </div>
    </div>
  );
}

const ALIGNMENTS: readonly { to: Alignment; label: keyof Dict; path: string }[] = [
  { to: 'left', label: 'manualEdit.textAlignLeft', path: 'M4 4v16M8 7h12v4H8zM8 14h7v4H8z' },
  { to: 'center', label: 'board.alignCenter', path: 'M12 3v3M12 11v2M12 18v3M6 6h12v5H6zM8 13h8v5H8z' },
  { to: 'right', label: 'manualEdit.textAlignRight', path: 'M20 4v16M4 7h12v4H4zM9 14h7v4H9z' },
  { to: 'top', label: 'board.alignTop', path: 'M4 4h16M7 8h4v12H7zM14 8h4v7h-4z' },
  { to: 'middle', label: 'board.alignMiddle', path: 'M3 12h3M11 12h2M18 12h3M6 6h5v12H6zM13 8h5v8h-5z' },
  { to: 'bottom', label: 'board.alignBottom', path: 'M4 20h16M7 4h4v12H7zM14 9h4v7h-4z' },
];

const LineIcon = ({ path }: { path: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);
const SHAPE_TOOLS: readonly { shape: DesignBoardShapeKind | 'arrow'; label: keyof Dict; path: string }[] = [
  { shape: 'rectangle', label: 'sketch.toolRect', path: 'M4 5h16v14H4z' },
  { shape: 'ellipse', label: 'board.ellipse', path: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16' },
  { shape: 'line', label: 'board.line', path: 'M5 19L19 5' },
  { shape: 'arrow', label: 'sketch.toolArrow', path: 'M5 19L19 5M10 5h9v9' },
  { shape: 'path', label: 'sketch.toolPen', path: 'M4 17c3-9 6-9 8-4s5 5 8-6' },
];
const LayerIcon = ({ front = false }: { front?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    <rect x="4" y="4" width="11" height="11" rx="1" fill={front ? 'none' : 'currentColor'} />
    <rect x="9" y="9" width="11" height="11" rx="1" fill={front ? 'currentColor' : 'var(--bg)'} />
  </svg>
);

const CursorIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
    <path d="M5 3l14 8-6 2-3 6z" />
  </svg>
);
const HandIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
  </svg>
);

export function DesignBoard({
  projectId, file, files, readOnly, workspaceContext, onSendTask, comments = NO_COMMENTS,
  onSaveComment, onRemoveComment, onSendComments, onOpenFile, onRefreshFiles,
  focusFile = null, onFocused,
}: DesignBoardProps) {
  const t = useT();
  const path = file.name;
  const contextRef = useRef(workspaceContext);
  contextRef.current = workspaceContext;

  // --- document -----------------------------------------------------------
  const [session, setSession] = useState<BoardSession | null>(null);
  useEffect(() => {
    const next = new BoardSession({
      read: () => fetchDesignBoard(projectId, path, contextRef.current),
      save: (board, revision) => saveDesignBoard(projectId, path, board, revision, contextRef.current),
    });
    setSession(next);
    return next.dispose;
  }, [projectId, path]);
  const state = useSyncExternalStore(
    useCallback((listener: () => void) => session?.subscribe(listener) ?? (() => undefined), [session]),
    () => session?.getState() ?? LOADING,
    () => LOADING,
  );
  // `mtime` moves whenever anyone writes the board: this tab, another, the agent.
  useEffect(() => { void session?.refresh(); }, [session, file.mtime]);

  const { board: whole, status } = state;
  // Everything on screen is one page of the board; edits go to the whole board.
  const [wantedPage, setWantedPage] = useState(() => readPage(pageKey(projectId, path)));
  const pageId = whole?.pages.length ? (whole.pages.find((page) => page.id === wantedPage) ?? whole.pages[0]!).id : undefined;
  const stored = useMemo(() => (whole ? designBoardPageView(whole, pageId) : null), [whole, pageId]);
  const pages = useMemo(() => files.filter((entry) => entry.kind === 'html'), [files]);
  useEffect(() => {
    if (!session || !whole || readOnly) return;
    // Not undoable: undoing it would only make the page come straight back.
    session.commit(addNewDesignBoardScreens(whole, pages.map((page) => page.name)), { undoable: false });
  }, [session, whole, pages, readOnly]);

  const commit = useCallback((change: (board: DesignBoardDocument) => DesignBoardDocument) => {
    const current = session?.getState().board;
    if (session && current && !readOnly) session.commit(change(current));
  }, [session, readOnly]);
  const onPage = pageId ? { page: pageId } : {};

  // --- view ---------------------------------------------------------------
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [gesture, setGestureState] = useState<Gesture | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const setGesture = (next: Gesture | null) => {
    gestureRef.current = next;
    setGestureState(next);
  };
  const [interactiveId, setInteractiveId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  /** The screen whose page elements are being edited. */
  const [pageEditId, setPageEditId] = useState<string | null>(null);
  const pageEditorRef = useRef<BoardPageEditorHandle | null>(null);
  /** The page being played over the whole board. */
  const [played, setPlayed] = useState<string | null>(null);
  const [commentCard, setCommentCard] = useState<CommentCard | null>(null);
  const [sidebar, setSidebar] = useState<HTMLElement | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  const [request, setRequest] = useState('');
  const [sending, setSending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ready = status === 'ready' && stored !== null;
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const measure = () => setSize({ w: surface.clientWidth, h: surface.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [ready]);

  const storageKey = viewportKey(projectId, path, pageId);
  const fittedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!stored || size.w === 0 || fittedKeyRef.current === storageKey) return;
    // An empty board has nothing to fit yet; wait for its first pages.
    if (stored.items.length > 0 || pageId) fittedKeyRef.current = storageKey;
    setViewport(readViewport(storageKey) ?? fitViewport(boardRect(stored), size));
  }, [stored, size, storageKey, pageId]);
  useEffect(() => {
    if (!viewport || fittedKeyRef.current !== storageKey) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(viewport));
      } catch {
        // Remembering the view is a convenience; the board works without it.
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [viewport, storageKey]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const view = viewport ?? { x: 0, y: 0, zoom: 0.5 };
  const board = useMemo(() => (stored ? applyGesture(stored, gesture) : null), [stored, gesture]);
  const byId = useMemo(() => new Map(board?.items.map((item) => [item.id, item]) ?? []), [board]);
  const screens = useMemo(
    () => (board?.items.filter((item): item is DesignBoardScreen => item.type === 'screen') ?? []),
    [board],
  );
  const selectedScreens = screens.filter((screen) => selection.has(screen.id));

  // React must not touch the wheel passively, or the browser zooms the page.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
      const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
      const bounds = surface.getBoundingClientRect();
      const anchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      setViewport((current) => {
        if (!current) return current;
        if (event.ctrlKey || event.metaKey) {
          const step = Math.max(-40, Math.min(40, dy));
          return zoomAt(current, anchor, current.zoom * Math.exp(-step * 0.01));
        }
        return event.shiftKey && dx === 0
          ? { ...current, x: current.x - dy }
          : { ...current, x: current.x - dx, y: current.y - dy };
      });
    };
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, [ready]);

  // --- live pages ---------------------------------------------------------
  const fileByName = useMemo(() => new Map(files.map((entry) => [entry.name, entry])), [files]);
  const pageByName = useMemo(() => new Map(pages.map((page) => [page.name, page])), [pages]);
  // A shared stylesheet changes how pages look without touching them.
  const assetVersion = useMemo(() => files.reduce(
    (latest, entry) => (PAGE_ASSET.test(entry.name) ? Math.max(latest, Math.round(entry.mtime)) : latest), 0,
  ), [files]);
  const urlForFile = useCallback((file: string): string | null => {
    const page = pageByName.get(file);
    return page
      ? boardScreenUrl(projectId, page.name, `${Math.round(page.mtime)}-${page.size}-${assetVersion}`, workspaceContext)
      : null;
  }, [pageByName, projectId, assetVersion, workspaceContext]);

  const urlFor = useCallback((screen: DesignBoardScreen) => urlForFile(screen.file), [urlForFile]);

  const [pictures, setPictures] = useState<ReadonlyMap<string, { url: string; picture: string | null }>>(new Map());
  const onPicture = useCallback((id: string, url: string, picture: string | null) => {
    setPictures((current) => new Map(current).set(id, { url, picture }));
  }, []);
  const picturesNeeded = screens.length > MAX_LIVE_SCREENS;
  const live = useMemo(() => {
    const topLeft = toWorld({ x: 0, y: 0 }, view);
    return chooseLiveScreens({
      screens,
      view: padRect({ ...topLeft, w: size.w / view.zoom, h: size.h / view.zoom }, 200),
      captured: new Set(screens.flatMap((screen) => (
        pictures.has(screen.id) && pictures.get(screen.id)!.url === urlFor(screen) ? [screen.id] : []
      ))),
      pinned: new Set([interactiveId, pageEditId].filter((id) => id !== null)),
      max: MAX_LIVE_SCREENS,
    });
  }, [screens, view.x, view.y, view.zoom, size, pictures, urlFor, interactiveId, pageEditId]);

  // --- pointer ------------------------------------------------------------
  const localPoint = (event: { clientX: number; clientY: number }): Point => {
    const bounds = surfaceRef.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  const targetId = (target: EventTarget | null, attribute: string): string | null => (
    target instanceof Element ? target.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null : null
  );

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!board || !viewport || (event.button !== 0 && event.button !== 1)) return;
    // Moving focus here also commits an open inline editor (blur).
    surfaceRef.current?.focus({ preventScroll: true });
    setAddMenuOpen(false);
    setShapeMenuOpen(false);
    setExportMenuOpen(false);
    const point = localPoint(event);
    const world = toWorld(point, viewport);
    const itemId = targetId(event.target, 'data-board-item');
    if (interactiveId) setInteractiveId(null);
    if (commentCard) setCommentCard(null);
    if (pageEditId && itemId !== pageEditId) void pageEditorRef.current?.close();

    if (event.button === 1 || tool === 'pan' || spaceHeld) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture({ kind: 'pan', start: point, origin: viewport });
      return;
    }
    if (tool === 'note') {
      event.preventDefault();
      const id = `note-${randomUUID()}`;
      commit((current) => ({
        ...current,
        items: [...current.items, {
          type: 'note', id, x: Math.round(world.x), y: Math.round(world.y), ...NOTE_SIZE, text: '', color: 'yellow', ...onPage,
        }],
      }));
      setTool('select');
      setSelection(new Set([id]));
      setEditing({ kind: 'note', id });
      return;
    }
    const shape = drawingTool(tool);
    if (shape) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const id = `shape-${randomUUID()}`;
      const item = shape === 'path' ? freehandShape([world], 0, id) : newShape(shape, world, world, false, id, tool === 'arrow');
      setSelection(new Set());
      setGesture({ kind: 'draw', item, start: world, end: world, points: [world] });
      return;
    }
    // Pages answer the comment tool themselves; between them there is nothing to name.
    if (tool === 'comment') return;
    if (tool === 'connect') {
      if (!itemId) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture({ kind: 'connect', from: itemId, end: world });
      return;
    }

    const connectorId = targetId(event.target, 'data-board-connector');
    if (connectorId) {
      setSelection(new Set([connectorId]));
      return;
    }
    const groupId = targetId(event.target, 'data-board-group');
    const hit = itemId ?? board.items.find((item) => groupId && item.groupId === groupId)?.id;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!hit) {
      const keep = event.shiftKey ? new Set(selection) : new Set<string>();
      setSelection(keep);
      setGesture({ kind: 'marquee', start: world, end: world, keep });
      return;
    }
    const edge = targetId(event.target, 'data-board-resize') as 'x' | 'y' | 'xy' | null;
    if (edge && !readOnly) {
      setGesture({ kind: 'resize', start: world, id: hit, edge, dw: 0, dh: 0 });
      return;
    }
    // Ctrl or Cmd reaches one member of a group.
    const single = event.ctrlKey || event.metaKey;
    const members = single ? new Set([hit]) : expandToGroups(board, new Set([hit]));
    let next = new Set(selection);
    if (event.shiftKey) {
      const remove = selection.has(hit);
      for (const id of members) remove ? next.delete(id) : next.add(id);
    } else if (single || !selection.has(hit)) next = members;
    setSelection(next);
    if (!readOnly && next.has(hit)) setGesture({ kind: 'move', start: world, ids: next, dx: 0, dy: 0, guides: [] });
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gestureRef.current;
    if (!current || !viewport || !board) return;
    const point = localPoint(event);
    if (current.kind === 'pan') {
      setViewport({
        ...current.origin,
        x: current.origin.x + point.x - current.start.x,
        y: current.origin.y + point.y - current.start.y,
      });
      return;
    }
    const world = toWorld(point, viewport);
    if (current.kind === 'connect') setGesture({ ...current, end: world });
    else if (current.kind === 'draw') {
      const { item, start } = current;
      const points = [...current.points, world];
      setGesture({
        ...current,
        end: world,
        points,
        item: item.shape === 'path'
          ? freehandShape(points, 2 / viewport.zoom, item.id)
          : newShape(item.shape, start, world, event.shiftKey, item.id, tool === 'arrow'),
      });
    }
    else if (current.kind === 'marquee') {
      const area = rectFromPoints(current.start, world);
      const inside = board.items.filter((item) => intersects(outerRect(item), area)).map((item) => item.id);
      setSelection(expandToGroups(board, new Set([...current.keep, ...inside])));
      setGesture({ ...current, end: world });
    } else {
      const [dx, dy] = [world.x - current.start.x, world.y - current.start.y];
      const idle = current.kind === 'move' ? !current.dx && !current.dy : !current.dw && !current.dh;
      // A click with a slightly unsteady hand is still a click.
      if (idle && Math.hypot(dx, dy) * viewport.zoom < DRAG_THRESHOLD_PX) return;
      setGesture(current.kind === 'move'
        // Holding Ctrl or Cmd places freely, without settling on neighbours.
        ? {
            ...current,
            ...(event.ctrlKey || event.metaKey || !stored
              ? { dx, dy, guides: [] }
              : snapMove(stored, current.ids, dx, dy, SNAP_PX / viewport.zoom)),
          }
        : { ...current, dw: current.edge === 'y' ? 0 : dx, dh: current.edge === 'x' ? 0 : dy });
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gestureRef.current;
    if (!current) return;
    setGesture(null);
    if (current.kind === 'move' || current.kind === 'resize') {
      commit((latest) => {
        const next = applyGesture(latest, current);
        // Another width breaks text into other lines.
        return current.kind === 'move' ? next : updateItem(next, current.id, (item) => (
          item.type === 'shape' && item.shape === 'text' ? { ...item, h: textBoxHeight(item.text, item.w, item.textSize, item.bold) } : item
        ));
      });
    } else if (current.kind === 'draw') {
      const { item } = current;
      if (item.shape === 'path') {
        // A pencil stays in hand for the next stroke; a tap leaves nothing.
        if (current.points.length > 2) commit((latest) => ({ ...latest, items: [...latest.items, { ...item, ...onPage }] }));
        return;
      }
      commit((latest) => ({ ...latest, items: [...latest.items, { ...item, ...onPage }] }));
      setTool('select');
      setSelection(new Set([item.id]));
      if (item.shape === 'text') setEditing({ kind: 'shape', id: item.id });
    } else if (current.kind === 'connect') {
      // The pointer is captured, so ask the document what is under it.
      const to = targetId(document.elementFromPoint(event.clientX, event.clientY), 'data-board-item');
      if (!to || to === current.from) return;
      const id = `connector-${randomUUID()}`;
      commit((latest) => (
        latest.connectors.some((entry) => entry.from === current.from && entry.to === to)
          ? latest
          : { ...latest, connectors: [...latest.connectors, { id, from: current.from, to }] }
      ));
      setTool('select');
      setSelection(new Set([id]));
    }
  }

  function onDoubleClick(event: { clientX: number; clientY: number }) {
    // The first press captured the pointer, so `event.target` is the surface.
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const connectorId = targetId(target, 'data-board-connector');
    if (connectorId) {
      if (!readOnly) setEditing({ kind: 'connector', id: connectorId });
      return;
    }
    const groupId = targetId(target, 'data-board-group');
    if (groupId) {
      if (!readOnly) setEditing({ kind: 'group', id: groupId });
      return;
    }
    const item = byId.get(targetId(target, 'data-board-item') ?? '');
    if (!item) return;
    if (item.type === 'file') {
      if (fileByName.has(item.file)) onOpenFile(item.file);
    } else if (item.type === 'link') {
      openLink(item);
    } else if (item.type !== 'screen') {
      if (!readOnly && !(item.type === 'shape' && !hasDesignBoardLabel(item.shape))) setEditing({ kind: item.type, id: item.id });
    } else if (targetId(target, 'data-board-title')) {
      if (!readOnly) setEditing({ kind: 'title', id: item.id });
    } else if (urlFor(item)) {
      if (readOnly) runPage(item);
      else editPage(item);
    }
  }

  function chooseTool(next: Tool) {
    // Arrows and freehand lines are for the canvas, so drawing one leaves the page.
    if (pageEditId && drawingTool(next) && !pageDrawingTool(next)) void pageEditorRef.current?.close();
    setTool(next);
  }

  function runPage(screen: DesignBoardScreen) {
    setSelection(new Set([screen.id]));
    setInteractiveId(screen.id);
  }

  /** Bring a screen into view, on whichever board page it is. */
  function showScreen(screen: DesignBoardScreen, room = size) {
    if (screen.page && screen.page !== pageId) openPage(screen.page);
    fittedKeyRef.current = viewportKey(projectId, path, screen.page);
    setSelection(new Set([screen.id]));
    setViewport(fitViewport(outerRect(screen), room, 56));
  }

  const screenOf = (file: string) => whole?.items.find((item): item is DesignBoardScreen => item.type === 'screen' && item.file === file);
  const onOpenPageRef = useRef<(file: string) => void>(() => undefined);
  onOpenPageRef.current = (file) => {
    const target = screenOf(file);
    if (!target) {
      if (pageByName.has(file)) onOpenFile(file);
      return;
    }
    showScreen(target);
    setInteractiveId(target.id);
  };
  const followLink = useCallback((file: string) => onOpenPageRef.current(file), []);
  const leavePage = useCallback(() => {
    setInteractiveId(null);
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);

  /** What the player steps through: this board page, read like a text. */
  const playable = readingOrder(screens.filter((screen) => pageByName.has(screen.file)));
  function play() {
    const first = playable.find((screen) => selection.has(screen.id)) ?? playable[0];
    if (!first) return;
    void pageEditorRef.current?.close();
    setInteractiveId(null);
    setPlayed(first.file);
  }

  function editPage(screen: DesignBoardScreen) {
    // Elements are small on an overview; bring the page up to a workable size.
    showScreen(screen, { w: size.w - EDITOR_WIDTH, h: size.h });
    setTool('select');
    setPageEditId(screen.id);
  }

  // --- actions ------------------------------------------------------------
  const removeSelection = () => {
    commit((current) => removeDesignBoardItems(current, selection));
    setSelection(new Set());
  };
  const selectedItems = board?.items.filter((item) => selection.has(item.id)) ?? [];
  const selectionGroupId = selectedItems.length > 0 && selectedItems.every((item) => (
    item.groupId && item.groupId === selectedItems[0]!.groupId
  )) ? selectedItems[0]!.groupId! : null;
  const groupSelection = () => {
    if (selectedItems.length < 2) return;
    const id = `group-${randomUUID()}`;
    commit((current) => ({
      ...current,
      groups: [...current.groups, { id, title: '' }],
      items: current.items.map((item) => (selection.has(item.id) ? { ...item, groupId: id } : item)),
    }));
  };
  const ungroupSelection = () => commit((current) => ({
    ...current,
    items: current.items.map((item) => {
      if (!selection.has(item.id)) return item;
      const { groupId: _groupId, ...rest } = item;
      return rest as DesignBoardItem;
    }),
  }));
  const setFrame = (frame: DesignBoardFrame) => commit((current) => ({
    ...current,
    items: current.items.map((item) => (
      item.type === 'screen' && selection.has(item.id) ? { ...item, frame, ...DESIGN_BOARD_FRAME_SIZES[frame] } : item
    )),
  }));
  /**
   * Keep files this board is about to write from joining by themselves. They go
   * where they belong in one step, and undoing that step leaves them off.
   */
  const holdBack = (names: readonly string[], hold: boolean) => {
    const current = session?.getState().board;
    if (!session || !current) return;
    const others = current.hiddenFiles.filter((name) => !names.includes(name));
    session.commit({ ...current, hiddenFiles: hold ? [...others, ...names] : others }, { undoable: false });
  };
  const freeName = (make: (index: number) => string, alsoTaken: readonly string[] = []): string => {
    const taken = new Set([...files.map((entry) => entry.name), ...alsoTaken].map((name) => name.toLowerCase()));
    for (let index = 1; ; index += 1) {
      const name = make(index);
      if (!taken.has(name.toLowerCase())) return name;
    }
  };
  const [filing, setFiling] = useState(false);
  async function writePages(task: () => Promise<boolean>) {
    if (readOnly || filing) return;
    setFiling(true);
    try {
      if (!await task()) setNotice(t('workspace.pageCreateFailed'));
      await onRefreshFiles();
    } finally {
      setFiling(false);
    }
  }
  /**
   * Copies of items by the id of the original, with new files behind the
   * screens and cards. Nothing is on the board yet; the caller places them in one step.
   */
  async function copyItems(items: readonly DesignBoardItem[]) {
    const names = new Map<string, string>();
    for (const item of items) {
      const file = designBoardItemFile(item);
      if (!file) continue;
      const [, base, extension] = /^(.*?)(\.dc\.html?|\.sketch\.json|\.[^./]+)$/i.exec(file) ?? ['', file, '.html'];
      names.set(item.id, freeName((index) => `${base}-copy${index === 1 ? '' : `-${index}`}${extension}`, [...names.values()]));
    }
    holdBack([...names.values()], true);
    const copies = new Map<string, DesignBoardItem>();
    const failed: string[] = [];
    for (const item of items) {
      const { groupId: _groupId, page: _page, ...copy } = item;
      const file = designBoardItemFile(item);
      if (!file) {
        copies.set(item.id, { ...copy, id: `${item.type}-${randomUUID()}` } as DesignBoardItem);
        continue;
      }
      const name = names.get(item.id)!;
      const source = fileByName.has(file)
        ? await fetchProjectFileText(projectId, file, { cache: 'no-store', workspaceContext: workspaceContext ?? null })
        : null;
      const saved = source === null ? null : await writeProjectTextFile(projectId, name, source, undefined, workspaceContext);
      const idOf = item.type === 'screen' ? designBoardScreenId : designBoardFileCardId;
      if (saved) copies.set(item.id, { ...copy, id: idOf(saved.name), file: saved.name } as DesignBoardItem);
      else failed.push(name);
    }
    if (failed.length > 0) holdBack(failed, false);
    return { copies, done: failed.length === 0 };
  }
  const duplicateSelection = () => writePages(async () => {
    const { copies, done } = await copyItems(selectedItems);
    if (copies.size === 0) return done;
    commit((current) => {
      const items = [...current.items];
      for (const copy of copies.values()) {
        const spot = designBoardItemFile(copy)
          ? freeDesignBoardSpot(items.filter((item) => item.page === pageId), { ...copy, x: copy.x + copy.w + COPY_GAP })
          : { x: copy.x + 40, y: copy.y + 40 };
        items.push({ ...copy, ...spot, ...onPage });
      }
      return { ...current, items };
    });
    setSelection(new Set([...copies.values()].map((copy) => copy.id)));
    return done;
  });
  const createPage = () => writePages(async () => {
    const name = freeName((index) => `${pagesDir}page-${index}.html`);
    const title = name.split('/').pop()!.replace(/\.html$/, '');
    holdBack([name], true);
    const saved = await writeProjectTextFile(projectId, name, blankPage(title), undefined, workspaceContext);
    if (!saved) {
      holdBack([name], false);
      return false;
    }
    // Look like the page next to it, right of everything there is.
    const like = selectedScreens[0] ?? screens.at(-1);
    const shape = { frame: like?.frame ?? 'none', w: like?.w ?? DESIGN_BOARD_FRAME_SIZES.none.w, h: like?.h ?? DESIGN_BOARD_FRAME_SIZES.none.h };
    const right = boardRect(board ?? { ...stored!, items: [] });
    const place = { ...shape, x: Math.round(right ? right.x + right.w + COPY_GAP : 0), y: Math.round(like?.y ?? 0) };
    commit((current) => addDesignBoardScreen(current, saved.name, { ...place, ...onPage }));
    setSelection(new Set([designBoardScreenId(saved.name)]));
    return true;
  });

  // --- board pages ----------------------------------------------------------
  const boardPages = whole?.pages ?? [];
  function openPage(id: string) {
    if (id === pageId) return;
    void pageEditorRef.current?.close();
    setPageEditId(null);
    setInteractiveId(null);
    setCommentCard(null);
    setEditing(null);
    setGesture(null);
    setSelection(new Set());
    setWantedPage(id);
    try {
      localStorage.setItem(pageKey(projectId, path), id);
    } catch {
      // The board still opens, on its first page.
    }
  }
  const pageName = (index: number) => t('board.pageName', { n: index });
  const pageNames = boardPages.length > 0 ? boardPages.map((page) => page.name) : [pageName(1)];
  const freePageName = (from: number, make: (index: number) => string): string => {
    let index = from;
    while (pageNames.includes(make(index))) index += 1;
    return make(index);
  };
  function addPage() {
    const page = { id: `page-${randomUUID()}`, name: freePageName(pageNames.length + 1, pageName) };
    commit((current) => addDesignBoardPage(current, page, pageName(1)));
    openPage(page.id);
  }
  const duplicatePage = (id: string) => writePages(async () => {
    const source = whole && designBoardPageView(whole, id);
    if (!source) return false;
    const name = boardPages.find((entry) => entry.id === id)?.name ?? pageName(1);
    const page = { id: `page-${randomUUID()}`, name: freePageName(2, (index) => `${name} (${index})`) };
    const { copies, done } = await copyItems(source.items);
    const groups = new Map(source.groups.map((group) => [group.id, `group-${randomUUID()}`]));
    const items = source.items.flatMap((item): DesignBoardItem[] => {
      const copy = copies.get(item.id);
      return copy ? [{ ...copy, page: page.id, ...(item.groupId ? { groupId: groups.get(item.groupId)! } : {}) }] : [];
    });
    commit((current) => {
      const board = addDesignBoardPage(current, page, pageName(1));
      return {
        ...board,
        items: [...board.items, ...items],
        groups: [...board.groups, ...source.groups.map((group) => ({ ...group, id: groups.get(group.id)! }))],
        connectors: [...board.connectors, ...source.connectors.flatMap((connector) => {
          const [from, to] = [copies.get(connector.from)?.id, copies.get(connector.to)?.id];
          return from && to ? [{ ...connector, id: `connector-${randomUUID()}`, from, to }] : [];
        })],
      };
    });
    openPage(page.id);
    return done;
  });
  const reorderPage = (id: string, by: -1 | 1) => commit((current) => {
    const from = current.pages.findIndex((page) => page.id === id);
    const order = [...current.pages];
    const [page] = order.splice(from, 1);
    if (!page || from + by < 0 || from + by > order.length) return current;
    order.splice(from + by, 0, page);
    return { ...current, pages: order };
  });

  const align = (to: Alignment) => commit((current) => alignItems(current, selection, to));

  const zoomBy = (factor: number) => setViewport((current) => (
    current && zoomAt(current, { x: size.w / 2, y: size.h / 2 }, current.zoom * factor)
  ));
  const fit = () => stored && setViewport(fitViewport(boardRect(stored), size));

  // Someone came here from a page: show that page.
  useEffect(() => {
    if (!focusFile || !whole || !stored || size.w === 0) return;
    const screen = whole.items.find((item): item is DesignBoardScreen => item.type === 'screen' && item.file === focusFile);
    if (!screen) {
      // It was taken off the board earlier; asking for it brings it back.
      if (readOnly || !pageByName.has(focusFile)) onFocused?.();
      else commit((current) => addDesignBoardScreen(current, focusFile));
      return;
    }
    if (pageId && screen.page !== pageId) {
      openPage(screen.page!);
      return;
    }
    fittedKeyRef.current = storageKey;
    setSelection(new Set([screen.id]));
    // The bar for the selected page covers the bottom of the canvas.
    setViewport(fitViewport(outerRect(screen), { w: size.w, h: Math.max(size.h - ACTION_BAR_HEIGHT, size.h / 2) }, 40));
    onFocused?.();
  }, [focusFile, whole, stored, size, pageId, storageKey, readOnly, pageByName, commit, onFocused]);

  // A page deleted from the project, or taken off the board, has no editor.
  useEffect(() => {
    if (pageEditId && !screens.some((screen) => screen.id === pageEditId && pageByName.has(screen.file))) setPageEditId(null);
  }, [pageEditId, screens, pageByName]);

  // --- comments -----------------------------------------------------------
  const onCommentTarget = useCallback((screenId: string, target: PreviewCommentTarget) => {
    setCommentCard({ screenId, target });
  }, []);
  const commentsByFile = useMemo(() => {
    const byFile = new Map<string, PreviewComment[]>();
    for (const comment of comments) {
      if (comment.status === 'resolved') continue;
      byFile.set(comment.filePath, [...byFile.get(comment.filePath) ?? [], comment]);
    }
    return byFile;
  }, [comments]);
  async function saveComment(target: PreviewCommentTarget, note: string): Promise<boolean> {
    if (!onSaveComment || !await onSaveComment(target, note, false)) return false;
    setCommentCard(null);
    setNotice(t('chat.comments.savedToast'));
    return true;
  }
  async function sendComment(card: CommentCard, note: string): Promise<boolean> {
    const about = 'saved' in card ? card.saved : card.target;
    // Some prompt modes tell the agent only how many comments there are, so the
    // message itself has to say which element of which page this is about.
    const task = `@${about.filePath} › ${about.text || about.label} (${about.selector})\n${note}`;
    const attachments = 'saved' in card
      ? commentsToAttachments([{ ...card.saved, note: task }])
      : buildBoardCommentAttachments({ target: card.target, notes: [task] });
    await refreshPictures(relatedTo([about.filePath]).files);
    const result = await onSendComments?.(attachments);
    if (!result || result.status === 'rejected') {
      setNotice(t('board.askFailed'));
      return false;
    }
    setCommentCard(null);
    setNotice(t('board.askQueued'));
    return true;
  }

  const presentScreens = selectedScreens.filter((screen) => pageByName.has(screen.file));
  const presentCards = selectedItems.filter((item): item is DesignBoardFileCard => item.type === 'file' && fileByName.has(item.file));
  const cardElement = (card: DesignBoardFileCard) => (
    surfaceRef.current?.querySelector(`[data-board-item="${CSS.escape(card.id)}"]`) ?? null
  );
  /**
   * A sketch file is a list of strokes, which says little about a hand drawing.
   * Save how it looks next to it, under the name its own image export uses.
   */
  async function saveSketchPicture(card: DesignBoardFileCard): Promise<string | null> {
    if (!/\.sketch\.json$/i.test(card.file)) return null;
    const target = card.file.replace(/\.sketch\.json$/i, '.png');
    const existing = fileByName.get(target);
    if (existing && existing.mtime >= fileByName.get(card.file)!.mtime) return target;
    const picture = await cardPicture(card, cardElement(card));
    const base64 = picture && pictureBase64(picture);
    if (!base64) return null;
    return (await writeProjectBase64File(projectId, target, base64, workspaceContext))?.name ?? null;
  }
  /** What goes along with a task about these files because arrows connect it. */
  const relatedTo = (names: readonly string[]) => {
    const found = names.map((name) => relatedOnDesignBoard(stored ?? whole!, name));
    return {
      files: [...new Set(found.flatMap(({ files: linked }) => linked))].filter((name) => fileByName.has(name) && !names.includes(name)),
      notes: new Set(found.flatMap(({ texts }) => texts)).size,
    };
  };
  const refreshPictures = (names: readonly string[]) => Promise.all((stored?.items ?? []).map((item) => (
    item.type === 'file' && names.includes(item.file) && fileByName.has(item.file) ? saveSketchPicture(item).catch(() => null) : null
  )));
  async function sendTasks(tasks: { prompt: string; files: string[] }[]): Promise<boolean> {
    if (!onSendTask || sending || tasks.length === 0) return false;
    setSending(true);
    try {
      await refreshPictures(relatedTo(tasks.flatMap((task) => task.files)).files);
      for (const task of tasks) {
        if (!await onSendTask(task.prompt, task.files)) {
          setNotice(t('board.askFailed'));
          return false;
        }
      }
      setRequest('');
      setNotice(t('board.askQueued'));
      return true;
    } catch {
      setNotice(t('board.askFailed'));
      return false;
    } finally {
      setSending(false);
    }
  }
  const askForEdit = () => {
    const text = request.trim();
    if (!text) return;
    void sendTasks(presentScreens.map((screen) => ({
      files: [screen.file],
      prompt: t('board.editPrompt', { file: screen.file, request: text }),
    })));
  };
  const askForVariants = () => {
    const names = files.map((entry) => entry.name);
    void sendTasks(presentScreens.map((screen) => {
      const targets = designBoardVariantFiles(screen.file, VARIANT_COUNT, names);
      names.push(...targets);
      const prompt = t('board.variantsPrompt', { file: screen.file, targets: targets.join(', ') });
      return { files: [screen.file], prompt: request.trim() ? `${prompt}\n\n${request.trim()}` : prompt };
    }));
  };

  const pagesDir = screens[0]?.file.includes('/') ? `${screens[0].file.split('/').slice(0, -1).join('/')}/` : '';
  async function askForScreen() {
    const sources = presentCards;
    if (sources.length === 0 || sending) return;
    const base = sources[0]!.file.split('/').pop()!.replace(/(?:\.sketch\.json|\.[^.]+)$/i, '');
    const target = freeName(
      (index) => `${pagesDir}${base}${index === 1 ? '' : `-${index}`}.html`,
      // Places kept for pages that are still being made.
      (whole?.items ?? []).flatMap((item) => designBoardItemFile(item) ?? []),
    );
    const pictures = await Promise.all(sources.map((card) => saveSketchPicture(card).catch(() => null)));
    const named = sources.map((card, index) => `@${card.file}${pictures[index] ? ` (@${pictures[index]})` : ''}`);
    const prompt = t('board.screenPrompt', { sources: named.join(', '), target });
    const files = [...sources.map((card) => card.file), ...pictures.filter((name) => name !== null)];
    if (!await sendTasks([{ files, prompt: request.trim() ? `${prompt}\n\n${request.trim()}` : prompt }])) return;
    commit((current) => awaitDesignBoardScreen(current, target, sources));
    const placed = session?.getState().board?.items.filter((item) => (
      designBoardItemFile(item) === target || sources.some((card) => card.id === item.id)
    )) ?? [];
    setSelection(new Set([designBoardScreenId(target)]));
    setViewport(fitViewport(unionRect(placed.map(outerRect)), size));
  }

  async function exportBoard(format: 'png' | 'pdf', onlySelection: boolean) {
    setExportMenuOpen(false);
    if (!stored || exporting) return;
    setExporting(true);
    try {
      const chosen = onlySelection ? boardSelection(stored, selection) : stored;
      const result = format === 'pdf'
        ? await exportBoardPdf(chosen, urlFor)
        : await exportBoardImage(chosen, urlFor, t('board.groupName'), cardElement);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const target = `${path.replace(/\.board\.json$/i, '')}-${stamp}.${format}`;
      const saved = result && await writeProjectBase64File(projectId, target, result.base64, workspaceContext);
      if (!saved) {
        setNotice(t('board.exportFailed'));
        return;
      }
      if (result.failed > 0) setNotice(t('board.exportPartial', { n: result.failed }));
      await onRefreshFiles();
      if (result.failed === 0) onOpenFile(saved.name);
    } catch {
      setNotice(t('board.exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  async function exportArchive() {
    setExportMenuOpen(false);
    if (exporting) return;
    setExporting(true);
    try {
      const saved = await downloadProjectArchive({
        projectId,
        fallbackTitle: path.replace(/\.board\.json$/i, ''),
        workspaceContext: workspaceContext ?? null,
      });
      if (!saved) setNotice(t('board.exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) return;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    // Letters by physical key too, so shortcuts work on a Cyrillic layout.
    const letter = event.code.startsWith('Key') ? event.code.slice(3).toLowerCase() : key;
    const arrows: Record<string, [number, number]> = {
      arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1],
    };
    const onControl = event.target instanceof HTMLElement && event.target.closest('button');
    const toolKey = TOOL_KEYS[event.code];
    // Inside a page only the drawing tools have something to do.
    if (toolKey && !command && !event.altKey && !readOnly && !interactiveId && (!pageEditId || toolKey === 'select' || drawingTool(toolKey))) {
      chooseTool(toolKey);
      event.preventDefault();
      return;
    }
    // While a page is open its elements own the edit keys, not the board.
    if (pageEditId && !pageDrawingTool(tool) && pageEditorRef.current?.press({ key: event.key, code: event.code, command, shift: event.shiftKey })) {
      event.preventDefault();
      return;
    }
    if (pageEditId && key !== 'escape' && !(command && ['=', '+', '-', '0'].includes(key))) return;
    if (event.key === ' ' && !onControl) setSpaceHeld(true);
    else if (key === 'escape') {
      if (commentCard) setCommentCard(null);
      else if (interactiveId) setInteractiveId(null);
      else if (pageEditId && drawingTool(tool)) setTool('select');
      else if (pageEditId) void pageEditorRef.current?.close();
      else if (addMenuOpen) setAddMenuOpen(false);
      else if (shapeMenuOpen) setShapeMenuOpen(false);
      else if (exportMenuOpen) setExportMenuOpen(false);
      else {
        setGesture(null);
        setTool('select');
        setSelection(new Set());
      }
    } else if (command && letter === 'z') event.shiftKey ? session?.redo() : session?.undo();
    else if (command && letter === 'y') session?.redo();
    else if (command && letter === 'a') setSelection(new Set(board?.items.map((item) => item.id)));
    else if (command && letter === 'g') event.shiftKey ? ungroupSelection() : groupSelection();
    else if (command && key === 'enter') play();
    else if (command && letter === 'd') void duplicateSelection();
    else if (selection.size > 0 && (event.code === 'BracketRight' || event.code === 'BracketLeft')) {
      commit((current) => reorderItems(current, selection, event.code === 'BracketRight' ? 'front' : 'back'));
    } else if (command && (key === '=' || key === '+')) zoomBy(1.25);
    else if (command && key === '-') zoomBy(0.8);
    else if (command && key === '0') fit();
    else if ((key === 'delete' || key === 'backspace') && selection.size > 0) removeSelection();
    else if (arrows[key] && selection.size > 0) {
      const [x, y] = arrows[key]!;
      const step = event.shiftKey ? 50 : 10;
      commit((current) => moveItems(current, selection, x * step, y * step));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  if (!board || !stored) {
    return (
      <div className="viewer-empty" data-testid="design-board-state">
        {status === 'error' ? (
          <>
            {t('board.loadFailed')}{' '}
            <Button variant="ghost" size="sm" onClick={() => void session?.refresh()}>{t('preview.retry')}</Button>
          </>
        ) : t('common.loading')}
      </div>
    );
  }

  const scaleBack = 1 / view.zoom;
  /** Put a card on the board and into view: it lands beside what is there. */
  const placeCard = (change: (current: DesignBoardDocument) => DesignBoardDocument) => {
    if (!stored) return;
    setAddMenuOpen(false);
    const before = new Set(stored.items.map((item) => item.id));
    commit(change);
    const next = session?.getState().board;
    if (!next) return;
    setSelection(new Set(next.items.flatMap((item) => (before.has(item.id) ? [] : item.id))));
    setViewport(fitViewport(boardRect(designBoardPageView(next, pageId)), size));
  };
  const addFileCard = (name: string) => placeCard((current) => addDesignBoardFileCard(current, name, onPage));
  const addLink = (to: { board: string } | { project: string }, title: string) => {
    // Readable at the size the board is seen at, also among very large screens.
    const scale = Math.max(1, LINK_WIDTH_PX / view.zoom / DESIGN_BOARD_LINK_SIZE.w);
    const { w, h } = DESIGN_BOARD_LINK_SIZE;
    placeCard((current) => addDesignBoardLink(current, to, title, { ...onPage, w: w * scale, h: h * scale }));
  };
  const openLink = (link: DesignBoardLink) => {
    if (link.project) navigate({ kind: 'project', projectId: link.project, conversationId: null, fileName: null });
    else if (fileByName.has(link.board!)) onOpenFile(link.board!);
  };
  /** One step to undo, so nothing that was on the board is lost. */
  async function arrangeAsCanvas(canvas: string) {
    setAddMenuOpen(false);
    try {
      const { board: arranged } = await fetchDesignBoardStart(projectId, canvas, workspaceContext);
      commit(() => arranged);
      if (arranged.pages[0]) openPage(arranged.pages[0].id);
      setNotice(t('board.arranged'));
    } catch {
      setNotice(t('board.arrangeFailed'));
    }
  }
  const askedAbout = [...presentScreens, ...(presentScreens.length === 0 ? presentCards : [])].map((item) => item.file);
  const alongside = onSendTask && whole ? relatedTo(askedAbout) : { files: [], notes: 0 };
  const commonFrame = selectedScreens.every((screen) => screen.frame === selectedScreens[0]?.frame)
    ? selectedScreens[0]?.frame : undefined;
  const panning = tool === 'pan' || spaceHeld;
  const connecting = gesture?.kind === 'connect' ? byId.get(gesture.from) : undefined;
  const saveLabel = state.saveState === 'error'
    ? t('board.saveFailed')
    : t(state.saveState === 'saving' ? 'sketch.saving' : 'sketch.saved');

  return (
    <div
      className={styles.board}
      data-testid="design-board"
      // Pressing between controls keeps focus here, and the shortcuts with it.
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => { if (event.key === ' ') setSpaceHeld(false); }}
    >
      <div className={styles.toolbar} role="toolbar" aria-label={t('designFiles.kindBoard')}>
        <ToolButton label={t('board.select')} active={tool === 'select'} onClick={() => setTool('select')}><CursorIcon /></ToolButton>
        <ToolButton label={t('board.pan')} active={tool === 'pan'} onClick={() => setTool('pan')}><HandIcon /></ToolButton>
        {readOnly ? null : (
          <>
            <div className={styles.menuAnchor}>
              <ToolButton label={t('board.shapes')} active={shapeMenuOpen || SHAPE_TOOLS.some(({ shape }) => shape === tool)} onClick={() => setShapeMenuOpen(!shapeMenuOpen)}>
                <LineIcon path={(SHAPE_TOOLS.find(({ shape }) => shape === tool) ?? SHAPE_TOOLS[0]!).path} />
              </ToolButton>
              {shapeMenuOpen ? (
                <div className={styles.menu} data-testid="board-shape-menu">
                  {SHAPE_TOOLS.map(({ shape, label, path }) => (
                    <button
                      key={shape}
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        chooseTool(shape);
                        setShapeMenuOpen(false);
                      }}
                    >
                      <LineIcon path={path} /> {t(label)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <ToolButton label={t('sketch.toolText')} active={tool === 'text'} onClick={() => setTool('text')}><LineIcon path="M5 7V5h14v2M12 5v14M9 19h6" /></ToolButton>
            <ToolButton icon="file-text" label={t('board.note')} active={tool === 'note'} onClick={() => setTool('note')} />
            {onSaveComment ? (
              <ToolButton icon="comment" label={t('fileViewer.comment')} active={tool === 'comment'} onClick={() => setTool('comment')} />
            ) : null}
            <ToolButton icon="nodes" label={t('board.connect')} active={tool === 'connect'} onClick={() => setTool('connect')} />
            <span className={styles.separator} />
            <div className={styles.menuAnchor}>
              <ToolButton icon="plus" label={t('board.add')} active={addMenuOpen} onClick={() => setAddMenuOpen(!addMenuOpen)} />
              {addMenuOpen ? (
                <BoardAddMenu
                  projectId={projectId}
                  workspaceContext={workspaceContext}
                  board={whole!}
                  path={file.name}
                  files={files}
                  busy={filing}
                  onAutoAdd={(autoAdd) => commit((current) => ({ ...current, autoAdd }))}
                  onNewPage={() => {
                    setAddMenuOpen(false);
                    void createPage();
                  }}
                  onArrange={(canvas) => void arrangeAsCanvas(canvas)}
                  onLink={addLink}
                  onAddCard={addFileCard}
                  onAddScreen={(name) => commit((current) => addDesignBoardScreen(current, name, onPage))}
                />
              ) : null}
            </div>
            <ToolButton icon="undo" label={t('sketch.undo')} disabled={!state.canUndo} onClick={() => session?.undo()} />
            <ToolButton icon="redo" label={t('board.redo')} disabled={!state.canRedo} onClick={() => session?.redo()} />
          </>
        )}
        <span className={styles.separator} />
        <ToolButton icon="minus" label={t('board.zoomOut')} onClick={() => zoomBy(0.8)} />
        <span className={styles.zoom} data-testid="board-zoom">{Math.round(view.zoom * 100)}%</span>
        <ToolButton icon="plus" label={t('board.zoomIn')} onClick={() => zoomBy(1.25)} />
        <ToolButton icon="maximize" label={t('board.fit')} onClick={fit} />
        <ToolButton icon="play" label={t('board.play')} disabled={playable.length === 0} onClick={play} />
        {readOnly ? null : (
          <>
            <span className={styles.separator} />
            <div className={styles.menuAnchor}>
              <ToolButton
                icon={exporting ? 'spinner' : 'download'}
                label={t('board.export')}
                active={exportMenuOpen}
                disabled={exporting || board.items.length === 0}
                onClick={() => setExportMenuOpen(!exportMenuOpen)}
              />
              {exportMenuOpen ? (
                <div className={styles.menu} data-testid="board-export-menu">
                  <button type="button" className={styles.menuItem} onClick={() => void exportBoard('png', false)}>{t('common.exportImage')}</button>
                  <button type="button" className={styles.menuItem} onClick={() => void exportBoard('pdf', false)}>{t('common.exportPdf')}</button>
                  {selectedItems.length > 0 ? (
                    <button type="button" className={styles.menuItem} onClick={() => void exportBoard('png', true)}>{t('board.exportSelectionImage')}</button>
                  ) : null}
                  {selectedScreens.length > 0 ? (
                    <button type="button" className={styles.menuItem} onClick={() => void exportBoard('pdf', true)}>{t('board.exportSelectionPdf')}</button>
                  ) : null}
                  <button type="button" className={styles.menuItem} onClick={() => void exportArchive()}>{t('common.exportZip')}</button>
                </div>
              ) : null}
            </div>
            <span
              className={state.saveState === 'error' ? styles.saveError : styles.saveState}
              role="status"
              data-testid="board-save-state"
              data-state={state.saveState}
            >
              {saveLabel}
            </span>
          </>
        )}
      </div>

      <div className={styles.workspace}>
      <div
        ref={surfaceRef}
        className={styles.surface}
        dir="ltr"
        tabIndex={0}
        aria-label={path}
        data-testid="board-surface"
        data-tool={panning ? 'pan' : tool}
        data-dragging={gesture ? gesture.kind : undefined}
        style={{
          backgroundSize: `${40 * view.zoom}px ${40 * view.zoom}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setGesture(null)}
        onDoubleClick={onDoubleClick}
        onBlur={() => setSpaceHeld(false)}
      >
        <div
          className={styles.world}
          data-testid="board-world"
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            '--board-unit': `${scaleBack}px`,
          } as CSSProperties}
        >
          {board.groups.map((group) => {
            const rect = groupRect(board, group.id);
            return rect ? (
              <div
                key={group.id}
                className={styles.group}
                data-board-group={group.id}
                style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
              >
                <div className={styles.label} style={{ transform: `scale(${scaleBack}) translateY(-100%)`, maxWidth: rect.w * view.zoom }}>
                  {editing?.kind === 'group' && editing.id === group.id ? (
                    <InlineEditor
                      value={group.title}
                      label={t('board.groupName')}
                      className={styles.labelInput}
                      onDone={(value) => {
                        setEditing(null);
                        if (value !== null) commit((current) => ({
                          ...current,
                          groups: current.groups.map((entry) => (entry.id === group.id ? { ...entry, title: value.trim() } : entry)),
                        }));
                      }}
                    />
                  ) : <strong dir="auto">{group.title || t('board.groupName')}</strong>}
                </div>
              </div>
            ) : null;
          })}

          {/* Sorted by id: reordering the DOM would reload every page moved.
              Paint order comes from z-index instead. */}
          {board.items
            .map((item, index) => ({ item, index }))
            .sort((a, b) => (a.item.id < b.item.id ? -1 : 1))
            .map(({ item, index }) => {
              const selected = selection.has(item.id);
              const position = { left: item.x, top: item.y, width: item.w, height: item.h, zIndex: index + 1 };
              const handles = selected && selection.size === 1 && !readOnly && interactiveId !== item.id && pageEditId !== item.id ? (
                <>
                  <span className={styles.resizeX} data-board-resize="x" />
                  <span className={styles.resizeY} data-board-resize="y" />
                  <span className={styles.resizeXY} data-board-resize="xy" />
                </>
              ) : null;
              if (item.type === 'note') {
                return (
                  <div
                    key={item.id}
                    className={styles.note}
                    data-board-item={item.id}
                    data-selected={selected || undefined}
                    style={{ ...position, ...noteColor(item) }}
                  >
                    {editing?.kind === 'note' && editing.id === item.id ? (
                      <InlineEditor
                        multiline
                        value={item.text}
                        label={t('board.note')}
                        className={styles.noteInput}
                        style={noteTextStyle(item)}
                        onDone={(value) => {
                          setEditing(null);
                          if (value !== null) commit((current) => updateItem(current, item.id, (entry) => (
                            entry.type === 'note' ? { ...entry, text: value } : entry
                          )));
                        }}
                      />
                    ) : <div className={styles.noteText} style={noteTextStyle(item)} dir="auto">{item.text}</div>}
                    {handles}
                  </div>
                );
              }
              if (item.type === 'shape') {
                const isEditing = editing?.kind === 'shape' && editing.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={styles.shape}
                    data-board-item={item.id}
                    data-shape={item.shape}
                    data-color={item.color}
                    data-selected={selected || undefined}
                    style={{ ...position, ...shapeColors(item.color) }}
                  >
                    <ShapeDrawing {...item} rising={item.rising ?? false} hit />
                    {isEditing ? (
                      <InlineEditor
                        multiline
                        value={item.text}
                        label={t('sketch.toolText')}
                        className={styles.shapeInput}
                        style={shapeTextStyle(item)}
                        onDone={(value) => {
                          setEditing(null);
                          const text = value ?? item.text;
                          // Text without a word would be an invisible leftover.
                          if (item.shape === 'text' && !text.trim()) {
                            commit((current) => removeDesignBoardItems(current, new Set([item.id])));
                          } else if (value !== null) commit((current) => updateItem(current, item.id, (entry) => (
                            entry.type === 'shape'
                              ? { ...entry, text, ...(entry.shape === 'text' ? { h: textBoxHeight(text, entry.w, entry.textSize, entry.bold) } : {}) }
                              : entry
                          )));
                        }}
                      />
                    ) : item.text ? <div className={styles.shapeText} style={shapeTextStyle(item)} dir="auto">{item.text}</div> : null}
                    {handles}
                  </div>
                );
              }
              if (item.type === 'link') {
                const gone = item.board !== undefined && !fileByName.has(item.board);
                return (
                  <div
                    key={item.id}
                    className={`${styles.card} ${styles.link}`}
                    data-board-item={item.id}
                    data-link={item.board ?? item.project}
                    data-selected={selected || undefined}
                    style={position}
                  >
                    <div className={styles.linkBody}>
                      <span className={styles.linkTitle} dir="auto">{item.title || (item.board ? boardTitle(item.board) : item.project)}</span>
                      <span className={styles.linkKind}>
                        {t(gone ? 'board.missingFile' : item.board ? 'board.linkToBoard' : 'board.linkToProject')}
                      </span>
                    </div>
                    {handles}
                  </div>
                );
              }
              if (item.type === 'file') {
                return (
                  <div
                    key={item.id}
                    className={styles.card}
                    data-board-item={item.id}
                    data-file={item.file}
                    data-selected={selected || undefined}
                    style={position}
                  >
                    <div className={styles.cardBody}>
                      <BoardFileView
                        projectId={projectId}
                        card={item}
                        file={fileByName.get(item.file)}
                        workspaceContext={workspaceContext}
                        missingLabel={t('board.missingFile')}
                      />
                    </div>
                    <div className={styles.label} style={{ transform: `scale(${scaleBack}) translateY(-100%)`, maxWidth: item.w * view.zoom }}>
                      <span dir="auto">{item.file.split('/').pop()}</span>
                    </div>
                    {handles}
                  </div>
                );
              }
              const inset = FRAME_INSETS[item.frame];
              const url = urlFor(item);
              const captured = pictures.get(item.id);
              const title = screenTitle(item);
              return (
                <div
                  key={item.id}
                  className={styles.screen}
                  data-board-item={item.id}
                  data-file={item.file}
                  data-selected={selected || undefined}
                  data-interactive={interactiveId === item.id || pageEditId === item.id || undefined}
                  style={position}
                >
                  <div
                    className={styles.device}
                    data-frame={item.frame}
                    style={{
                      top: -inset.top, bottom: -inset.bottom, left: -inset.side, right: -inset.side,
                      borderRadius: inset.radius ? inset.radius + inset.side : 12,
                    }}
                  >
                    {item.frame === 'browser' ? (
                      <div className={styles.browserBar}><i /><i /><i /><span>{item.file}</span></div>
                    ) : null}
                  </div>
                  {pageEditId === item.id && pageByName.has(item.file) ? (
                    <div className={styles.page} style={{ borderRadius: inset.radius }}>
                      <BoardPageEditor
                        key={item.file}
                        ref={pageEditorRef}
                        projectId={projectId}
                        file={pageByName.get(item.file)!}
                        workspaceContext={workspaceContext ?? null}
                        sidebar={sidebar}
                        title={title}
                        drawing={pageDrawingTool(tool)}
                        onDrawn={() => setTool('select')}
                        onSaved={onRefreshFiles}
                        onOpenComponent={(name) => {
                          const source = screenOf(name);
                          if (source) editPage(source);
                          else if (pageByName.has(name)) onOpenFile(name);
                        }}
                        onClosed={() => setPageEditId((current) => (current === item.id ? null : current))}
                      />
                    </div>
                  ) : <BoardScreenView
                    screen={item}
                    url={url}
                    live={live.has(item.id)}
                    interactive={interactiveId === item.id}
                    commenting={tool === 'comment'}
                    onCommentTarget={onCommentTarget}
                      onOpenPage={followLink}
                      onEscape={leavePage}
                    picture={captured?.picture ?? undefined}
                    wantsPicture={picturesNeeded && captured?.url !== url}
                    missingLabel={t(item.awaited ? 'board.awaiting' : 'board.missingPage')}
                    title={title}
                    onPicture={onPicture}
                  />}
                  <div
                    className={styles.label}
                    data-board-title="true"
                    style={{ top: -inset.top, transform: `scale(${scaleBack}) translateY(-100%)`, maxWidth: item.w * view.zoom }}
                  >
                    {editing?.kind === 'title' && editing.id === item.id ? (
                      <InlineEditor
                        value={title}
                        label={t('common.rename')}
                        className={styles.labelInput}
                        onDone={(value) => {
                          setEditing(null);
                          if (value !== null && value.trim() !== title) commit((current) => updateItem(current, item.id, (entry) => {
                            const { title: _title, ...rest } = entry as DesignBoardScreen;
                            return value.trim() ? { ...rest, title: value.trim() } : rest;
                          }));
                        }}
                      />
                    ) : <span dir="auto">{title}</span>}
                  </div>
                  {handles}
                  {(commentsByFile.get(item.file) ?? []).map((comment, order) => (
                    <button
                      key={comment.id}
                      type="button"
                      className={styles.pin}
                      style={{
                        left: Math.min(item.w, Math.max(0, comment.position.x + comment.position.width)),
                        top: Math.min(item.h, Math.max(0, comment.position.y)),
                        transform: `translate(-50%, -50%) scale(${scaleBack})`,
                      }}
                      title={comment.note}
                      aria-label={`${t('fileViewer.comment')} ${comment.pinSeq ?? order + 1}`}
                      data-testid="board-comment-pin"
                      onPointerDown={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onClick={() => setCommentCard({ screenId: item.id, saved: comment })}
                    >
                      {comment.pinSeq ?? order + 1}
                    </button>
                  ))}
                </div>
              );
            })}

          <svg className={styles.connectors} style={{ zIndex: board.items.length + 2 }}>
            <defs>
              <marker id="od-board-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>
            {board.connectors.map((connector) => {
              const [from, to] = [byId.get(connector.from), byId.get(connector.to)];
              if (!from || !to) return null;
              const { start, end } = connectorLine(outerRect(from), outerRect(to));
              const line = { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
              return (
                <g key={connector.id} data-board-connector={connector.id} data-selected={selection.has(connector.id) || undefined}>
                  <line {...line} className={styles.connectorHit} />
                  <line {...line} className={styles.connector} markerEnd="url(#od-board-arrow)" />
                </g>
              );
            })}
            {connecting && gesture?.kind === 'connect' ? (
              <line
                className={styles.connector}
                x1={connecting.x + connecting.w / 2}
                y1={connecting.y + connecting.h / 2}
                x2={gesture.end.x}
                y2={gesture.end.y}
                markerEnd="url(#od-board-arrow)"
              />
            ) : null}
          </svg>
          {board.connectors.map((connector) => {
            const [from, to] = [byId.get(connector.from), byId.get(connector.to)];
            const isEditing = editing?.kind === 'connector' && editing.id === connector.id;
            if (!from || !to || (!connector.label && !isEditing)) return null;
            const { middle } = connectorLine(outerRect(from), outerRect(to));
            return (
              <div
                key={connector.id}
                className={styles.connectorLabel}
                data-board-connector={connector.id}
                style={{
                  left: middle.x,
                  top: middle.y,
                  zIndex: board.items.length + 3,
                  transform: `translate(-50%, -50%) scale(${scaleBack})`,
                }}
              >
                {isEditing ? (
                  <InlineEditor
                    value={connector.label ?? ''}
                    label={t('board.connectorLabel')}
                    className={styles.labelInput}
                    onDone={(value) => {
                      setEditing(null);
                      if (value !== null) commit((current) => ({
                        ...current,
                        connectors: current.connectors.map((entry) => {
                          if (entry.id !== connector.id) return entry;
                          const { label: _label, ...rest } = entry;
                          return value.trim() ? { ...rest, label: value.trim() } : rest;
                        }),
                      }));
                    }}
                  />
                ) : <span dir="auto">{connector.label}</span>}
              </div>
            );
          })}
        </div>

        {gesture?.kind === 'move' ? gesture.guides.map(({ axis, at }) => (
          <div
            key={axis}
            className={styles.guide}
            data-testid="board-snap-guide"
            style={axis === 'x'
              ? { left: at * view.zoom + view.x, top: 0, bottom: 0, width: 1 }
              : { top: at * view.zoom + view.y, left: 0, right: 0, height: 1 }}
          />
        )) : null}
        {commentCard ? (() => {
          const screen = byId.get(commentCard.screenId);
          if (!screen) return null;
          const { position } = 'saved' in commentCard ? commentCard.saved : commentCard.target;
          const at = {
            x: (screen.x + Math.min(screen.w, position.x)) * view.zoom + view.x,
            y: (screen.y + Math.min(screen.h, position.y + position.height)) * view.zoom + view.y + 8,
          };
          return (
            <CommentEditor
              key={'saved' in commentCard ? commentCard.saved.id : commentCard.target.elementId}
              card={commentCard}
              style={{
                left: Math.max(8, Math.min(size.w - COMMENT_CARD.w - 8, at.x)),
                top: Math.max(8, Math.min(size.h - COMMENT_CARD.h - 8, at.y)),
              }}
              onSave={'target' in commentCard ? (note) => saveComment(commentCard.target, note) : undefined}
              onSend={onSendComments ? (note) => sendComment(commentCard, note) : undefined}
              onRemove={'saved' in commentCard && onRemoveComment ? async () => {
                if (await onRemoveComment(commentCard.saved.id)) setCommentCard(null);
              } : undefined}
            />
          );
        })() : null}
        {gesture?.kind === 'marquee' ? (() => {
          const rect = rectFromPoints(gesture.start, gesture.end);
          return (
            <div
              className={styles.marquee}
              style={{
                left: rect.x * view.zoom + view.x,
                top: rect.y * view.zoom + view.y,
                width: rect.w * view.zoom,
                height: rect.h * view.zoom,
              }}
            />
          );
        })() : null}
        <BoardPages
          pages={boardPages}
          currentId={pageId}
          readOnly={readOnly}
          busy={filing}
          onOpen={openPage}
          onAdd={addPage}
          onRename={(id, name) => commit((current) => ({
            ...current,
            pages: current.pages.map((page) => (page.id === id ? { ...page, name } : page)),
          }))}
          onDuplicate={(id) => void duplicatePage(id)}
          onMove={reorderPage}
          onRemove={(id) => commit((current) => removeDesignBoardPage(current, id))}
        />
        {board.items.length === 0 ? <p className={styles.empty}>{t('board.empty')}</p> : null}
      </div>
      {pageEditId ? <div ref={setSidebar} className={styles.sidebar} /> : null}
      </div>

      {played ? (
        <BoardPlayer
          screens={playable.map((screen) => ({ file: screen.file, title: screenTitle(screen), w: screen.w, h: screen.h }))}
          startFile={played}
          urlFor={urlForFile}
          onClose={(file) => {
            setPlayed(null);
            const last = screenOf(file);
            if (last) showScreen(last);
            surfaceRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {interactiveId || notice || state.skipped > 0 ? (
        <div className={styles.notice} role="status">
          {notice ?? (interactiveId ? t('board.interactHint') : t('board.skipped', { n: state.skipped }))}
        </div>
      ) : null}

      {!readOnly && selection.size > 0 && !gesture && !interactiveId && !pageEditId ? (
        <div className={styles.panel} data-testid="board-selection-panel">
          <div className={styles.panelRow}>
            {selectedScreens.length > 0 ? (
              <select
                className={styles.frameSelect}
                aria-label={t('board.frame')}
                value={commonFrame ?? ''}
                onChange={(event) => setFrame(event.target.value as DesignBoardFrame)}
              >
                {commonFrame ? null : <option value="" disabled>{t('board.frame')}</option>}
                {DESIGN_BOARD_FRAMES.map((frame) => (
                  <option key={frame} value={frame}>{t(FRAME_LABELS[frame])}</option>
                ))}
              </select>
            ) : null}
            {presentScreens.length === 1 && selection.size === 1 ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => editPage(presentScreens[0]!)}>{t('board.editPage')}</Button>
                <Button variant="ghost" size="sm" onClick={play}>{t('board.play')}</Button>
                <Button variant="ghost" size="sm" onClick={() => runPage(presentScreens[0]!)}>{t('board.usePage')}</Button>
                <Button variant="ghost" size="sm" onClick={() => onOpenFile(presentScreens[0]!.file)}>{t('board.openPage')}</Button>
              </>
            ) : null}
            {selectedItems.length === 1 && selectedItems[0]!.type === 'link' ? (
              <Button variant="ghost" size="sm" onClick={() => openLink(selectedItems[0] as DesignBoardLink)}>{t('board.openFile')}</Button>
            ) : null}
            {presentCards.length === 1 && selection.size === 1 ? (
              <Button variant="ghost" size="sm" onClick={() => onOpenFile(presentCards[0]!.file)}>{t('board.openFile')}</Button>
            ) : null}
            {selectedItems.length === 1 && (selectedItems[0]!.type === 'note' || selectedItems[0]!.type === 'shape') ? (
              <Button variant="ghost" size="sm" onClick={() => commit((current) => updateItem(current, selectedItems[0]!.id, nextColor))}>
                {t('sketch.color')}
              </Button>
            ) : null}
            {selectedItems.length === 1 && selectedItems[0]!.type === 'shape' && hasDesignBoardLabel(selectedItems[0]!.shape) ? (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={selectedItems[0]!.bold === true}
                onClick={() => commit((current) => updateItem(current, selectedItems[0]!.id, (item) => {
                  if (item.type !== 'shape') return item;
                  const { bold, ...rest } = item;
                  const next = bold ? rest : { ...rest, bold: true as const };
                  return next.shape === 'text' ? { ...next, h: textBoxHeight(next.text, next.w, next.textSize, !bold) } : next;
                }))}
              >
                {t('board.bold')}
              </Button>
            ) : null}
            {selectionGroupId ? (
              <Button variant="ghost" size="sm" onClick={ungroupSelection}>{t('board.ungroup')}</Button>
            ) : selectedItems.length > 1 ? (
              <Button variant="ghost" size="sm" onClick={groupSelection}>{t('board.group')}</Button>
            ) : null}
            {selectedItems.length > 0 ? (
              <>
                <Button variant="ghost" size="sm" disabled={filing} onClick={() => void duplicateSelection()}>{t('board.duplicate')}</Button>
                <ToolButton label={t('board.bringToFront')} onClick={() => commit((current) => reorderItems(current, selection, 'front'))}><LayerIcon front /></ToolButton>
                <ToolButton label={t('board.sendToBack')} onClick={() => commit((current) => reorderItems(current, selection, 'back'))}><LayerIcon /></ToolButton>
              </>
            ) : null}
            {selectedItems.length > 1 ? ALIGNMENTS.map(({ to, label, path }) => (
              <ToolButton key={to} label={t(label)} onClick={() => align(to)}><LineIcon path={path} /></ToolButton>
            )) : null}
            {selectedItems.length > 2 ? (
              <>
                <ToolButton label={t('board.distributeHorizontally')} onClick={() => commit((current) => distributeItems(current, selection, 'x'))}><LineIcon path="M4 4v16M20 4v16M10 8h4v8h-4z" /></ToolButton>
                <ToolButton label={t('board.distributeVertically')} onClick={() => commit((current) => distributeItems(current, selection, 'y'))}><LineIcon path="M4 4h16M4 20h16M8 10h8v4H8z" /></ToolButton>
              </>
            ) : null}
            {selectedItems.length > 0 && boardPages.length > 1 ? (
              <select
                className={styles.frameSelect}
                aria-label={t('board.moveToPage')}
                value=""
                onChange={(event) => {
                  const target = event.target.value;
                  commit((current) => moveToDesignBoardPage(current, selection, target));
                  openPage(target);
                }}
              >
                <option value="" disabled>{t('board.moveToPage')}</option>
                {boardPages.filter((page) => page.id !== pageId).map((page) => (
                  <option key={page.id} value={page.id}>{page.name}</option>
                ))}
              </select>
            ) : null}
            <Button variant="ghost" size="sm" onClick={removeSelection}>{t('board.remove')}</Button>
          </div>
          {alongside.files.length > 0 || alongside.notes > 0 ? (
            <p className={styles.alongside} dir="auto" data-testid="board-alongside">
              {t('board.alongside', {
                items: [
                  ...alongside.files.map((name) => name.split('/').pop()!),
                  ...(alongside.notes > 0 ? [t('board.noteCount', { n: alongside.notes })] : []),
                ].join(', '),
              })}
            </p>
          ) : null}
          {onSendTask && presentScreens.length > 0 ? (
            <form
              className={styles.ask}
              onSubmit={(event) => {
                event.preventDefault();
                askForEdit();
              }}
            >
              <input
                value={request}
                dir="auto"
                placeholder={t('board.askPlaceholder')}
                aria-label={t('board.askPlaceholder')}
                onChange={(event) => setRequest(event.target.value)}
              />
              <Button size="sm" variant="secondary" disabled={sending} onClick={askForVariants}>{t('board.makeVariants')}</Button>
              <Button size="sm" variant="primary" type="submit" disabled={sending || !request.trim()}>{t('board.askSend')}</Button>
            </form>
          ) : null}
          {onSendTask && presentScreens.length === 0 && presentCards.length > 0 ? (
            <form
              className={styles.ask}
              onSubmit={(event) => {
                event.preventDefault();
                void askForScreen();
              }}
            >
              <input
                value={request}
                dir="auto"
                placeholder={t('board.makeScreenPlaceholder')}
                aria-label={t('board.makeScreenPlaceholder')}
                onChange={(event) => setRequest(event.target.value)}
              />
              <Button size="sm" variant="primary" type="submit" disabled={sending}>{t('board.makeScreen')}</Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

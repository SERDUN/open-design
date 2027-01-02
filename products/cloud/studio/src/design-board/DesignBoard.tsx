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
import { Button } from 'open-design-ui/button';
import {
  DESIGN_BOARD_FRAMES,
  DESIGN_BOARD_FRAME_SIZES,
  DESIGN_BOARD_NOTE_COLORS,
  addDesignBoardScreen,
  addNewDesignBoardScreens,
  designBoardVariantFiles,
  removeDesignBoardItems,
  type DesignBoardDocument,
  type DesignBoardFrame,
  type DesignBoardItem,
  type DesignBoardScreen,
} from '../../../shared/design-board';
import type { PreviewComment, PreviewCommentTarget } from './host/comments';
import { useT } from './host/i18n';
import { fetchDesignBoard, saveDesignBoard } from './host/boards';
import { downloadFile } from './host/files';
import type { ProjectFile } from './host/files';
import { randomUUID } from './host/uuid';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { Icon, type IconName } from './host/Icon';
import { BoardPageEditor, type BoardPageEditorHandle } from './BoardPageEditor';
import { BoardScreenView } from './BoardScreenView';
import { exportBoardImage, screenTitle } from './board-export';
import {
  FRAME_INSETS,
  boardRect,
  chooseLiveScreens,
  connectorLine,
  expandToGroups,
  fitViewport,
  groupRect,
  intersects,
  moveItems,
  outerRect,
  padRect,
  rectFromPoints,
  resizeItem,
  toWorld,
  zoomAt,
  type Point,
  type Viewport,
} from './board-geometry';
import { boardScreenUrl } from './board-screen-url';
import { BoardSession, type BoardSessionState } from './board-session';
import { BOARD_PAPER } from './host/paper';
import styles from './DesignBoard.module.css';

type Tool = 'select' | 'pan' | 'note' | 'connect' | 'comment';

/** What the comment card is about: a new spot on a page, or a saved comment. */
type CommentCard =
  | { screenId: string; target: PreviewCommentTarget }
  | { screenId: string; saved: PreviewComment };

type Gesture =
  | { kind: 'pan'; start: Point; origin: Viewport }
  | { kind: 'move'; start: Point; ids: Set<string>; dx: number; dy: number }
  | { kind: 'resize'; start: Point; id: string; edge: 'x' | 'y' | 'xy'; dw: number; dh: number }
  | { kind: 'marquee'; start: Point; end: Point; keep: Set<string> }
  | { kind: 'connect'; from: string; end: Point };

interface Editing {
  kind: 'note' | 'title' | 'group' | 'connector';
  id: string;
}

/** With no chat on screen a task is copied, for the person to give to their agent. */
export type TaskResult = 'sent' | 'copied' | false;
export interface BoardTask { prompt: string; files: string[] }
const TASK_NOTICE = { sent: 'Task queued for the agent', copied: 'Task copied. Paste it to your Agent.' } as const;

export interface DesignBoardProps {
  projectId: string;
  file: ProjectFile;
  files: readonly ProjectFile[];
  readOnly: boolean;
  /** Queues a chat task about these pages. Absent when chat cannot take one. */
  onSendTask?: ((tasks: BoardTask[]) => Promise<TaskResult>) | undefined;
  comments?: readonly PreviewComment[] | undefined;
  onSaveComment?: ((target: PreviewCommentTarget, note: string) => Promise<boolean>) | undefined;
  onRemoveComment?: ((commentId: string) => Promise<boolean>) | undefined;
  onOpenFile: (name: string) => void;
  onRefreshFiles: () => Promise<unknown> | unknown;
}

const NO_COMMENTS: readonly PreviewComment[] = [];
const MAX_LIVE_SCREENS = 12;
/** Keep in step with `.sidebar` in the stylesheet. */
const EDITOR_WIDTH = 330;
const VARIANT_COUNT = 3;
const DRAG_THRESHOLD_PX = 3;
const NOTE_SIZE = { w: 280, h: 160 };
const PAGE_ASSET = /\.(css|m?js|jsx|svg|png|jpe?g|webp|gif|avif|woff2?)$/i;
const LOADING: BoardSessionState = {
  status: 'loading', board: null, saveState: 'saved', skipped: 0, canUndo: false, canRedo: false,
};
const FRAME_LABELS: Record<DesignBoardFrame, string> = {
  none: 'No frame',
  phone: 'Phone',
  tablet: 'Tablet',
  desktop: 'Desktop',
  browser: 'Browser',
};

/** Short and stable, for addresses only. */
function hashText(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 33) ^ text.charCodeAt(index);
  return (hash >>> 0).toString(36);
}

function viewportKey(projectId: string, path: string): string {
  return `od:board-viewport:${projectId}:${path}`;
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
  return board;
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
      size="xs"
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
        placeholder={t('Comment on this element…')}
        aria-label={t('Comment on this element…')}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className={styles.commentActions}>
        {onRemove ? <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(onRemove)}>{t('Delete')}</Button> : null}
        {onSave ? <Button size="xs" variant="secondary" disabled={busy || !text} onClick={() => run(() => onSave(text))}>{t('Comment')}</Button> : null}
        {onSend ? <Button size="xs" variant="primary" disabled={busy || !text} onClick={() => run(() => onSend(text))}>{t('Send to agent')}</Button> : null}
      </div>
    </div>
  );
}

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
  projectId, file, files, readOnly, onSendTask, comments = NO_COMMENTS,
  onSaveComment, onRemoveComment, onOpenFile, onRefreshFiles,
}: DesignBoardProps) {
  const t = useT();
  const path = file.name;

  // --- document -----------------------------------------------------------
  const [session, setSession] = useState<BoardSession | null>(null);
  useEffect(() => {
    const next = new BoardSession({
      read: () => fetchDesignBoard(projectId, path),
      save: (board, revision) => saveDesignBoard(projectId, path, board, revision),
    });
    setSession(next);
    return next.dispose;
  }, [projectId, path]);
  const state = useSyncExternalStore(
    useCallback((listener: () => void) => session?.subscribe(listener) ?? (() => undefined), [session]),
    () => session?.getState() ?? LOADING,
    () => LOADING,
  );
  // Anyone may write the board: this tab, another, the agent.
  useVisibilityPolling(() => session?.refresh(), { enabled: session !== null, intervalMs: 2500 });

  const { board: stored, status } = state;
  const pages = useMemo(() => files.filter((entry) => entry.kind === 'html'), [files]);
  useEffect(() => {
    if (!session || !stored || readOnly) return;
    // Not undoable: undoing it would only make the page come straight back.
    session.commit(addNewDesignBoardScreens(stored, pages.map((page) => page.name)), { undoable: false });
  }, [session, stored, pages, readOnly]);

  const commit = useCallback((change: (board: DesignBoardDocument) => DesignBoardDocument) => {
    const current = session?.getState().board;
    if (session && current && !readOnly) session.commit(change(current));
  }, [session, readOnly]);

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
  const [commentCard, setCommentCard] = useState<CommentCard | null>(null);
  const [sidebar, setSidebar] = useState<HTMLElement | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [request, setRequest] = useState('');
  const [sending, setSending] = useState(false);
  const [exporting, setExporting] = useState(false);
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

  const storageKey = viewportKey(projectId, path);
  const fittedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!stored || size.w === 0 || fittedKeyRef.current === storageKey) return;
    // An empty board has nothing to fit yet; wait for its first pages.
    if (stored.items.length > 0) fittedKeyRef.current = storageKey;
    setViewport(readViewport(storageKey) ?? fitViewport(boardRect(stored), size));
  }, [stored, size, storageKey]);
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
  const pageByName = useMemo(() => new Map(pages.map((page) => [page.name, page])), [pages]);
  // A shared stylesheet changes how pages look without touching them.
  const assetVersion = useMemo(() => files.reduce(
    (all, entry) => (PAGE_ASSET.test(entry.name) ? hashText(all + entry.version) : all), '',
  ), [files]);
  const urlFor = useCallback((screen: DesignBoardScreen): string | null => {
    const page = pageByName.get(screen.file);
    return page
      ? boardScreenUrl(projectId, page.name, `${page.version}-${assetVersion}`)
      : null;
  }, [pageByName, projectId, assetVersion]);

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
          type: 'note', id, x: Math.round(world.x), y: Math.round(world.y), ...NOTE_SIZE, text: '', color: 'yellow',
        }],
      }));
      setTool('select');
      setSelection(new Set([id]));
      setEditing({ kind: 'note', id });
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
    const members = expandToGroups(board, new Set([hit]));
    let next = new Set(selection);
    if (event.shiftKey) {
      const remove = selection.has(hit);
      for (const id of members) remove ? next.delete(id) : next.add(id);
    } else if (!selection.has(hit)) next = members;
    setSelection(next);
    if (!readOnly && next.has(hit)) setGesture({ kind: 'move', start: world, ids: next, dx: 0, dy: 0 });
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
        ? { ...current, dx, dy }
        : { ...current, dw: current.edge === 'y' ? 0 : dx, dh: current.edge === 'x' ? 0 : dy });
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gestureRef.current;
    if (!current) return;
    setGesture(null);
    if (current.kind === 'move' || current.kind === 'resize') {
      commit((latest) => applyGesture(latest, current));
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
    if (item.type === 'note') {
      if (!readOnly) setEditing({ kind: 'note', id: item.id });
    } else if (targetId(target, 'data-board-title')) {
      if (!readOnly) setEditing({ kind: 'title', id: item.id });
    } else if (urlFor(item)) {
      if (readOnly) runPage(item);
      else editPage(item);
    }
  }

  function runPage(screen: DesignBoardScreen) {
    setSelection(new Set([screen.id]));
    setInteractiveId(screen.id);
  }

  function editPage(screen: DesignBoardScreen) {
    setSelection(new Set([screen.id]));
    setTool('select');
    setPageEditId(screen.id);
    // Elements are small on an overview; bring the page up to a workable size.
    setViewport(fitViewport(outerRect(screen), { w: size.w - EDITOR_WIDTH, h: size.h }, 56));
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
  const zoomBy = (factor: number) => setViewport((current) => (
    current && zoomAt(current, { x: size.w / 2, y: size.h / 2 }, current.zoom * factor)
  ));
  const fit = () => stored && setViewport(fitViewport(boardRect(stored), size));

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
      byFile.set(comment.filePath, [...byFile.get(comment.filePath) ?? [], comment]);
    }
    return byFile;
  }, [comments]);
  async function saveComment(target: PreviewCommentTarget, note: string): Promise<boolean> {
    if (!onSaveComment || !await onSaveComment(target, note)) return false;
    setCommentCard(null);
    setNotice(t('Comment saved'));
    return true;
  }
  async function sendComment(card: CommentCard, note: string): Promise<boolean> {
    const about = 'saved' in card ? card.saved : card.target;
    const element = 'saved' in card ? card.saved.source.anchor.element : card.target.anchor.element;
    const task = `@${about.filePath}${element ? ` › ${element.text || element.label} (${element.selector})` : ''}\n${note}`;
    const sent = await onSendTask?.([{ prompt: task, files: [about.filePath] }]);
    setNotice(t(sent ? TASK_NOTICE[sent] : 'The task could not be sent'));
    if (!sent) return false;
    setCommentCard(null);
    return true;
  }

  const presentScreens = selectedScreens.filter((screen) => pageByName.has(screen.file));
  async function sendTasks(tasks: BoardTask[]) {
    if (!onSendTask || sending || tasks.length === 0) return;
    setSending(true);
    try {
      const sent = await onSendTask(tasks);
      setNotice(t(sent ? TASK_NOTICE[sent] : 'The task could not be sent'));
      if (!sent) return;
      setRequest('');
    } catch {
      setNotice(t('The task could not be sent'));
    } finally {
      setSending(false);
    }
  }
  const askForEdit = () => {
    const text = request.trim();
    if (!text) return;
    void sendTasks(presentScreens.map((screen) => ({
      files: [screen.file],
      prompt: t('Change the page @{file}: {request}', { file: screen.file, request: text }),
    })));
  };
  const askForVariants = () => {
    const names = files.map((entry) => entry.name);
    void sendTasks(presentScreens.map((screen) => {
      const targets = designBoardVariantFiles(screen.file, VARIANT_COUNT, names);
      names.push(...targets);
      const prompt = t('Create 3 clearly different design variants of the page @{file}. Leave the original unchanged and save each variant as its own new file: {targets}', { file: screen.file, targets: targets.join(', ') });
      return { files: [screen.file], prompt: request.trim() ? `${prompt}\n\n${request.trim()}` : prompt };
    }));
  };

  async function exportImage() {
    if (!stored || exporting) return;
    setExporting(true);
    try {
      const result = await exportBoardImage(stored, urlFor, t('Group'));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const target = `${path.split('/').pop()!.replace(/\.board\.json$/i, '')}-${stamp}.png`;
      if (!result) {
        setNotice(t('Image capture failed. Please try again or use your browser\'s screenshot tool.'));
        return;
      }
      downloadFile(target, new Blob([Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0))], {
        type: 'image/png',
      }));
      if (result.failed > 0) setNotice(t('Image saved, but {n} screens could not be captured', { n: result.failed }));
    } catch {
      setNotice(t('Image capture failed. Please try again or use your browser\'s screenshot tool.'));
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
    // While a page is open its elements own the edit keys, not the board.
    if (pageEditId && key !== 'escape' && !(command && ['=', '+', '-', '0'].includes(key))) return;
    if (event.key === ' ' && !onControl) setSpaceHeld(true);
    else if (key === 'escape') {
      if (commentCard) setCommentCard(null);
      else if (interactiveId) setInteractiveId(null);
      else if (pageEditId) void pageEditorRef.current?.close();
      else if (addMenuOpen) setAddMenuOpen(false);
      else {
        setGesture(null);
        setTool('select');
        setSelection(new Set());
      }
    } else if (command && letter === 'z') event.shiftKey ? session?.redo() : session?.undo();
    else if (command && letter === 'y') session?.redo();
    else if (command && letter === 'a') setSelection(new Set(board?.items.map((item) => item.id)));
    else if (command && letter === 'g') event.shiftKey ? ungroupSelection() : groupSelection();
    else if (command && (key === '=' || key === '+')) zoomBy(1.25);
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
            {t('This board could not be opened')}{' '}
            <Button variant="ghost" size="xs" onClick={() => void session?.refresh()}>{t('Retry')}</Button>
          </>
        ) : t('Loading…')}
      </div>
    );
  }

  const scaleBack = 1 / view.zoom;
  const missingPages = pages.filter((page) => !screens.some((screen) => screen.file === page.name));
  const commonFrame = selectedScreens.every((screen) => screen.frame === selectedScreens[0]?.frame)
    ? selectedScreens[0]?.frame : undefined;
  const panning = tool === 'pan' || spaceHeld;
  const connecting = gesture?.kind === 'connect' ? byId.get(gesture.from) : undefined;
  const saveLabel = state.saveState === 'error'
    ? t('Not saved yet. Your changes are kept here and saving will be retried.')
    : t(state.saveState === 'saving' ? 'Saving…' : 'Saved');

  return (
    <div
      className={styles.board}
      style={BOARD_PAPER}
      data-testid="design-board"
      onKeyDown={onKeyDown}
      onKeyUp={(event) => { if (event.key === ' ') setSpaceHeld(false); }}
    >
      <div className={styles.toolbar} role="toolbar" aria-label={t('Board')}>
        <ToolButton label={t('Select')} active={tool === 'select'} onClick={() => setTool('select')}><CursorIcon /></ToolButton>
        <ToolButton label={t('Pan')} active={tool === 'pan'} onClick={() => setTool('pan')}><HandIcon /></ToolButton>
        {readOnly ? null : (
          <>
            <ToolButton icon="file-text" label={t('Note')} active={tool === 'note'} onClick={() => setTool('note')} />
            {onSaveComment ? (
              <ToolButton icon="comment" label={t('Comment')} active={tool === 'comment'} onClick={() => setTool('comment')} />
            ) : null}
            <ToolButton icon="nodes" label={t('Connect')} active={tool === 'connect'} onClick={() => setTool('connect')} />
            <span className={styles.separator} />
            <div className={styles.menuAnchor}>
              <ToolButton icon="plus" label={t('Add screen')} active={addMenuOpen} onClick={() => setAddMenuOpen(!addMenuOpen)} />
              {addMenuOpen ? (
                <div className={styles.menu} data-testid="board-add-menu">
                  <label className={styles.menuToggle}>
                    <input
                      type="checkbox"
                      checked={board.autoAdd}
                      onChange={(event) => {
                        const autoAdd = event.target.checked;
                        commit((current) => ({ ...current, autoAdd }));
                      }}
                    />
                    <span>{t('Add new pages automatically')}</span>
                  </label>
                  {missingPages.length === 0 ? <p className={styles.menuEmpty}>{t('All pages are already on the board')}</p> : null}
                  {missingPages.map((page) => (
                    <Button variant="plain"
                      key={page.name}
                      type="button"
                      className={styles.menuItem}
                      onClick={() => commit((current) => addDesignBoardScreen(current, page.name))}
                    >
                      {page.name}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
            <ToolButton icon="undo" label={t('Undo')} disabled={!state.canUndo} onClick={() => session?.undo()} />
            <ToolButton icon="redo" label={t('Redo')} disabled={!state.canRedo} onClick={() => session?.redo()} />
          </>
        )}
        <span className={styles.separator} />
        <ToolButton icon="minus" label={t('Zoom out')} onClick={() => zoomBy(0.8)} />
        <span className={styles.zoom} data-testid="board-zoom">{Math.round(view.zoom * 100)}%</span>
        <ToolButton icon="plus" label={t('Zoom in')} onClick={() => zoomBy(1.25)} />
        <ToolButton icon="maximize" label={t('Fit to view')} onClick={fit} />
        {readOnly ? null : (
          <>
            <span className={styles.separator} />
            <ToolButton
              icon={exporting ? 'spinner' : 'download'}
              label={t('Export as image')}
              disabled={exporting || board.items.length === 0}
              onClick={() => void exportImage()}
            />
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
                      label={t('Group')}
                      className={styles.labelInput}
                      onDone={(value) => {
                        setEditing(null);
                        if (value !== null) commit((current) => ({
                          ...current,
                          groups: current.groups.map((entry) => (entry.id === group.id ? { ...entry, title: value.trim() } : entry)),
                        }));
                      }}
                    />
                  ) : <strong dir="auto">{group.title || t('Group')}</strong>}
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
                    data-color={item.color}
                    data-selected={selected || undefined}
                    style={position}
                  >
                    {editing?.kind === 'note' && editing.id === item.id ? (
                      <InlineEditor
                        multiline
                        value={item.text}
                        label={t('Note')}
                        className={styles.noteInput}
                        onDone={(value) => {
                          setEditing(null);
                          if (value !== null) commit((current) => updateItem(current, item.id, (entry) => (
                            entry.type === 'note' ? { ...entry, text: value } : entry
                          )));
                        }}
                      />
                    ) : <div className={styles.noteText} dir="auto">{item.text}</div>}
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
                        sidebar={sidebar}
                        title={title}
                        onSaved={onRefreshFiles}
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
                    picture={captured?.picture ?? undefined}
                    wantsPicture={picturesNeeded && captured?.url !== url}
                    missingLabel={t('This page no longer exists')}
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
                        label={t('Rename')}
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
                    <Button variant="plain"
                      key={comment.id}
                      type="button"
                      className={styles.pin}
                      style={{
                        left: Math.min(item.w, Math.max(0, comment.position.x + comment.position.width)),
                        top: Math.min(item.h, Math.max(0, comment.position.y)),
                        transform: `translate(-50%, -50%) scale(${scaleBack})`,
                      }}
                      title={comment.note}
                      aria-label={`${t('Comment')} ${order + 1}`}
                      data-testid="board-comment-pin"
                      onPointerDown={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onClick={() => setCommentCard({ screenId: item.id, saved: comment })}
                    >
                      {order + 1}
                    </Button>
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
                    label={t('Arrow label')}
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
              onSend={onSendTask ? (note) => sendComment(commentCard, note) : undefined}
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
        {board.items.length === 0 ? <p className={styles.empty}>{t('No pages yet. New pages will appear here.')}</p> : null}
      </div>
      {pageEditId ? <div ref={setSidebar} className={styles.sidebar} /> : null}
      </div>

      {interactiveId || notice || state.skipped > 0 ? (
        <div className={styles.notice} role="status">
          {notice ?? (interactiveId ? t('You are using the page. Press Esc to return to the board.') : t('{n} unreadable items were skipped', { n: state.skipped }))}
        </div>
      ) : null}

      {!readOnly && selection.size > 0 && !gesture && !interactiveId && !pageEditId ? (
        <div className={styles.panel} data-testid="board-selection-panel">
          <div className={styles.panelRow}>
            {selectedScreens.length > 0 ? (
              <select
                className={styles.frameSelect}
                aria-label={t('Device frame')}
                value={commonFrame ?? ''}
                onChange={(event) => setFrame(event.target.value as DesignBoardFrame)}
              >
                {commonFrame ? null : <option value="" disabled>{t('Device frame')}</option>}
                {DESIGN_BOARD_FRAMES.map((frame) => (
                  <option key={frame} value={frame}>{t(FRAME_LABELS[frame])}</option>
                ))}
              </select>
            ) : null}
            {presentScreens.length === 1 && selection.size === 1 ? (
              <>
                <Button variant="ghost" size="xs" onClick={() => editPage(presentScreens[0]!)}>{t('Edit page')}</Button>
                <Button variant="ghost" size="xs" onClick={() => runPage(presentScreens[0]!)}>{t('Use page')}</Button>
                <Button variant="ghost" size="xs" onClick={() => onOpenFile(presentScreens[0]!.file)}>{t('Open page')}</Button>
              </>
            ) : null}
            {selectedItems.length === 1 && selectedItems[0]!.type === 'note' ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => commit((current) => updateItem(current, selectedItems[0]!.id, (item) => (
                  item.type === 'note'
                    ? { ...item, color: DESIGN_BOARD_NOTE_COLORS[(DESIGN_BOARD_NOTE_COLORS.indexOf(item.color) + 1) % DESIGN_BOARD_NOTE_COLORS.length]! }
                    : item
                )))}
              >
                {t('Color')}
              </Button>
            ) : null}
            {selectionGroupId ? (
              <Button variant="ghost" size="xs" onClick={ungroupSelection}>{t('Ungroup')}</Button>
            ) : selectedItems.length > 1 ? (
              <Button variant="ghost" size="xs" onClick={groupSelection}>{t('Group')}</Button>
            ) : null}
            <Button variant="ghost" size="xs" onClick={removeSelection}>{t('Remove from board')}</Button>
          </div>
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
                placeholder={t('What should change on this screen?')}
                aria-label={t('What should change on this screen?')}
                onChange={(event) => setRequest(event.target.value)}
              />
              <Button size="xs" variant="secondary" disabled={sending} onClick={askForVariants}>{t('3 variants')}</Button>
              <Button size="xs" variant="primary" type="submit" disabled={sending || !request.trim()}>{t('Send to agent')}</Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

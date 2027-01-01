import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@open-design/components';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import {
  applyManualEditPatch,
  duplicateManualEditElements,
  groupManualEditElements,
  insertManualEditElement,
  isManualEditFullHtmlDocument,
  moveManualEditElement,
  readManualEditAttributes,
  readManualEditFields,
  readManualEditOuterHtml,
  readManualEditStyles,
  removeManualEditElements,
  styleManualEditElements,
  ungroupManualEditElements,
} from '../../edit-mode/source-patches';
import {
  MANUAL_EDIT_STYLE_PROPS,
  type ManualEditBridgeMessage,
  type ManualEditDropPointMessage,
  type ManualEditKeyMessage,
  type ManualEditPatch,
  type ManualEditStyles,
  type ManualEditTarget,
} from '../../edit-mode/types';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import {
  fetchProjectFileText,
  fetchProjectPreviewBaseHref,
  projectImageUrl,
  uploadProjectFiles,
  writeProjectTextFileDetailed,
} from '../../providers/registry';
import { buildSrcdoc } from '../../runtime/srcdoc';
import type { ProjectFile } from '../../types';
import { randomUUID } from '../../utils/uuid';
import { Icon } from '../Icon';
import { ManualEditPanel, emptyManualEditDraft, type ManualEditDraft } from '../ManualEditPanel';
import { ARRANGE_ICONS, LineIcon } from './LineIcon';
import { ShapeDrawing } from './BoardShapeView';
import { drawnBox, type DrawnBox, type DrawnShapeKind, type Point } from './board-geometry';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';
import { shapeElement } from './page-shapes';
import { MANUAL_EDIT_COMPONENT_ATTR } from '../../edit-mode/bridge';
import { layerWords, readPageLayers, textContrast, type PageLayer } from './page-layers';
import { PageTweaks } from './PageTweaks';
import { readPageTweaks, setPageTweak } from './page-tweaks';
import styles from './DesignBoard.module.css';

export interface BoardPageEditorHandle {
  /** Save whatever is still open, then report `onClosed`. */
  close: () => Promise<void>;
  /** Handle a shortcut; false when it means nothing here. */
  press: (key: PageShortcut) => boolean;
}

export type PageShortcut = Pick<ManualEditKeyMessage, 'key' | 'code' | 'command' | 'shift'>;

export interface BoardPageEditorProps {
  projectId: string;
  file: ProjectFile;
  workspaceContext?: WorkspaceCollabContext | null;
  /** Where the layers and properties render, outside the scaled canvas. */
  sidebar: HTMLElement | null;
  title: string;
  /** The drawing tool in hand, if any: the next drag adds this to the page. */
  drawing: DrawnShapeKind | null;
  onDrawn: () => void;
  onSaved: () => Promise<unknown> | unknown;
  onClosed: () => void;
  /** Leave this page for the one that holds this component. */
  onOpenComponent: (file: string) => void;
}

interface ScrollPosition { canvasLeft: number; canvasTop: number; frameLeft: number; frameTop: number }
interface EditResult { ok: boolean; source: string; error?: string }

/** Long enough for the page to answer one message, short enough not to be felt. */
const PAGE_REPLY_MS = 120;
const HISTORY_LIMIT = 50;
/** A page that answers nothing by then is not going to. */
const PAGE_ANSWER_MS = 2_000;

const EDIT_MODE = { type: 'od-edit-mode', enabled: true, canvasTools: true };
const SHAPE_LABELS: Record<DrawnShapeKind, keyof Dict> = {
  rectangle: 'sketch.toolRect',
  ellipse: 'board.ellipse',
  line: 'board.line',
  text: 'sketch.toolText',
};

const ARRANGEMENTS = [
  { to: 'start', axis: 'horizontal', label: 'manualEdit.textAlignLeft', path: ARRANGE_ICONS.left },
  { to: 'middle', axis: 'horizontal', label: 'board.alignCenter', path: ARRANGE_ICONS.center },
  { to: 'end', axis: 'horizontal', label: 'manualEdit.textAlignRight', path: ARRANGE_ICONS.right },
  { to: 'start', axis: 'vertical', label: 'board.alignTop', path: ARRANGE_ICONS.top },
  { to: 'middle', axis: 'vertical', label: 'board.alignMiddle', path: ARRANGE_ICONS.middle },
  { to: 'end', axis: 'vertical', label: 'board.alignBottom', path: ARRANGE_ICONS.bottom },
  { to: 'spread', axis: 'horizontal', label: 'board.distributeHorizontally', path: ARRANGE_ICONS.spreadAcross },
  { to: 'spread', axis: 'vertical', label: 'board.distributeVertically', path: ARRANGE_ICONS.spreadDown },
] as const;

/** Where a pointer is on the page, whatever the board's zoom. */
function pagePoint(event: PointerEvent<HTMLDivElement>): Point {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * event.currentTarget.offsetWidth,
    y: ((event.clientY - bounds.top) / bounds.height) * event.currentTarget.offsetHeight,
  };
}

const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function hexColor(value: string): string {
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(value.trim());
  if (!rgb) return value;
  if (rgb[4] !== undefined && Number(rgb[4]) === 0) return '';
  return `#${[rgb[1], rgb[2], rgb[3]].map((part) => Math.round(Number(part)).toString(16).padStart(2, '0')).join('')}`;
}

function draftFor(target: ManualEditTarget, source: string): ManualEditDraft {
  const fields = readManualEditFields(source, target.id);
  const inline = readManualEditStyles(source, target.id);
  const merged = { ...inline };
  for (const key of MANUAL_EDIT_STYLE_PROPS) {
    const value = inline[key]?.trim() || target.styles[key]?.trim() || '';
    merged[key] = /color$/i.test(key) ? hexColor(value) : value;
  }
  return {
    text: fields.text ?? target.fields.text ?? target.text,
    href: fields.href ?? target.fields.href ?? '',
    src: fields.src ?? target.fields.src ?? '',
    alt: fields.alt ?? target.fields.alt ?? '',
    styles: merged,
    attributesText: JSON.stringify(readManualEditAttributes(source, target.id), null, 2),
    outerHtml: readManualEditOuterHtml(source, target.id) || target.outerHtml,
    fullSource: source,
  };
}

/** The text, link or image change a draft holds, if any. */
function contentPatch(target: ManualEditTarget, draft: ManualEditDraft, saved: ManualEditDraft): ManualEditPatch | null {
  if (target.kind === 'image') {
    return draft.src !== saved.src || draft.alt !== saved.alt
      ? { id: target.id, kind: 'set-image', src: draft.src, alt: draft.alt }
      : null;
  }
  if (target.kind === 'link') {
    return draft.text !== saved.text || draft.href !== saved.href
      ? { id: target.id, kind: 'set-link', text: draft.text, href: draft.href }
      : null;
  }
  if (target.kind === 'container') {
    return draft.outerHtml !== saved.outerHtml
      ? { id: target.id, kind: 'set-outer-html', html: draft.outerHtml }
      : null;
  }
  return draft.text !== saved.text ? { id: target.id, kind: 'set-text', value: draft.text } : null;
}

/**
 * Edits one page in its place on the board. The page runs with the same edit
 * bridge as the file preview; every change is a patch to the page's source.
 *
 * Text and style changes are already visible in the running page, so saving
 * them leaves it alone. Anything that changes the structure reloads it from the
 * saved source, because element ids are positions in the document.
 */
export const BoardPageEditor = forwardRef<BoardPageEditorHandle, BoardPageEditorProps>(function BoardPageEditor(
  { projectId, file, workspaceContext, sidebar, title, drawing, onDrawn, onSaved, onClosed, onOpenComponent },
  ref,
) {
  const t = useT();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const sourceRef = useRef<string | null>(null);
  const [page, setDocument] = useState<{ html: string; key: number } | null>(null);
  const [targets, setTargets] = useState<ReadonlyMap<string, ManualEditTarget>>(new Map());
  const [selected, setSelectedState] = useState<ManualEditTarget | null>(null);
  const selectedRef = useRef<ManualEditTarget | null>(null);
  const [draft, setDraftState] = useState<ManualEditDraft>(emptyManualEditDraft());
  const draftRef = useRef(draft);
  const savedDraftRef = useRef(draft);
  const pendingStylesRef = useRef<{ id: string; styles: Partial<ManualEditStyles> } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pastRef = useRef<string[]>([]);
  const futureRef = useRef<string[]>([]);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const baseHrefRef = useRef<string | undefined>(undefined);
  const scrollRef = useRef<ScrollPosition | null>(null);
  const selectAfterLoadRef = useRef<readonly string[]>([]);
  const typeAfterLoadRef = useRef(false);
  /** The page had the keyboard before it was replaced. */
  const focusAfterLoadRef = useRef(false);
  /** Every chosen element, first to last. `selected` is the only one, or the first. */
  const [chosen, setChosenState] = useState<readonly string[]>([]);
  const chosenRef = useRef<readonly string[]>([]);
  /** Words typed since the page was loaded, which its layers do not know. */
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const [stroke, setStroke] = useState<{ start: Point; end: Point; even: boolean } | null>(null);
  const versionRef = useRef(0);
  const closingRef = useRef<Promise<void> | null>(null);
  const contextRef = useRef(workspaceContext);
  contextRef.current = workspaceContext;

  const setDraft = useCallback((next: ManualEditDraft) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const post = useCallback((message: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage(message, '*');
  }, []);
  const readFile = useCallback(() => fetchProjectFileText(projectId, file.name, {
    cache: 'no-store',
    cacheBustKey: Date.now(),
    workspaceContext: contextRef.current,
  }), [projectId, file.name]);

  const select = useCallback((target: ManualEditTarget | null, all: readonly string[] = target ? [target.id] : []) => {
    chosenRef.current = all;
    setChosenState(all);
    selectedRef.current = target;
    setSelectedState(target);
    const next = target ? draftFor(target, sourceRef.current ?? '') : emptyManualEditDraft(sourceRef.current ?? '');
    savedDraftRef.current = next;
    setDraft(next);
    setDirty(false);
  }, [setDraft]);

  /** Load the page again from `sourceRef`, keeping scroll and, if it still exists, the selection. */
  const reload = useCallback((selectIds: readonly string[]) => {
    if (sourceRef.current === null) return;
    selectAfterLoadRef.current = selectIds;
    focusAfterLoadRef.current ||= document.activeElement === frameRef.current;
    pendingStylesRef.current = null;
    select(null);
    setTargets(new Map());
    setTyped(new Map());
    const html = buildSrcdoc(sourceRef.current, {
      ...(baseHrefRef.current ? { baseHref: baseHrefRef.current } : {}),
      editBridge: true,
      selectionBridge: true,
      previewFocusGuard: true,
    });
    setDocument((current) => ({ html, key: (current?.key ?? 0) + 1 }));
  }, [select]);

  const syncHistory = () => setHistory({ undo: pastRef.current.length > 0, redo: futureRef.current.length > 0 });

  const adoptOutsideChange = useCallback((source: string) => {
    sourceRef.current = source;
    pastRef.current = [];
    futureRef.current = [];
    syncHistory();
    reload([]);
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([readFile(), fetchProjectPreviewBaseHref(projectId, file.name, contextRef.current)])
      .then(([source, base]) => {
        if (cancelled) return;
        if (source === null) {
          setError(t('fileViewer.previewUnavailable'));
          return;
        }
        sourceRef.current = source;
        baseHrefRef.current = base?.href;
        reload([]);
      });
    return () => { cancelled = true; };
    // `t` only words an error; a language switch must not reload the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, file.name, readFile, reload]);

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = queueRef.current.then(task, task);
    queueRef.current = run.catch(() => undefined);
    return run;
  }, []);

  // The agent, or another tab, can rewrite the page while it is open here.
  const seenVersion = `${file.mtime}:${file.size}`;
  const firstVersionRef = useRef(seenVersion);
  useEffect(() => {
    if (firstVersionRef.current === seenVersion) return;
    firstVersionRef.current = seenVersion;
    void enqueue(async () => {
      const stored = await readFile();
      if (stored === null || sourceRef.current === null || stored === sourceRef.current) return;
      setError(t('board.pageChanged'));
      adoptOutsideChange(stored);
    });
  }, [seenVersion, enqueue, readFile, adoptOutsideChange, t]);

  /** Write a new source for the page, unless the stored one is no longer ours. */
  const write = useCallback(async (next: string, label: string): Promise<boolean> => {
    const base = sourceRef.current;
    if (base === null) return false;
    const stored = await readFile();
    if (stored !== null && stored !== base) {
      setError(t('board.pageChanged'));
      adoptOutsideChange(stored);
      return false;
    }
    const saved = await writeProjectTextFileDetailed(projectId, file.name, next, {
      ...(file.artifactManifest ? { artifactManifest: file.artifactManifest } : {}),
      versionSource: 'manual',
      versionLabel: label,
    }, contextRef.current);
    if (!saved.ok) {
      setError('message' in saved ? saved.message : t('board.saveFailed'));
      return false;
    }
    sourceRef.current = next;
    setError(null);
    void onSaved();
    return true;
  }, [projectId, file.name, file.artifactManifest, readFile, adoptOutsideChange, onSaved, t]);

  const edit = useCallback((change: (source: string) => EditResult, label: string): Promise<boolean> => (
    enqueue(async () => {
      const base = sourceRef.current;
      if (base === null) return false;
      const result = change(base);
      if (!result.ok) {
        setError(result.error ?? t('board.saveFailed'));
        return false;
      }
      if (result.source === base) return true;
      setBusy(true);
      try {
        if (!await write(result.source, label)) return false;
      } finally {
        setBusy(false);
      }
      pastRef.current = [...pastRef.current, base].slice(-HISTORY_LIMIT);
      futureRef.current = [];
      syncHistory();
      return true;
    })
  ), [enqueue, write, t]);

  /** Save the open element: its text, link or image, then its styles. */
  const saveSelected = useCallback(async (): Promise<boolean> => {
    const target = selectedRef.current;
    const patch = target && contentPatch(target, draftRef.current, savedDraftRef.current);
    const pending = pendingStylesRef.current;
    pendingStylesRef.current = null;
    if (!patch && !pending) return true;
    const saved = await edit((source) => {
      // One element, one save, one undo step.
      const styled: EditResult = pending
        ? applyManualEditPatch(source, { id: pending.id, kind: 'set-style', styles: pending.styles })
        : { ok: true, source };
      return patch && styled.ok ? applyManualEditPatch(styled.source, patch) : styled;
    }, target?.label ?? t('board.editPage'));
    if (!saved) {
      // The page on screen is ahead of what was stored; show the truth.
      reload(chosenRef.current);
      return false;
    }
    savedDraftRef.current = draftRef.current;
    setDirty(false);
    if (patch && patch.kind !== 'set-text') reload([target.id]);
    else if (patch?.kind === 'set-text') post({ type: 'od-edit-preview-text', id: patch.id, value: patch.value });
    return true;
  }, [edit, post, reload, t]);

  /** Change the structure around the chosen elements, then load the page again. */
  const restructure = useCallback(async (
    change: (source: string, ids: readonly string[]) => EditResult & { ids: string[] },
    label: string,
  ) => {
    if (chosenRef.current.length === 0 || !await saveSelected()) return;
    let next: string[] = [];
    if (await edit((source) => {
      const result = change(source, chosenRef.current);
      next = result.ids;
      return result;
    }, label)) reload(next);
  }, [edit, reload, saveSelected]);
  const restructureOne = (change: (source: string, id: string) => EditResult & { id: string }, label: string) => (
    restructure((source, ids) => {
      const { id, ...result } = change(source, ids[0]!);
      return { ...result, ids: [id] };
    }, label)
  );

  /** Post a question to the page and wait for the message that answers it. */
  const ask = useCallback(<T extends ManualEditBridgeMessage>(
    question: Record<string, unknown>,
    answers: (message: ManualEditBridgeMessage) => message is T,
  ) => new Promise<T | null>((resolve) => {
    const finish = (answer: T | null) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(answer);
    };
    const listen = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const message = event.data as ManualEditBridgeMessage | null;
      if (message && answers(message)) finish(message);
    };
    const timer = setTimeout(() => finish(null), PAGE_ANSWER_MS);
    window.addEventListener('message', listen);
    post(question);
  }), [post]);

  const flip = async (axis: 'horizontal' | 'vertical') => {
    // The page mirrors them and answers with the styles that did it.
    if (await saveSelected()) post({ type: 'od-edit-flip', ids: chosenRef.current, axis });
  };
  const arrange = async (to: 'start' | 'middle' | 'end' | 'spread', axis: 'horizontal' | 'vertical') => {
    if (await saveSelected()) post({ type: 'od-edit-arrange', ids: chosenRef.current, to, axis });
  };
  const groupName = () => `group-${randomUUID().slice(0, 8)}`;

  /** Add what was drawn, in page pixels, where the page says it belongs. */
  const insertDrawn = useCallback(async (kind: DrawnShapeKind, box: DrawnBox) => {
    if (!await saveSelected()) return;
    const id = `drop-${Date.now()}`;
    const place = await ask(
      { type: 'od-edit-drop-point', id, rect: { x: box.x, y: box.y, width: box.w, height: box.h } },
      (message): message is ManualEditDropPointMessage => message.type === 'od-edit-drop-point:result' && message.id === id,
    );
    if (!place) {
      setError(t('board.saveFailed'));
      return;
    }
    const element = shapeElement(kind, {
      ...box,
      x: Math.round((box.x - place.x) / place.scaleX),
      y: Math.round((box.y - place.y) / place.scaleY),
      w: Math.round(box.w / place.scaleX),
      h: Math.round(box.h / place.scaleY),
    }, t(SHAPE_LABELS[kind]));
    let next: string[] = [];
    if (await edit((source) => {
      const result = insertManualEditElement(source, place.parentId, element);
      next = result.ids;
      return result;
    }, element.label)) {
      typeAfterLoadRef.current = kind === 'text';
      reload(next);
    }
  }, [ask, edit, reload, saveSelected, t]);

  const pick = (target: ManualEditTarget, extend: boolean, group: readonly string[] = [target.id]) => {
    void saveSelected().then((saved) => {
      if (!saved) return;
      setError(null);
      const before = chosenRef.current;
      const all = !extend ? group
        : before.includes(target.id) ? before.filter((id) => id !== target.id) : [...before, target.id];
      if (selectAfterLoadRef.current.length > 0) {
        // Saving the last element reloads the page; choose these once it is back.
        selectAfterLoadRef.current = all;
        return;
      }
      const first = all[0] === target.id ? target : targets.get(all[0] ?? '') ?? null;
      select(first, first ? all : []);
      post({ type: 'od-edit-selected-target', id: first?.id ?? null, also: all.slice(1) });
    });
  };

  const travel = useCallback((from: typeof pastRef, to: typeof pastRef, label: string) => enqueue(async () => {
    const next = from.current.at(-1);
    const base = sourceRef.current;
    if (next === undefined || base === null || !await write(next, label)) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, base];
    syncHistory();
    reload(chosenRef.current);
  }), [enqueue, reload, write]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const message = event.data as ManualEditBridgeMessage | ({ type: 'od:preview-scroll' } & ScrollPosition) | null;
      switch (message?.type) {
        case 'od:preview-scroll':
          scrollRef.current = {
            canvasLeft: message.canvasLeft,
            canvasTop: message.canvasTop,
            frameLeft: message.frameLeft,
            frameTop: message.frameTop,
          };
          return;
        case 'od-edit-targets': {
          const next = new Map(message.targets.map((target) => [target.id, target]));
          setTargets(next);
          const wanted = selectAfterLoadRef.current.filter((id) => next.has(id));
          if (wanted.length === 0) return;
          selectAfterLoadRef.current = [];
          select(next.get(wanted[0]!)!, wanted);
          post({ type: 'od-edit-selected-target', id: wanted[0], also: wanted.slice(1) });
          if (typeAfterLoadRef.current) {
            typeAfterLoadRef.current = false;
            frameRef.current?.focus();
            post({ type: 'od-edit-start-text', id: wanted[0] });
          }
          return;
        }
        case 'od-edit-select': {
          const target = message.target;
          if (message.extend || message.group) {
            pick(target, message.extend === true, message.group);
            return;
          }
          if (chosenRef.current.length === 1 && chosenRef.current[0] === target.id) return;
          void saveSelected().then((saved) => { if (saved) select(target); });
          return;
        }
        case 'od-edit-background':
          void saveSelected().then((saved) => { if (saved) select(null); });
          return;
        case 'od-edit-text-commit': {
          const { id, value } = message;
          void edit((source) => applyManualEditPatch(source, { id, kind: 'set-text', value }), t('board.editPage'))
            .then((saved) => {
              if (saved) setTyped((current) => new Map(current).set(id, value));
              if (!saved) reload([id]);
              else if (selectedRef.current?.id === id) {
                setSelectedState((current) => (current?.id === id ? { ...current, label: value, text: value } : current));
                savedDraftRef.current = { ...savedDraftRef.current, text: value };
                setDraft({ ...draftRef.current, text: value });
              }
            });
          return;
        }
        case 'od-edit-many-styles': {
          const { changes } = message;
          void edit((source) => styleManualEditElements(source, changes), t('board.editPage'))
            .then((saved) => { if (!saved) reload(chosenRef.current); });
          return;
        }
        case 'od-edit-key':
          press(message);
          return;
        case 'od-edit-resize-commit':
          changeStyles(message.id, message.styles, false);
          return;
        case 'od-edit-drag-commit':
          changeStyles(message.id, {
            transform: message.transform,
            ...(message.display ? { display: message.display } : {}),
          }, false);
          return;
        default:
      }
    };
    window.addEventListener('message', onMessage);
    // Text typed in the page is saved when the page is told to finish. Do that
    // before a press anywhere else can take the page away.
    const finishText = () => post({ type: 'od-edit-text-finish', commit: true });
    window.addEventListener('pointerdown', finishText, true);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pointerdown', finishText, true);
    };
  });

  function changeStyles(id: string, next: Partial<ManualEditStyles>, show = true) {
    const pending = pendingStylesRef.current;
    pendingStylesRef.current = { id, styles: pending?.id === id ? { ...pending.styles, ...next } : next };
    setDirty(true);
    if (show) {
      versionRef.current += 1;
      post({ type: 'od-edit-preview-style', id, styles: next, version: versionRef.current });
    } else if (selectedRef.current?.id === id) {
      setDraft({ ...draftRef.current, styles: { ...draftRef.current.styles, ...next } });
    }
  }

  const close = useCallback((): Promise<void> => {
    closingRef.current ??= (async () => {
      post({ type: 'od-edit-text-finish', commit: true });
      await delay(PAGE_REPLY_MS);
      const saved = await saveSelected();
      await queueRef.current;
      closingRef.current = null;
      // A failed save stays open with its message instead of vanishing.
      if (saved) onClosed();
    })();
    return closingRef.current;
  }, [onClosed, post, saveSelected]);

  const undo = () => { void saveSelected().then(() => travel(pastRef, futureRef, t('manualEdit.undo'))); };
  const redo = () => { void travel(futureRef, pastRef, t('manualEdit.redo')); };
  const duplicate = () => restructure((source, ids) => duplicateManualEditElements(source, ids, groupName()), t('board.duplicate'));
  const group = () => restructure((source, ids) => groupManualEditElements(source, ids, groupName()), t('board.group'));
  const ungroup = () => restructure(ungroupManualEditElements, t('board.ungroup'));
  const remove = () => restructure(removeManualEditElements, t('common.delete'));
  const press = ({ key, code, command, shift }: PageShortcut): boolean => {
    if (command && code === 'KeyZ') shift ? redo() : undo();
    else if (command && code === 'KeyY') redo();
    else if (key === 'Escape') {
      if (chosenRef.current.length === 0) void close();
      else {
        void saveSelected().then((saved) => {
          if (!saved) return;
          select(null);
          post({ type: 'od-edit-selected-target', id: null });
        });
      }
    } else if (chosenRef.current.length === 0) return false;
    else if (command && code === 'KeyD') void duplicate();
    else if (command && code === 'KeyG') void (shift ? ungroup() : chosenRef.current.length > 1 && group());
    else if (!command && (key === 'Delete' || key === 'Backspace')) void remove();
    else return false;
    return true;
  };
  useImperativeHandle(ref, () => ({ close, press }));

  // Leaving the tab unmounts without `close`; styles are still ours to save.
  const saveRef = useRef(saveSelected);
  saveRef.current = saveSelected;
  useEffect(() => () => { void saveRef.current(); }, []);

  /** The group all chosen elements share, if they do. */
  const chosenGroups = new Set(chosen.map((id) => targets.get(id)?.attributes['data-od-group']));
  const chosenGroup = chosenGroups.size === 1 ? [...chosenGroups][0] : undefined;
  const layers = useMemo(() => (page ? readPageLayers(page.html) : []), [page]);
  const tweaks = useMemo(() => (page && sourceRef.current ? readPageTweaks(sourceRef.current) : []), [page]);
  /** What the layer says on screen: typed words, or what filled its holes. */
  const layerText = (layer: PageLayer) => typed.get(layer.id)?.trim()
    || (layer.unnamed ? layerWords(targets.get(layer.id)?.text ?? '') : '') || layer.label;
  const component = selected?.attributes[MANUAL_EDIT_COMPONENT_ATTR];
  const componentFile = component ? [...file.name.split('/').slice(0, -1), `${component}.dc.html`].join('/') : null;
  const liveSelected = selected ? { ...(targets.get(selected.id) ?? selected), ...selected } : null;
  const contrast = useMemo(() => {
    if (!liveSelected?.computedSummary) return null;
    const { color, backgroundColor } = draft.styles;
    const asRgb = (hex: string, fallback: string) => {
      const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
      return match ? `rgb(${match.slice(1).map((part) => Number.parseInt(part, 16)).join(', ')})` : fallback;
    };
    return textContrast({
      ...liveSelected,
      computedSummary: {
        ...liveSelected.computedSummary,
        color: asRgb(color, liveSelected.computedSummary.color),
        backgroundColor: asRgb(backgroundColor, liveSelected.computedSummary.backgroundColor),
      },
    }, layers, targets);
  }, [liveSelected?.id, draft.styles, layers, targets]);

  return (
    <>
      {page ? (
        <iframe
          key={page.key}
          ref={frameRef}
          srcDoc={page.html}
          title={title}
          sandbox={BOARD_SCREEN_SANDBOX}
          className={styles.pageInteractive}
          data-testid="board-page-editor"
          onLoad={() => {
            post(EDIT_MODE);
            if (focusAfterLoadRef.current) frameRef.current?.focus();
            focusAfterLoadRef.current = false;
            if (scrollRef.current) post({ type: 'od:preview-scroll-restore', ...scrollRef.current });
          }}
        />
      ) : <div className={styles.placeholder}>{error ?? t('common.loading')}</div>}
      {page && drawing ? (
        <div
          className={styles.drawLayer}
          data-testid="board-page-draw"
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const start = pagePoint(event);
            setStroke({ start, end: start, even: false });
          }}
          onPointerMove={(event) => {
            event.stopPropagation();
            if (stroke) setStroke({ ...stroke, end: pagePoint(event), even: event.shiftKey });
          }}
          onPointerUp={(event) => {
            event.stopPropagation();
            if (!stroke) return;
            setStroke(null);
            onDrawn();
            void insertDrawn(drawing, drawnBox(drawing, stroke.start, stroke.end, stroke.even));
          }}
          onPointerCancel={() => setStroke(null)}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {stroke ? (() => {
            const box = drawnBox(drawing, stroke.start, stroke.end, stroke.even);
            return (
              <div className={styles.drawnPreview} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
                <ShapeDrawing shape={drawing} color="gray" w={box.w} h={box.h} rising={box.rising} />
              </div>
            );
          })() : null}
        </div>
      ) : null}
      {sidebar ? createPortal(
        // React sends portal events up through the canvas, which would take
        // every press here for the start of a drag.
        <div
          className={styles.editor}
          data-testid="board-editor-sidebar"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerMove={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <div className={styles.editorHead}>
            <strong dir="auto">{title}</strong>
            <Button size="sm" variant="primary" onClick={() => void close()}>{t('board.done')}</Button>
          </div>
          <div className={styles.layers} role="listbox" aria-multiselectable aria-label={t('board.layers')}>
            {layers.map((layer) => (
              <button
                key={layer.id}
                type="button"
                role="option"
                aria-selected={chosen.includes(layer.id)}
                className={layer.group ? `${styles.layer} ${styles.layerGroup}` : styles.layer}
                style={{ paddingInlineStart: 10 + Math.min(layer.depth, 12) * 12 }}
                disabled={!targets.has(layer.id)}
                onClick={(event) => {
                  const target = targets.get(layer.id);
                  if (target) pick(target, event.shiftKey || event.metaKey || event.ctrlKey);
                }}
              >
                <span dir="auto">{layerText(layer)}</span>
              </button>
            ))}
          </div>
          {selected ? (
            <div className={styles.elementActions}>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void duplicate()}>{t('board.duplicate')}</Button>
              {chosen.length === 1 ? (
                <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restructureOne((source, id) => moveManualEditElement(source, id, 'earlier'), t('board.moveEarlier'))}>{t('board.moveEarlier')}</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restructureOne((source, id) => moveManualEditElement(source, id, 'later'), t('board.moveLater'))}>{t('board.moveLater')}</Button>
                </>
              ) : chosenGroup ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void ungroup()}>{t('board.ungroup')}</Button>
              ) : (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void group()}>{t('board.group')}</Button>
              )}
              {component === undefined ? (
                <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void flip('horizontal')}>{t('board.flipHorizontally')}</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void flip('vertical')}>{t('board.flipVertically')}</Button>
                </>
              ) : null}
              {chosen.length > 1 || component !== undefined ? (
                <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove()}>{t('common.delete')}</Button>
                  <Button size="icon" variant="ghost" aria-label={t('manualEdit.undo')} title={t('manualEdit.undo')} disabled={busy || !history.undo} onClick={undo}><Icon name="undo" size={16} /></Button>
                  <Button size="icon" variant="ghost" aria-label={t('manualEdit.redo')} title={t('manualEdit.redo')} disabled={busy || !history.redo} onClick={redo}><Icon name="redo" size={16} /></Button>
                </>
              ) : null}
              {contrast && chosen.length === 1 ? (
                <span className={contrast.good ? styles.contrastGood : styles.contrastPoor} data-testid="board-contrast">
                  {t(contrast.good ? 'board.contrastGood' : 'board.contrastPoor', { ratio: contrast.ratio.toFixed(1) })}
                </span>
              ) : null}
            </div>
          ) : null}
          {chosen.length > 1 ? (
            <div className={styles.arrange} role="toolbar" aria-label={t('manualEdit.align')}>
              {ARRANGEMENTS.filter(({ to }) => to !== 'spread' || chosen.length > 2).map(({ to, axis, label, path }) => (
                <Button key={label} size="icon" variant="ghost" aria-label={t(label)} title={t(label)} disabled={busy} onClick={() => void arrange(to, axis)}><LineIcon path={path} /></Button>
              ))}
            </div>
          ) : null}
          {chosen.length > 1 ? (
            <p className={styles.chosenHint} role="status">{t('board.chosen', { n: chosen.length })}{error ? ` ${error}` : ''}</p>
          ) : null}
          {component && componentFile && chosen.length === 1 ? (
            <div className={styles.componentNote} data-testid="board-component">
              <p>{t('board.componentHint', { name: component })}</p>
              <Button size="sm" variant="secondary" onClick={() => void close().then(() => onOpenComponent(componentFile))}>{t('board.editComponent')}</Button>
            </div>
          ) : null}
          {!selected && tweaks.length > 0 ? (
            <PageTweaks
              title={t('board.tweaks')}
              tweaks={tweaks}
              disabled={busy}
              onChange={(name, value) => {
                void edit((source) => setPageTweak(source, name, value), t('board.tweaks')).then((saved) => { if (saved) reload([]); });
              }}
            />
          ) : null}
          {/* One panel edits one element; several have only the actions above, and
              a component is changed in its own file. */}
          <div className={styles.properties} hidden={chosen.length > 1 || component !== undefined}>
            <ManualEditPanel
              targets={[...targets.values()]}
              selectedTarget={selected}
              draft={draft}
              history={[]}
              error={error}
              canUndo={history.undo}
              canRedo={history.redo}
              busy={busy}
              resetAvailable={false}
              pageStylesEnabled={sourceRef.current !== null && isManualEditFullHtmlDocument(sourceRef.current)}
              onSelectTarget={select}
              onDraftChange={(next) => {
                setDraft(next);
                setDirty(true);
              }}
              onStyleChange={(id, next) => changeStyles(id, next)}
              onApplyPatch={(patch, label) => {
                void edit((source) => applyManualEditPatch(source, patch), label).then((saved) => {
                  if (saved) reload(patch.kind === 'remove-element' ? [] : chosenRef.current);
                });
              }}
              onError={(message) => setError(message || null)}
              onClearSelection={() => select(null)}
              onCancelDraft={() => reload(chosenRef.current)}
              onSaveDraft={() => { void saveSelected(); }}
              onResetDraft={() => reload(chosenRef.current)}
              onUndo={undo}
              onRedo={redo}
              imageUrl={(src) => projectImageUrl(projectId, file.name, src, contextRef.current)}
              onPickImage={async (image) => {
                const { uploaded } = await uploadProjectFiles(projectId, [image], undefined, contextRef.current);
                const path = uploaded[0]?.path;
                if (!path) return null;
                const up = '../'.repeat(file.name.split('/').length - 1);
                return up + path.split('/').map(encodeURIComponent).join('/');
              }}
            />
          </div>
          {dirty ? <span className={styles.unsaved} aria-hidden data-testid="board-editor-dirty" /> : null}
        </div>,
        sidebar,
      ) : null}
    </>
  );
});

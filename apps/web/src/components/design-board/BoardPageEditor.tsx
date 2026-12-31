import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@open-design/components';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import {
  applyManualEditPatch,
  duplicateManualEditElement,
  isManualEditFullHtmlDocument,
  moveManualEditElement,
  readManualEditAttributes,
  readManualEditFields,
  readManualEditOuterHtml,
  readManualEditStyles,
} from '../../edit-mode/source-patches';
import {
  MANUAL_EDIT_STYLE_PROPS,
  type ManualEditBridgeMessage,
  type ManualEditPatch,
  type ManualEditStyles,
  type ManualEditTarget,
} from '../../edit-mode/types';
import { useT } from '../../i18n';
import {
  fetchProjectFileText,
  fetchProjectPreviewBaseHref,
  uploadProjectFiles,
  writeProjectTextFileDetailed,
} from '../../providers/registry';
import { buildSrcdoc } from '../../runtime/srcdoc';
import type { ProjectFile } from '../../types';
import { ManualEditPanel, emptyManualEditDraft, type ManualEditDraft } from '../ManualEditPanel';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';
import { readPageLayers, textContrast } from './page-layers';
import styles from './DesignBoard.module.css';

export interface BoardPageEditorHandle {
  /** Save whatever is still open, then report `onClosed`. */
  close: () => Promise<void>;
}

export interface BoardPageEditorProps {
  projectId: string;
  file: ProjectFile;
  workspaceContext?: WorkspaceCollabContext | null;
  /** Where the layers and properties render, outside the scaled canvas. */
  sidebar: HTMLElement | null;
  title: string;
  onSaved: () => Promise<unknown> | unknown;
  onClosed: () => void;
}

interface ScrollPosition { canvasLeft: number; canvasTop: number; frameLeft: number; frameTop: number }
interface EditResult { ok: boolean; source: string; error?: string }

/** Long enough for the page to answer one message, short enough not to be felt. */
const PAGE_REPLY_MS = 120;
const HISTORY_LIMIT = 50;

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
  { projectId, file, workspaceContext, sidebar, title, onSaved, onClosed },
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
  const selectAfterLoadRef = useRef<string | null>(null);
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

  const select = useCallback((target: ManualEditTarget | null) => {
    selectedRef.current = target;
    setSelectedState(target);
    const next = target ? draftFor(target, sourceRef.current ?? '') : emptyManualEditDraft(sourceRef.current ?? '');
    savedDraftRef.current = next;
    setDraft(next);
    setDirty(false);
  }, [setDraft]);

  /** Load the page again from `sourceRef`, keeping scroll and, if it still exists, the selection. */
  const reload = useCallback((selectId: string | null) => {
    if (sourceRef.current === null) return;
    selectAfterLoadRef.current = selectId;
    pendingStylesRef.current = null;
    select(null);
    setTargets(new Map());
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
    reload(null);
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
        reload(null);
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
      reload(target?.id ?? null);
      return false;
    }
    savedDraftRef.current = draftRef.current;
    setDirty(false);
    if (patch && patch.kind !== 'set-text') reload(target.id);
    else if (patch?.kind === 'set-text') post({ type: 'od-edit-preview-text', id: patch.id, value: patch.value });
    return true;
  }, [edit, post, reload, t]);

  const restructure = useCallback(async (
    change: (source: string, id: string) => EditResult & { id?: string },
    label: string,
  ) => {
    const target = selectedRef.current;
    if (!target || !await saveSelected()) return;
    let nextId: string | null = null;
    if (await edit((source) => {
      const result = change(source, target.id);
      nextId = result.id ?? null;
      return result;
    }, label)) reload(nextId);
  }, [edit, reload, saveSelected]);

  const travel = useCallback((from: typeof pastRef, to: typeof pastRef, label: string) => enqueue(async () => {
    const next = from.current.at(-1);
    const base = sourceRef.current;
    if (next === undefined || base === null || !await write(next, label)) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, base];
    syncHistory();
    reload(selectedRef.current?.id ?? null);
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
          const wanted = selectAfterLoadRef.current;
          selectAfterLoadRef.current = null;
          const target = wanted ? next.get(wanted) : undefined;
          if (target) {
            select(target);
            post({ type: 'od-edit-selected-target', id: target.id });
          }
          return;
        }
        case 'od-edit-select': {
          const target = message.target;
          if (selectedRef.current?.id === target.id) return;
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
              if (!saved) reload(id);
              else if (selectedRef.current?.id === id) {
                savedDraftRef.current = { ...savedDraftRef.current, text: value };
                setDraft({ ...draftRef.current, text: value });
              }
            });
          return;
        }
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
  useImperativeHandle(ref, () => ({ close }), [close]);

  // Leaving the tab unmounts without `close`; styles are still ours to save.
  const saveRef = useRef(saveSelected);
  saveRef.current = saveSelected;
  useEffect(() => () => { void saveRef.current(); }, []);

  const layers = useMemo(() => (page ? readPageLayers(page.html) : []), [page]);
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
            post({ type: 'od-edit-mode', enabled: true });
            if (scrollRef.current) post({ type: 'od:preview-scroll-restore', ...scrollRef.current });
          }}
        />
      ) : <div className={styles.placeholder}>{error ?? t('common.loading')}</div>}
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
          <div className={styles.layers} role="listbox" aria-label={t('board.layers')}>
            {layers.map((layer) => (
              <button
                key={layer.id}
                type="button"
                role="option"
                aria-selected={selected?.id === layer.id}
                className={styles.layer}
                style={{ paddingInlineStart: 10 + Math.min(layer.depth, 12) * 12 }}
                disabled={!targets.has(layer.id)}
                onClick={() => {
                  void saveSelected().then((saved) => {
                    const target = targets.get(layer.id);
                    if (!saved || !target) return;
                    select(target);
                    post({ type: 'od-edit-selected-target', id: target.id });
                  });
                }}
              >
                <span dir="auto">{layer.label}</span>
              </button>
            ))}
          </div>
          {selected ? (
            <div className={styles.elementActions}>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restructure(duplicateManualEditElement, t('board.duplicate'))}>{t('board.duplicate')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restructure((source, id) => moveManualEditElement(source, id, 'earlier'), t('board.moveEarlier'))}>{t('board.moveEarlier')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restructure((source, id) => moveManualEditElement(source, id, 'later'), t('board.moveLater'))}>{t('board.moveLater')}</Button>
              {contrast ? (
                <span className={contrast.good ? styles.contrastGood : styles.contrastPoor} data-testid="board-contrast">
                  {t(contrast.good ? 'board.contrastGood' : 'board.contrastPoor', { ratio: contrast.ratio.toFixed(1) })}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className={styles.properties}>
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
                  if (saved) reload(patch.kind === 'remove-element' ? null : selectedRef.current?.id ?? null);
                });
              }}
              onError={(message) => setError(message || null)}
              onClearSelection={() => select(null)}
              onCancelDraft={() => reload(selectedRef.current?.id ?? null)}
              onSaveDraft={() => { void saveSelected(); }}
              onResetDraft={() => reload(selectedRef.current?.id ?? null)}
              onUndo={() => { void saveSelected().then(() => travel(pastRef, futureRef, t('manualEdit.undo'))); }}
              onRedo={() => { void travel(futureRef, pastRef, t('manualEdit.redo')); }}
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

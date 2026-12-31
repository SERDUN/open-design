import { useEffect, useRef, useState } from 'react';
import { Button } from '@open-design/components';
import type { DesignBoardPage } from '@open-design/contracts';
import { useT } from '../../i18n';
import { Icon } from '../Icon';
import styles from './DesignBoard.module.css';

/** The page the canvas shows, and the list to go to, add and arrange pages. */
export function BoardPages({ pages, currentId, readOnly, busy, onOpen, onAdd, onRename, onDuplicate, onMove, onRemove }: {
  /** Empty while the board is a single canvas. */
  pages: readonly DesignBoardPage[];
  currentId: string | undefined;
  readOnly: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onRemove: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onPress = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    // A pressed button can turn disabled and drop the focus, so listen above it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (renaming) setRenaming(null);
      else setOpen(false);
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, renaming]);
  if (readOnly && pages.length < 2) return null;

  const current = pages.find((page) => page.id === currentId);
  const finishRename = () => {
    if (renaming?.name.trim()) onRename(renaming.id, renaming.name.trim());
    setRenaming(null);
  };
  return (
    <div
      ref={rootRef}
      className={styles.pages}
      data-testid="board-pages"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Button size="sm" variant="secondary" aria-expanded={open} aria-label={t('board.pages')} title={t('board.pages')} onClick={() => setOpen(!open)}>
        <span className={styles.pagesName} dir="auto">{current?.name ?? t('board.pageName', { n: 1 })}</span>
        <Icon name="chevron-down" size={14} />
      </Button>
      {open ? (
        <div className={styles.pagesMenu}>
          {pages.map((page, index) => (
            <div key={page.id} className={styles.pageRow} data-current={page.id === currentId || undefined}>
              {renaming?.id === page.id ? (
                <input
                  autoFocus
                  dir="auto"
                  className={styles.pageInput}
                  value={renaming.name}
                  aria-label={t('common.rename')}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => setRenaming({ id: page.id, name: event.target.value })}
                  onBlur={finishRename}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) finishRename(); }}
                />
              ) : (
                <button
                  type="button"
                  className={styles.menuItem}
                  aria-current={page.id === currentId ? 'page' : undefined}
                  dir="auto"
                  onClick={() => onOpen(page.id)}
                  onDoubleClick={() => { if (!readOnly) setRenaming(page); }}
                >
                  {page.name}
                </button>
              )}
              {!readOnly && page.id === currentId ? (
                <div className={styles.pageActions}>
                  <Button size="sm" variant="ghost" onClick={() => setRenaming(page)}>{t('common.rename')}</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => onDuplicate(page.id)}>{t('board.duplicate')}</Button>
                  <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => onMove(page.id, -1)}>{t('board.moveEarlier')}</Button>
                  <Button size="sm" variant="ghost" disabled={index === pages.length - 1} onClick={() => onMove(page.id, 1)}>{t('board.moveLater')}</Button>
                  <Button size="sm" variant="ghost" disabled={pages.length < 2} onClick={() => onRemove(page.id)}>{t('common.delete')}</Button>
                </div>
              ) : null}
            </div>
          ))}
          {readOnly ? null : (
            <button type="button" className={styles.menuItem} onClick={onAdd}>+ {t('board.pageNew')}</button>
          )}
        </div>
      ) : null}
    </div>
  );
}

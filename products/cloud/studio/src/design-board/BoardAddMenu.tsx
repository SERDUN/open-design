import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import { designBoardFileKind, isDesignBoardFileName, type DesignBoardDocument } from '../../../shared/design-board';
import { useT } from './host/i18n';
import type { DesignProject } from '../../../shared/design-project';
import { listProjects, type ProjectFile } from './host/files';
import styles from './DesignBoard.module.css';

interface BoardAddMenuProps {
  projectId: string;
  /** The whole board, all pages. */
  board: DesignBoardDocument;
  /** The board's own file, which cannot lead to itself. */
  path: string;
  files: readonly ProjectFile[];
  busy: boolean;
  onAutoAdd: (autoAdd: boolean) => void;
  onNewPage: () => void;
  onArrange: (canvas: string) => void;
  onLink: (to: { board: string } | { project: string }, title: string) => void;
  onAddCard: (file: string) => void;
  onAddScreen: (file: string) => void;
}

export function boardTitle(path: string): string {
  return path.split('/').pop()!.replace(/\.board\.json$/i, '');
}

/** Everything that can be put on the board. */
export function BoardAddMenu({
  projectId, board, path, files, busy, onAutoAdd, onNewPage, onArrange, onLink, onAddCard, onAddScreen,
}: BoardAddMenuProps) {
  const t = useT();
  const [projects, setProjects] = useState<DesignProject[]>([]);
  useEffect(() => {
    let current = true;
    void listProjects().then((list) => {
      if (current) setProjects(list.filter((project) => project.id !== projectId));
    });
    return () => { current = false; };
  }, [projectId]);

  const placed = new Set(board.items.flatMap((item) => (
    item.type === 'screen' || item.type === 'file' ? item.file : item.type === 'link' ? item.board ?? item.project ?? [] : []
  )));
  const missing = files.map((file) => file.name).filter((name) => !placed.has(name));
  const canvases = missing.filter((name) => /(^|\/)canvas\.json$/.test(name)).sort((a, b) => a.length - b.length);
  const boards = missing.filter((name) => name !== path && isDesignBoardFileName(name));
  const cards = missing.filter((name) => ['document', 'sketch'].includes(designBoardFileKind(name) ?? ''));
  const pages = missing.filter((name) => designBoardFileKind(name) === 'page');
  const others = projects.filter((project) => !placed.has(project.id));
  const entry = (name: string, label: string, onClick: () => void) => (
    <Button variant="plain" key={name} type="button" className={styles.menuItem} disabled={busy} onClick={onClick}>{label}</Button>
  );

  return (
    <div className={styles.menu} data-testid="board-add-menu">
      <label className={styles.menuToggle}>
        <input type="checkbox" checked={board.autoAdd} onChange={(event) => onAutoAdd(event.target.checked)} />
        <span>{t('Add new pages automatically')}</span>
      </label>
      {entry('new', t('New blank page'), onNewPage)}
      {canvases.map((name) => entry(name, t('Lay out as in {file}', { file: name }), () => onArrange(name)))}
      {boards.length > 0 || others.length > 0 ? <p className={styles.menuHeading}>{t('Links')}</p> : null}
      {boards.map((name) => entry(name, name, () => onLink({ board: name }, boardTitle(name))))}
      {others.length > 0 ? (
        <select
          className={styles.menuSelect}
          aria-label={t('Another project…')}
          value=""
          onChange={(event) => {
            const project = others.find((candidate) => candidate.id === event.target.value);
            if (project) onLink({ project: project.id }, project.title);
          }}
        >
          <option value="" disabled>{t('Another project…')}</option>
          {others.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
        </select>
      ) : null}
      {cards.length > 0 ? <p className={styles.menuHeading}>{t('Documents and sketches')}</p> : null}
      {cards.map((name) => entry(name, name, () => onAddCard(name)))}
      <p className={styles.menuHeading}>{t('Screens')}</p>
      {pages.length === 0 ? <p className={styles.menuEmpty}>{t('All pages are already on the board')}</p> : null}
      {pages.map((name) => entry(name, name, () => onAddScreen(name)))}
    </div>
  );
}

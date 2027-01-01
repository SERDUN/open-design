import { useEffect, useState } from 'react';
import { designBoardFileKind, isDesignBoardFileName, type DesignBoardDocument, type WorkspaceCollabContext } from '@open-design/contracts';
import { useT } from '../../i18n';
import { listProjects } from '../../state/projects';
import type { Project, ProjectFile } from '../../types';
import styles from './DesignBoard.module.css';

interface BoardAddMenuProps {
  projectId: string;
  workspaceContext: WorkspaceCollabContext | null | undefined;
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
  projectId, workspaceContext, board, path, files, busy, onAutoAdd, onNewPage, onArrange, onLink, onAddCard, onAddScreen,
}: BoardAddMenuProps) {
  const t = useT();
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => {
    let current = true;
    void listProjects({ workspaceContext: workspaceContext ?? null }).then((list) => {
      if (current) setProjects(list.filter((project) => project.id !== projectId));
    });
    return () => { current = false; };
  }, [projectId, workspaceContext]);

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
    <button key={name} type="button" className={styles.menuItem} disabled={busy} onClick={onClick}>{label}</button>
  );

  return (
    <div className={styles.menu} data-testid="board-add-menu">
      <label className={styles.menuToggle}>
        <input type="checkbox" checked={board.autoAdd} onChange={(event) => onAutoAdd(event.target.checked)} />
        <span>{t('board.autoAdd')}</span>
      </label>
      {entry('new', t('board.newPage'), onNewPage)}
      {canvases.map((name) => entry(name, t('board.arrangeCanvas', { file: name }), () => onArrange(name)))}
      {boards.length > 0 || others.length > 0 ? <p className={styles.menuHeading}>{t('board.linksHeading')}</p> : null}
      {boards.map((name) => entry(name, name, () => onLink({ board: name }, boardTitle(name))))}
      {others.length > 0 ? (
        <select
          className={styles.menuSelect}
          aria-label={t('board.linkProject')}
          value=""
          onChange={(event) => {
            const project = others.find((candidate) => candidate.id === event.target.value);
            if (project) onLink({ project: project.id }, project.name);
          }}
        >
          <option value="" disabled>{t('board.linkProject')}</option>
          {others.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      ) : null}
      {cards.length > 0 ? <p className={styles.menuHeading}>{t('board.filesHeading')}</p> : null}
      {cards.map((name) => entry(name, name, () => onAddCard(name)))}
      <p className={styles.menuHeading}>{t('board.screensHeading')}</p>
      {pages.length === 0 ? <p className={styles.menuEmpty}>{t('board.noMoreScreens')}</p> : null}
      {pages.map((name) => entry(name, name, () => onAddScreen(name)))}
    </div>
  );
}

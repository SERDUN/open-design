import { memo, useEffect, useState } from 'react';
import { designBoardFileKind, type DesignBoardFileCard, type WorkspaceCollabContext } from '@open-design/contracts';
import { appendResourceQuery } from '../../collab/workspace-identity';
import { fetchProjectFileText, projectRawUrl } from '../../providers/registry';
import type { ProjectFile } from '../../types';
import { SketchPreview, isRenderableSketchJson } from '../SketchPreview';
import { documentPage } from './board-document-page';
import styles from './DesignBoard.module.css';

interface BoardFileViewProps {
  projectId: string;
  card: DesignBoardFileCard;
  /** Absent once the file is gone from the project. */
  file: ProjectFile | undefined;
  workspaceContext: WorkspaceCollabContext | null | undefined;
  missingLabel: string;
}

/** A document as it reads, or a sketch as it is drawn. Editing happens in the file's own tab. */
export const BoardFileView = memo(function BoardFileView({ projectId, card, file, workspaceContext, missingLabel }: BoardFileViewProps) {
  const isDocument = designBoardFileKind(card.file) === 'document';
  const version = file ? `${Math.round(file.mtime)}-${file.size}` : null;
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    if (!isDocument || version === null) return;
    let current = true;
    void fetchProjectFileText(projectId, card.file, { cache: 'no-store', workspaceContext: workspaceContext ?? null }).then((text) => {
      // The last version read stays up if this one cannot be.
      if (current && text !== null) setPage(documentPage(projectId, card.file, text, workspaceContext));
    });
    return () => { current = false; };
  }, [isDocument, version, projectId, card.file, workspaceContext]);

  if (!file) return <div className={styles.placeholder}>{missingLabel}</div>;
  if (isDocument) {
    return page === null
      ? <div className={styles.placeholder}>{card.file}</div>
      : <iframe className={styles.pageFrame} srcDoc={page} sandbox="" title={card.file} tabIndex={-1} />;
  }
  if (isRenderableSketchJson(file)) {
    return <SketchPreview projectId={projectId} file={file} className={styles.sketch!} workspaceContext={workspaceContext ?? null} />;
  }
  return (
    <img
      className={styles.sketch}
      src={appendResourceQuery(projectRawUrl(projectId, card.file, workspaceContext), `v=${version}`)}
      alt=""
      draggable={false}
    />
  );
});

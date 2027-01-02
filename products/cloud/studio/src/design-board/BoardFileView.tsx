import { memo, useEffect, useState } from 'react';
import { designBoardFileKind, type DesignBoardFileCard } from '../../../shared/design-board';
import { fetchProjectFileText, projectRawUrl, versionedUrl } from './host/files';
import type { ProjectFile } from './host/files';
import { documentPage } from './board-document-page';
import styles from './DesignBoard.module.css';

interface BoardFileViewProps {
  projectId: string;
  card: DesignBoardFileCard;
  /** Absent once the file is gone from the project. */
  file: ProjectFile | undefined;
  missingLabel: string;
}

/** A document as it reads, or a sketch as it is drawn. Editing happens in the file's own tab. */
export const BoardFileView = memo(function BoardFileView({ projectId, card, file, missingLabel }: BoardFileViewProps) {
  const isDocument = designBoardFileKind(card.file) === 'document';
  const version = file ? file.version : null;
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    if (!isDocument || version === null) return;
    let current = true;
    void fetchProjectFileText(projectId, card.file).then((text) => {
      // The last version read stays up if this one cannot be.
      if (current && text !== null) setPage(documentPage(projectId, card.file, text));
    });
    return () => { current = false; };
  }, [isDocument, version, projectId, card.file]);

  if (!file) return <div className={styles.placeholder}>{missingLabel}</div>;
  if (isDocument) {
    return page === null
      ? <div className={styles.placeholder}>{card.file}</div>
      : <iframe className={styles.pageFrame} srcDoc={page} sandbox="" title={card.file} tabIndex={-1} />;
  }
  // Studio has no sketch editor: a sketch that came with an import shows its picture, or its name.
  if (/\.sketch\.json$/i.test(card.file)) return <div className={styles.placeholder}>{card.file}</div>;
  return (
    <img
      className={styles.sketch}
      src={versionedUrl(projectRawUrl(projectId, card.file), `v=${version}`)}
      alt=""
      draggable={false}
    />
  );
});

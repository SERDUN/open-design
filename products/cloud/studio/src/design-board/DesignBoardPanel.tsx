import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { addNewDesignBoardScreens, emptyDesignBoard, isDesignBoardFileName } from '../../../shared/design-board';
import { designProjectPrompt, designRoutes, type DesignProjectDetail } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { buildDesignSelectionAttachment } from '../design/designSuperAgentBridge';
import { DesignBoard, type BoardTask, type TaskResult } from './DesignBoard';
import { saveDesignBoard } from './host/boards';
import { boardProjectFiles } from './host/files';
import { useT } from './host/i18n';
import styles from './DesignBoard.module.css';

const NEW_BOARD = 'main.board.json';
const TASK_VIEWPORT = { width: 1280, height: 800 };

export interface DesignBoardPanelProps {
  project: DesignProjectDetail;
  onRefresh: () => Promise<void>;
  /** Shows a file outside the board. */
  onOpenFile: (path: string) => void;
  promptOptions: Parameters<typeof designProjectPrompt>[2];
  artifactId?: string | undefined;
  onAttachToChat?: ((attachment: SuperAgentResourceAttachment, sendImmediately?: boolean) => void) | undefined;
}

/** The board of a design project, made on first use from the pages the project has. */
export function DesignBoardPanel({
  project, onRefresh, onOpenFile, promptOptions, artifactId, onAttachToChat,
}: DesignBoardPanelProps) {
  const t = useT();
  const files = useMemo(() => boardProjectFiles(project), [project]);
  const boards = files.map(file => file.name).filter(isDesignBoardFileName).sort();
  const home = boards.find(name => name === NEW_BOARD) ?? boards[0] ?? null;
  // A further board opens over the first one.
  const [chosen, setChosen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const makingRef = useRef(false);
  const path = files.some(file => file.name === chosen) ? chosen : home;
  const readOnly = project.writable === false || project.trashedAt !== null;

  const make = useCallback(async () => {
    if (makingRef.current) return;
    makingRef.current = true;
    setFailed(false);
    try {
      const board = addNewDesignBoardScreens(emptyDesignBoard(), files.filter(file => file.kind === 'html').map(file => file.name));
      await saveDesignBoard(project.id, NEW_BOARD, board, null);
      await onRefresh();
    } catch {
      setFailed(true);
    } finally {
      makingRef.current = false;
    }
  }, [project.id, files, onRefresh]);
  useEffect(() => {
    if (!home && !readOnly && !failed) void make();
  }, [home, readOnly, failed, make]);

  const file = files.find(entry => entry.name === path);
  if (!file) {
    return (
      <div className={styles.placeholder} role="status">
        {readOnly ? t('This project has no board.') : failed ? t('The board could not be made.') : t('Loading…')}
        {failed ? <Button type="button" size="xs" variant="secondary" onClick={() => void make()}>{t('Try again')}</Button> : null}
      </div>
    );
  }

  const sendTasks = async (tasks: BoardTask[]): Promise<TaskResult> => {
    if (onAttachToChat) {
      for (const task of tasks) {
        const filePath = task.files[0] ?? project.entry;
        onAttachToChat(await buildDesignSelectionAttachment({
          project, artifactId, filePath, pageUrl: designRoutes.raw(project.id, filePath), viewport: TASK_VIEWPORT, draft: {}, comment: task.prompt,
        }), true);
      }
      return 'sent';
    }
    try {
      await navigator.clipboard.writeText(designProjectPrompt(project, tasks.map(task => task.prompt).join('\n\n'), promptOptions));
      return 'copied';
    } catch {
      return false;
    }
  };
  return (
    <DesignBoard
      key={`${project.id}:${file.name}`}
      projectId={project.id}
      file={file}
      files={files}
      readOnly={readOnly}
      onSendTask={readOnly ? undefined : sendTasks}
      onOpenFile={name => (/\.board\.json$/i.test(name) ? setChosen(name) : onOpenFile(name))}
      onRefreshFiles={onRefresh}
    />
  );
}

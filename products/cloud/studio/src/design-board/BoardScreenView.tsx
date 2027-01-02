import { memo, useEffect, useRef, type CSSProperties } from 'react';
import type { DesignBoardScreen } from '../../../shared/design-board';
import type { PreviewCommentTarget } from './host/comments';
import { targetFromSnapshot, type PreviewCommentSnapshot } from './host/comments';
import { requestPreviewSnapshot } from './host/capture';
import { FRAME_INSETS } from './board-geometry';
import { SCREEN_SETTLE_MS, SNAPSHOT_TIMEOUT_MS, delay, loadImage } from './board-export';
import { listenToPage } from './board-page-messages';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';
import styles from './DesignBoard.module.css';

const PICTURE_MAX_SIDE = 1_200;

export interface BoardScreenViewProps {
  screen: DesignBoardScreen;
  /** Null when the page is gone from the project. */
  url: string | null;
  live: boolean;
  interactive: boolean;
  /** The comment tool is on: a click names an element instead of using it. */
  commenting: boolean;
  onCommentTarget: (id: string, target: PreviewCommentTarget) => void;
  /** A link was followed while the page is in use. */
  onOpenPage: (file: string) => void;
  onEscape: () => void;
  picture: string | undefined;
  /** Ask for a picture of this page once it has settled. */
  wantsPicture: boolean;
  missingLabel: string;
  title: string;
  /** `null` means the page was asked and could not be pictured. */
  onPicture: (id: string, url: string, picture: string | null) => void;
}

async function takePicture(frame: HTMLIFrameElement): Promise<string | null> {
  const snapshot = await requestPreviewSnapshot(frame, SNAPSHOT_TIMEOUT_MS);
  if (!snapshot) return null;
  const image = await loadImage(snapshot.dataUrl);
  const scale = Math.min(1, PICTURE_MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.85);
}

export const BoardScreenView = memo(function BoardScreenView({
  screen, url, live, interactive, commenting, onCommentTarget, onOpenPage, onEscape, picture, wantsPicture, missingLabel, title, onPicture,
}: BoardScreenViewProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const pictureRunRef = useRef(0);

  function requestPicture() {
    const frame = frameRef.current;
    if (!frame || !url || !wantsPicture || loadedUrlRef.current !== url) return;
    const run = ++pictureRunRef.current;
    void delay(SCREEN_SETTLE_MS)
      .then(() => (pictureRunRef.current === run ? takePicture(frame) : null))
      .catch(() => null)
      .then((result) => {
        if (pictureRunRef.current === run) onPicture(screen.id, url, result);
      });
  }

  useEffect(() => {
    requestPicture();
    return () => { pictureRunRef.current += 1; };
    // `requestPicture` reads the same values these dependencies name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, live, wantsPicture]);

  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage({ type: 'od:comment-mode', enabled: commenting, mode: 'picker' }, '*');
    if (!commenting) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as ({ type?: string } & Partial<PreviewCommentSnapshot>) | null;
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      if (data?.type !== 'od:comment-target' || !data.selector || !data.position) return;
      onCommentTarget(screen.id, targetFromSnapshot(screen.file, data as PreviewCommentSnapshot));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [commenting, live, onCommentTarget, screen.id, screen.file]);

  useEffect(() => (
    interactive ? listenToPage(() => frameRef.current, { onOpenPage, onEscape }) : undefined
  ), [interactive, onOpenPage, onEscape]);

  const { radius } = FRAME_INSETS[screen.frame];
  return (
    <div className={styles.page} style={{ borderRadius: radius } as CSSProperties}>
      {url && live ? (
        <iframe
          ref={frameRef}
          src={url}
          title={title}
          sandbox={BOARD_SCREEN_SANDBOX}
          tabIndex={interactive ? 0 : -1}
          className={interactive || commenting ? styles.pageInteractive : styles.pageFrame}
          onLoad={() => {
            loadedUrlRef.current = url;
            if (commenting) frameRef.current?.contentWindow?.postMessage({ type: 'od:comment-mode', enabled: true, mode: 'picker' }, '*');
            requestPicture();
          }}
        />
      ) : url && picture ? (
        <img className={styles.pageFrame} src={picture} alt="" draggable={false} />
      ) : (
        <div className={styles.placeholder}>{url ? title : missingLabel}</div>
      )}
    </div>
  );
});

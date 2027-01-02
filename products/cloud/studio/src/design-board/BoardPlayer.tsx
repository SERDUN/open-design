import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useT } from './host/i18n';
import { Icon } from './host/Icon';
import { BOARD_SCREEN_SANDBOX } from './board-screen-url';
import { listenToPage } from './board-page-messages';
import styles from './DesignBoard.module.css';

export interface PlayedScreen { file: string; title: string; w: number; h: number }

const STAGE_MARGIN = 24;

/**
 * Shows one screen at a time as the finished thing: its controls work and its
 * links lead to the other screens.
 */
export function BoardPlayer({ screens, startFile, urlFor, onClose }: {
  /** The screens the arrows step through, in order. */
  screens: readonly PlayedScreen[];
  startFile: string;
  /** Null for a page the project does not have. */
  urlFor: (file: string) => string | null;
  /** Gets the screen that was open last. */
  onClose: (file: string) => void;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  // `visit` starts a page over even when the link leads to the page it is on.
  const [at, setAt] = useState({ file: startFile, hash: '', visit: 0 });
  const [trail, setTrail] = useState<readonly string[]>([]);
  const [size, setSize] = useState(() => screens.find((screen) => screen.file === startFile) ?? { w: 1280, h: 800 });

  const go = (file: string, hash = '') => {
    if (!urlFor(file)) return;
    // A page that is not on the board is shown at the size of the one before it.
    setSize((current) => screens.find((screen) => screen.file === file) ?? current);
    setAt((current) => ({ file, hash, visit: current.visit + 1 }));
  };
  const follow = (file: string, hash: string) => {
    if (!urlFor(file)) return;
    setTrail((current) => [...current, at.file]);
    go(file, hash);
  };
  const back = () => {
    const last = trail.at(-1);
    if (last === undefined) return;
    setTrail(trail.slice(0, -1));
    go(last);
  };
  const index = screens.findIndex((screen) => screen.file === at.file);
  const step = (by: -1 | 1) => {
    const next = screens[index + by];
    if (!next) return;
    setTrail([]);
    go(next.file);
  };
  const close = () => {
    if (document.fullscreenElement === rootRef.current && rootRef.current) void document.exitFullscreen().catch(() => undefined);
    onClose(at.file);
  };

  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const measure = () => setStage({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => listenToPage(() => frameRef.current, { onOpenPage: follow, onEscape: close }));

  const url = urlFor(at.file);
  const scale = Math.min(1, Math.max(0.05, (stage.w - STAGE_MARGIN * 2) / size.w), Math.max(0.05, (stage.h - STAGE_MARGIN * 2) / size.h));
  const title = screens[index]?.title ?? at.file;
  return (
    <div
      ref={rootRef}
      className={styles.player}
      role="dialog"
      aria-label={t('Play')}
      data-testid="board-player"
      tabIndex={-1}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.target instanceof HTMLSelectElement && event.key !== 'Escape') return;
        if (event.key === 'Escape') close();
        else if (event.key === 'ArrowRight') step(1);
        else if (event.key === 'ArrowLeft') step(-1);
        else return;
        event.preventDefault();
      }}
    >
      <div className={styles.playerBar}>
        <Button size="xs" variant="ghost" aria-label={t('Back')} title={t('Back')} disabled={trail.length === 0} onClick={back}><Icon name="arrow-left" size={16} /></Button>
        <select
          aria-label={t('Play')}
          value={index < 0 ? '' : at.file}
          onChange={(event) => { setTrail([]); go(event.target.value); }}
        >
          {index < 0 ? <option value="" disabled>{title}</option> : null}
          {screens.map((screen) => <option key={screen.file} value={screen.file}>{screen.title}</option>)}
        </select>
        <Button size="xs" variant="ghost" aria-label={t('Previous screen')} title={t('Previous screen')} disabled={index <= 0} onClick={() => step(-1)}><Icon name="chevron-left" size={16} /></Button>
        <Button size="xs" variant="ghost" aria-label={t('Next screen')} title={t('Next screen')} disabled={index < 0 || index >= screens.length - 1} onClick={() => step(1)}><Icon name="chevron-right" size={16} /></Button>
        <span className={styles.playerSpace} />
        <Button size="xs" variant="ghost" onClick={() => { setTrail([]); go(at.file); }}>{t('Reset')}</Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            const root = rootRef.current;
            if (!root) return;
            void (document.fullscreenElement === root ? document.exitFullscreen() : root.requestFullscreen()).catch(() => undefined);
          }}
        >
          {t('Fullscreen')}
        </Button>
        <Button size="xs" variant="primary" onClick={close}>{t('Done')}</Button>
      </div>
      <div ref={stageRef} className={styles.playerStage}>
        {url && stage.w > 0 ? (
          <div className={styles.playerScreen} style={{ width: size.w * scale, height: size.h * scale }}>
            <iframe
              key={at.visit}
              ref={frameRef}
              src={`${url}${at.hash}`}
              title={title}
              sandbox={BOARD_SCREEN_SANDBOX}
              style={{ width: size.w, height: size.h, transform: `scale(${scale})` }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export interface PreviewSnapshot { dataUrl: string; w: number; h: number }

/** Ask a page that carries the board's script for a picture of itself. */
export function requestPreviewSnapshot(frame: HTMLIFrameElement, timeout = 8_000): Promise<PreviewSnapshot | null> {
  const page = frame.contentWindow;
  if (!page) return Promise.resolve(null);
  const id = `snapshot-${Math.random().toString(36).slice(2)}`;
  return new Promise(resolve => {
    const finish = (snapshot: PreviewSnapshot | null) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(snapshot);
    };
    const listen = (event: MessageEvent) => {
      const data = event.data as ({ type?: string; id?: string } & Partial<PreviewSnapshot>) | null;
      if (event.source !== page || data?.type !== 'od:snapshot:result' || data.id !== id) return;
      finish(data.dataUrl && data.w && data.h ? { dataUrl: data.dataUrl, w: data.w, h: data.h } : null);
    };
    const timer = setTimeout(() => finish(null), timeout);
    window.addEventListener('message', listen);
    page.postMessage({ type: 'od:snapshot', id }, '*');
  });
}

/** What a running page tells the board about where a person wants to go. */
export interface PageMessageHandlers {
  /** A link to another page of the project. */
  onOpenPage: (file: string, hash: string) => void;
  onEscape: () => void;
}

/** Page messages are data from the page: only a plain project path gets through. */
export function readPageMessage(data: unknown): { file: string; hash: string } | 'escape' | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, fileName, hash } = data as { type?: unknown; fileName?: unknown; hash?: unknown };
  if (type === 'od:preview-escape') return 'escape';
  if (type !== 'od:preview-open-file' || typeof fileName !== 'string' || !/\.html?$/i.test(fileName)) return null;
  if (fileName.split('/').some((part) => !part || part === '.' || part === '..')) return null;
  return { file: fileName, hash: typeof hash === 'string' && hash.startsWith('#') ? hash : '' };
}

export function listenToPage(frame: () => HTMLIFrameElement | null, handlers: PageMessageHandlers): () => void {
  const listen = (event: MessageEvent) => {
    if (!event.source || event.source !== frame()?.contentWindow) return;
    const message = readPageMessage(event.data);
    if (message === 'escape') handlers.onEscape();
    else if (message) handlers.onOpenPage(message.file, message.hash);
  };
  window.addEventListener('message', listen);
  return () => window.removeEventListener('message', listen);
}

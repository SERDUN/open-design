import type { WorkspaceCollabContext } from '@open-design/contracts';
import { renderMarkdownToSafeHtml } from '../../artifacts/markdown';
import { rewriteMarkdownImageSources } from '../FileViewer';

/** Paper, in either theme: a card on the board looks the same in an export. */
const DOCUMENT_STYLE = `
body { margin: 0; padding: 40px 44px; background: #fff; color: #202020; font: 16px/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
body > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 { margin: 1.4em 0 0.5em; line-height: 1.25; font-weight: 700; }
h1 { font-size: 30px; } h2 { font-size: 23px; } h3 { font-size: 19px; } h4, h5, h6 { font-size: 16px; }
p, ul, ol, pre, table, blockquote { margin: 0 0 14px; }
ul, ol { padding-inline-start: 24px; }
img { max-width: 100%; height: auto; }
a { color: #1a5fd0; }
code { padding: 1px 5px; border-radius: 4px; background: #f1f1f1; font: 14px/1.5 ui-monospace, monospace; }
pre { padding: 14px 16px; border-radius: 8px; background: #f1f1f1; white-space: pre-wrap; }
pre code { padding: 0; }
blockquote { padding-inline-start: 14px; border-inline-start: 3px solid #d4d4d4; color: #555; }
table { border-collapse: collapse; }
th, td { padding: 6px 10px; border: 1px solid #d9d9d9; text-align: start; }
hr { border: 0; border-top: 1px solid #d9d9d9; }
`;

/** A Markdown document as a page of its own, pictures included. */
export function documentPage(
  projectId: string,
  file: string,
  text: string,
  workspaceContext?: WorkspaceCollabContext | null,
): string {
  const html = rewriteMarkdownImageSources(renderMarkdownToSafeHtml(text), projectId, file, workspaceContext)
    // Off screen, where an export renders it, a lazy picture never loads.
    .replaceAll(' loading="lazy"', '');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${DOCUMENT_STYLE}</style></head><body dir="auto">${html}</body></html>`;
}

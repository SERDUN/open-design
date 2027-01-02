import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { projectImageUrl } from './files';

/** Markdown as HTML. Markup in the source comes out as text. */
export function renderMarkdownToSafeHtml(markdown: string): string {
  return micromark(markdown.replace(/\r\n/g, '\n'), { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
}

/** Pictures that stand next to the document, or anywhere else in its project. */
export function rewriteMarkdownImageSources(html: string, projectId: string, file: string): string {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const image of page.images) {
    const source = image.getAttribute('src') ?? '';
    if (source && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(source)) {
      image.setAttribute('src', projectImageUrl(projectId, source.startsWith('/') ? 'index.html' : file, source.replace(/^\/+/, '')));
    }
  }
  return page.body.innerHTML;
}

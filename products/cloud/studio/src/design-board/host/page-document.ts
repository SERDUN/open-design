import { afterHeadOpen, beforeBodyClose, boardPageHtml } from '../../../../shared/design-board-page';
import {
  MANUAL_EDIT_CANVAS_SELECTOR,
  MANUAL_EDIT_DISCOVERY_SELECTOR,
  MANUAL_EDIT_SOURCE_PATH_ATTR,
  buildManualEditBridge,
  buildManualEditBridgeStyle,
  buildManualEditKeyboardGuard,
} from '../edit/bridge';

function sourcePath(element: Element): string {
  const parts: number[] = [];
  for (let node = element; node !== node.ownerDocument.body && node.parentElement; node = node.parentElement) {
    parts.unshift(Array.prototype.indexOf.call(node.parentElement.children, node));
  }
  return parts.length > 0 ? `path-${parts.join('-')}` : '';
}

/** Note on every editable element where it stands in the source, before any script moves it. */
function withSourcePaths(html: string): string {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const element of page.body.querySelectorAll(`${MANUAL_EDIT_DISCOVERY_SELECTOR}, ${MANUAL_EDIT_CANVAS_SELECTOR}`)) {
    const path = sourcePath(element);
    if (path && !element.hasAttribute(MANUAL_EDIT_SOURCE_PATH_ATTR)) element.setAttribute(MANUAL_EDIT_SOURCE_PATH_ATTR, path);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  return `${doctype}${page.documentElement.outerHTML}`;
}

/** The page as a document of its own, with the same helpers a board preview has. */
export function buildSrcdoc(html: string, options: { baseHref?: string; editBridge?: boolean } = {}): string {
  let page = options.editBridge ? withSourcePaths(html) : html;
  if (options.baseHref && !/<base\b/i.test(page)) {
    page = afterHeadOpen(page, `<base href="${options.baseHref.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`);
  }
  if (options.editBridge) {
    page = afterHeadOpen(page, buildManualEditKeyboardGuard() + buildManualEditBridgeStyle());
    page = beforeBodyClose(page, buildManualEditBridge(false));
  }
  return boardPageHtml(page);
}

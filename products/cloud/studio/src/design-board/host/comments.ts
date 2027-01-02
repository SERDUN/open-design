import type { DesignComment, DesignCommentAnchor } from '../../../../shared/design-project';

interface Box { x: number; y: number; width: number; height: number }

/** An element of a page that a person pointed at. */
export interface PreviewCommentTarget {
  filePath: string;
  elementId: string;
  position: Box;
  anchor: DesignCommentAnchor;
}

/** An open comment, where it sits on its page. */
export interface PreviewComment {
  id: string;
  filePath: string;
  note: string;
  position: Box;
  source: DesignComment;
}

export interface PreviewCommentSnapshot {
  type?: string;
  selector: string;
  elementId: string;
  tagName: string;
  label: string;
  text: string;
  htmlHint: string;
  position: Box;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
}

export function targetFromSnapshot(file: string, snapshot: PreviewCommentSnapshot): PreviewCommentTarget {
  return {
    filePath: file,
    elementId: snapshot.selector,
    position: snapshot.position,
    anchor: {
      filePath: file,
      viewport: { id: viewportId(snapshot.viewport.width), ...snapshot.viewport },
      scroll: snapshot.scroll,
      element: {
        selector: snapshot.selector,
        ...(snapshot.elementId ? { elementId: snapshot.elementId } : {}),
        tagName: snapshot.tagName,
        label: snapshot.label,
        ...(snapshot.text ? { text: snapshot.text } : {}),
        htmlHint: snapshot.htmlHint,
        box: snapshot.position,
      },
    },
  };
}

function viewportId(width: number): DesignCommentAnchor['viewport']['id'] {
  return width <= 480 ? 'mobile' : width <= 1024 ? 'tablet' : 'desktop';
}

/** Comments with a place on a page. Drawings made in the preview have none here. */
export function boardComments(comments: readonly DesignComment[]): PreviewComment[] {
  return comments.flatMap(comment => {
    const position = comment.anchor.element?.box ?? comment.anchor.region;
    return comment.status === 'open' && position
      ? [{ id: comment.id, filePath: comment.anchor.filePath, note: comment.text, position, source: comment }]
      : [];
  });
}

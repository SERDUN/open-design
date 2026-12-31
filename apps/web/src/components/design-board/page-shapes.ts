import type { DesignBoardShapeKind } from '@open-design/contracts';
import type { ManualEditNewElement } from '../../edit-mode/source-patches';
import type { DrawnBox } from './board-geometry';

const LINE_THICKNESS = 4;

/** What a drawn shape becomes in a page: a plain element the panel can restyle. */
export function shapeElement(kind: DesignBoardShapeKind, box: DrawnBox, label: string): ManualEditNewElement {
  const at = { position: 'absolute', left: `${box.x}px`, top: `${box.y}px` };
  if (kind === 'text') {
    return { tag: 'p', label, text: label, styles: { ...at, width: `${box.w}px`, margin: '0', 'font-size': '24px', 'line-height': '1.3' } };
  }
  if (kind === 'line') {
    const rise = box.rising ? -box.h : box.h;
    return {
      tag: 'div',
      label,
      styles: {
        position: 'absolute',
        left: `${box.x}px`,
        top: `${(box.rising ? box.y + box.h : box.y) - LINE_THICKNESS / 2}px`,
        width: `${Math.round(Math.hypot(box.w, box.h))}px`,
        height: `${LINE_THICKNESS}px`,
        'background-color': '#202020',
        'transform-origin': '0 50%',
        ...(box.h > 0 ? { rotate: `${Math.round((Math.atan2(rise, box.w) * 1800) / Math.PI) / 10}deg` } : {}),
      },
    };
  }
  return {
    tag: 'div',
    label,
    styles: {
      ...at,
      width: `${box.w}px`,
      height: `${box.h}px`,
      'box-sizing': 'border-box',
      'background-color': '#d9d9d9',
      ...(kind === 'ellipse' ? { 'border-radius': '50%' } : {}),
    },
  };
}

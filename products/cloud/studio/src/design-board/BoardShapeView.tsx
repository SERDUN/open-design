import type { CSSProperties } from 'react';
import {
  DESIGN_BOARD_NOTE_TEXT_SIZE,
  type DesignBoardNote,
  type DesignBoardShape,
  type DesignBoardShapeColor,
} from '../../../shared/design-board';
import { NOTE_FILL, SHAPE_FILL, SHAPE_INK } from './board-colors';
import { arrowHead, lineEnds, scalePath } from './board-geometry';
import styles from './DesignBoard.module.css';

/** The lines of a shape. `hit` also draws a wider invisible edge to grab. */
export function ShapeDrawing({ shape, color, w, h, rising = false, arrow, path, hit = false }: (
  Pick<DesignBoardShape, 'shape' | 'color' | 'w' | 'h' | 'arrow' | 'path'> & { rising?: boolean; hit?: boolean }
)) {
  if (shape === 'text') return null;
  const draw = (className: string | undefined) => {
    if (shape === 'path') return <path className={className} d={scalePath(path ?? '', w, h)} />;
    if (shape === 'line') {
      const { start, end } = lineEnds(w, h, rising);
      const head = arrow === 'start' ? arrowHead(end, start) : arrow === 'end' ? arrowHead(start, end) : '';
      return <path className={className} d={`M ${start.x} ${start.y} L ${end.x} ${end.y} ${head}`} />;
    }
    return shape === 'ellipse'
      ? <ellipse className={className} cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} />
      : <rect className={className} width={w} height={h} rx={4} />;
  };
  return (
    <svg className={styles.shapeDrawing} width={w} height={h} data-shape={shape} data-color={color} style={shapeColors(color)} aria-hidden>
      {draw(styles.shapeInk)}
      {hit ? draw(styles.shapeHit) : null}
    </svg>
  );
}

/** Plain ink and no fill come from the stylesheet, which knows the theme. */
export function shapeColors(color: DesignBoardShapeColor): CSSProperties {
  return color === 'none' ? {} : { '--shape-ink': SHAPE_INK[color], '--shape-fill': SHAPE_FILL[color] } as CSSProperties;
}

export function noteColor(note: DesignBoardNote): CSSProperties {
  return { background: NOTE_FILL[note.color] };
}

export function shapeTextStyle(shape: DesignBoardShape) {
  return { fontSize: shape.textSize, lineHeight: 1.3, fontWeight: shape.bold ? 700 : 500 };
}

export function noteTextStyle(note: DesignBoardNote) {
  const size = note.textSize ?? DESIGN_BOARD_NOTE_TEXT_SIZE;
  return { fontSize: size, lineHeight: `${Math.round(size * 1.45)}px` };
}

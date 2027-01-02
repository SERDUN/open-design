import type { DesignBoardShape, DesignBoardShapeColor, DesignBoardShapeKind } from '../../../shared/design-board';
import styles from './DesignBoard.module.css';

/** The lines of a shape. `hit` also draws a wider invisible edge to grab. */
export function ShapeDrawing({ shape, color, w, h, rising = false, hit = false }: {
  shape: DesignBoardShapeKind;
  color: DesignBoardShapeColor;
  w: number;
  h: number;
  rising?: boolean;
  hit?: boolean;
}) {
  if (shape === 'text') return null;
  const draw = (className: string | undefined) => {
    if (shape === 'line') return <line className={className} x1={0} y1={rising ? h : 0} x2={w} y2={rising ? 0 : h} />;
    return shape === 'ellipse'
      ? <ellipse className={className} cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} />
      : <rect className={className} width={w} height={h} rx={4} />;
  };
  return (
    <svg className={styles.shapeDrawing} width={w} height={h} data-shape={shape} data-color={color} aria-hidden>
      {draw(styles.shapeInk)}
      {hit ? draw(styles.shapeHit) : null}
    </svg>
  );
}

export function shapeTextStyle(shape: DesignBoardShape) {
  return { fontSize: shape.textSize, lineHeight: 1.3 };
}
